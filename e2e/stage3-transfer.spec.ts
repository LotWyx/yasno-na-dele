import { readFile } from 'node:fs/promises'
import { expect, test, type Browser, type Page } from '@playwright/test'
import { checkConsole, createPublished, runTrial, track } from './helpers'

checkConsole()

const STEPS = ['Поставьте кружку на стол.', 'Положите пакетик в кружку.', 'Налейте горячую воду.']

/** Отдельный профиль браузера: своя IndexedDB, как на другом устройстве. */
async function device(browser: Browser, baseURL: string | undefined) {
  const context = await browser.newContext({ baseURL })
  return { context, page: track(await context.newPage()) }
}

/** Сохраняет файл через экран экспорта и возвращает путь к скачанному файлу. */
async function exportFile(page: Page, instructionId: string, kind: 'Инструкция для наставника' | 'Результаты для редактора') {
  await page.goto(`/#/instructions/${instructionId}/export`)
  await page.locator('label', { hasText: kind }).click()
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Сохранить файл' }).click()])
  expect(download.suggestedFilename()).toMatch(/^yasno-(instruction|results)-v\d+-\d{4}-\d{2}-\d{2}\.json$/)
  const path = await download.path()
  return path
}

async function importFile(page: Page, path: string) {
  await page.goto('/#/import')
  await page.getByLabel('Файл JSON').setInputFiles(path)
  await expect(page.getByRole('heading', { level: 2 })).toBeVisible()
}

async function dump(page: Page) {
  return page.evaluate(
    () =>
      new Promise<Record<string, unknown[]>>((resolve) => {
        const open = indexedDB.open('yasno-na-dele')
        open.onsuccess = () => {
          const names = ['instructions', 'versions', 'drafts', 'sessions', 'issues']
          const tx = open.result.transaction(names)
          const out: Record<string, unknown[]> = {}
          let left = names.length
          for (const name of names) {
            const req = tx.objectStore(name).getAll()
            req.onsuccess = () => {
              out[name] = req.result
              if (--left === 0) {
                open.result.close()
                resolve(out)
              }
            }
          }
        }
      }),
  )
}

test('A → B инструкция, испытание на B, B → A результаты, повторный импорт без дублей', async ({ browser, baseURL }) => {
  test.skip(test.info().project.name !== 'desktop', 'два устройства моделируются в одном проекте')
  const a = await device(browser, baseURL)
  const b = await device(browser, baseURL)

  // Устройство A: инструкция и собственное испытание.
  const id = await createPublished(a.page, 'Чай в пакетике', STEPS)
  await runTrial(a.page, 1, ['Самостоятельно', 'Самостоятельно', 'Самостоятельно'])
  const instructionFile = await exportFile(a.page, id, 'Инструкция для наставника')
  const instructionJson = JSON.parse(await readFile(instructionFile, 'utf8'))
  // Формат 2 (V5): добавлен список изображений; у инструкции без изображений он пуст. Чтение формата 1 проверяется в transfer-media.test.ts.
  expect(instructionJson).toMatchObject({ format: 'yasno-na-dele', formatVersion: 2, kind: 'instruction', sessions: [], issues: [], media: [] })

  // Устройство B: чистая база.
  await b.page.goto('/')
  await expect(b.page.getByRole('heading', { level: 1, name: /Проверяйте инструкции на деле/ })).toBeVisible()
  await importFile(b.page, instructionFile)
  await expect(b.page.getByText('Новая инструкция для этого устройства.', { exact: false })).toBeVisible()
  await b.page.getByRole('button', { name: 'Загрузить', exact: true }).click()
  await expect(b.page.getByRole('heading', { level: 1, name: 'Чай в пакетике' })).toBeVisible()
  const sessionB = await runTrial(b.page, 1, ['С подсказкой', 'Самостоятельно', 'С помощью'], {
    0: { reasons: ['Не найден предмет'], note: 'Искал кружку' },
  })
  const resultsFile = await exportFile(b.page, id, 'Результаты для редактора')

  // Устройство A получает результаты.
  const before = await dump(a.page)
  await importFile(a.page, resultsFile)
  const table = a.page.getByRole('table', { name: 'Что изменится' })
  await expect(table.getByRole('row', { name: /Опубликованные версии 0 1/ })).toBeVisible()
  await expect(table.getByRole('row', { name: /Завершённые испытания 1 0/ })).toBeVisible()
  await a.page.getByRole('button', { name: 'Загрузить', exact: true }).click()
  await expect(a.page.getByRole('heading', { level: 1, name: 'Чай в пакетике' })).toBeVisible()

  const after = await dump(a.page)
  // Прежние записи A не тронуты, добавлено только испытание B.
  expect(after.versions).toEqual(before.versions)
  expect(after.drafts).toEqual(before.drafts)
  for (const s of before.sessions!) expect(after.sessions).toContainEqual(s)
  expect(after.sessions).toHaveLength(2)
  const imported = after.sessions!.find((s) => (s as { id: string }).id === sessionB) as {
    instructionVersionId: string
    observations: Array<{ outcome: string; note: string }>
  }
  expect(imported.instructionVersionId).toBe((before.versions![0] as { id: string }).id)
  expect(imported.observations.map((o) => o.outcome)).toEqual(['prompted', 'independent', 'assisted'])

  // Замечания A видят отметки B.
  await a.page.goto(`/#/instructions/${id}/issues`)
  await expect(a.page.getByText('«Искал кружку»')).toBeVisible()
  await expect(a.page.locator('article')).toHaveCount(2)

  // Повторный импорт: ничего нового, дублей нет.
  await importFile(a.page, resultsFile)
  await expect(a.page.getByText('Всё из этого файла уже есть на устройстве')).toBeVisible()
  await expect(a.page.getByRole('button', { name: 'Загрузить', exact: true })).toHaveCount(0)
  expect(await dump(a.page)).toEqual(after)

  await a.context.close()
  await b.context.close()
})

test('конфликт и испорченный файл не меняют данные', async ({ browser, baseURL }) => {
  test.skip(test.info().project.name !== 'desktop', 'два устройства моделируются в одном проекте')
  const a = await device(browser, baseURL)
  const id = await createPublished(a.page, 'Чай', STEPS)
  const file = await exportFile(a.page, id, 'Инструкция для наставника')
  const json = JSON.parse(await readFile(file, 'utf8'))
  const before = await dump(a.page)

  // Подмена текста версии.
  json.versions[0].steps[0].text = 'Подменённый шаг.'
  await a.page.goto('/#/import')
  await a.page.getByLabel('Файл JSON').setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(json)) })
  await expect(a.page.getByRole('alert')).toContainText('изменён после сохранения файла')

  // Не JSON.
  await a.page.getByRole('button', { name: 'Выбрать другой файл' }).click()
  await a.page.getByLabel('Файл JSON').setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{oops') })
  await expect(a.page.getByRole('alert')).toContainText('не JSON')

  // Та же версия с другим содержимым и правильной (пересчитанной) суммой невозможна без кода — проверяем
  // параллельную версию: другое устройство публикует свою версию 1 под тем же id инструкции.
  const b = await device(browser, baseURL)
  await importFile(b.page, file)
  await b.page.getByRole('button', { name: 'Загрузить', exact: true }).click()
  await expect(b.page.getByRole('heading', { level: 1, name: 'Чай' })).toBeVisible()
  for (const page of [a.page, b.page]) {
    await page.goto(`/#/instructions/${id}/edit`)
    await page.getByRole('textbox', { name: /^Действие 1 из/ }).fill(page === a.page ? 'Кружка A.' : 'Кружка B.')
    await expect(page.getByText(/Сохранено в/).filter({ visible: true })).toBeVisible()
    await page.getByRole('button', { name: /^Опубликовать/ }).filter({ visible: true }).first().click()
    await page.getByRole('dialog').getByRole('button', { name: 'Опубликовать версию 2' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Чай' })).toBeVisible()
  }
  const beforeConflict = await dump(a.page)
  const fromB = await exportFile(b.page, id, 'Результаты для редактора')
  await importFile(a.page, fromB)
  await expect(a.page.getByRole('alert')).toContainText('другая версия 2')
  await expect(a.page.getByRole('button', { name: 'Загрузить', exact: true })).toHaveCount(0)
  expect(await dump(a.page)).toEqual(beforeConflict)
  expect(beforeConflict.instructions).toHaveLength(before.instructions!.length)

  await a.context.close()
  await b.context.close()
})

test('отказ IndexedDB во время импорта не оставляет частичных записей', async ({ browser, baseURL }) => {
  test.skip(test.info().project.name !== 'desktop', 'два устройства моделируются в одном проекте')
  const a = await device(browser, baseURL)
  const id = await createPublished(a.page, 'Чай', STEPS)
  await runTrial(a.page, 1, ['С помощью', 'Самостоятельно', 'Самостоятельно'])
  const file = await exportFile(a.page, id, 'Результаты для редактора')

  const b = await device(browser, baseURL)
  await b.page.goto('/')
  await importFile(b.page, file)
  // Запись испытаний падает, как при нехватке места: инструкция и версии уже добавлены в той же транзакции.
  await b.page.evaluate(() => {
    const original = IDBObjectStore.prototype.add
    IDBObjectStore.prototype.add = function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['add']>) {
      if (this.name === 'sessions') throw new DOMException('Simulated write failure', 'QuotaExceededError')
      return original.apply(this, args)
    }
  })
  await b.page.getByRole('button', { name: 'Загрузить', exact: true }).click()
  await expect(b.page.getByRole('alert')).toContainText('Ничего не загружено')
  const state = await dump(b.page)
  expect(state.instructions).toEqual([])
  expect(state.versions).toEqual([])
  expect(state.sessions).toEqual([])
  expect(state.issues).toEqual([])
  // Библиотека по-прежнему пустая.
  await b.page.goto('/')
  await expect(b.page.getByRole('heading', { level: 1, name: /Проверяйте инструкции на деле/ })).toBeVisible()

  await a.context.close()
  await b.context.close()
})
