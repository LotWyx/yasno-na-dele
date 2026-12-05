import { expect, test, type Browser, type Page } from '@playwright/test'
import { checkConsole, createPublished, publishButton, runTrial, saved, stepFields, track, expectTaskSaved } from './helpers'

/**
 * Резервная копия всей библиотеки: два независимых профиля браузера (своя IndexedDB у каждого).
 * A — несколько инструкций, версии, черновики, завершённые и незавершённое испытание, задача;
 * B — чистая база: восстановление, сверка всех таблиц, продолжение испытания, повтор без дублей.
 */

checkConsole()
test.skip(({ isMobile }) => isMobile, 'два устройства моделируются в настольном профиле')

const TABLES = ['instructions', 'versions', 'drafts', 'sessions', 'issues'] as const
type Dump = Record<(typeof TABLES)[number], Array<Record<string, unknown>>>

async function device(browser: Browser, baseURL: string | undefined) {
  const context = await browser.newContext({ baseURL })
  return { context, page: track(await context.newPage()) }
}

/** Все таблицы в обход приложения, по id; без примера. */
async function dump(page: Page): Promise<Dump> {
  const raw = await page.evaluate(
    (names) =>
      new Promise<Record<string, Array<Record<string, unknown>>>>((resolve) => {
        const open = indexedDB.open('yasno-na-dele')
        open.onsuccess = () => {
          const tx = open.result.transaction(names)
          const out: Record<string, Array<Record<string, unknown>>> = {}
          for (const name of names) {
            const req = tx.objectStore(name).getAll()
            req.onsuccess = () => (out[name] = req.result)
          }
          tx.oncomplete = () => {
            open.result.close()
            resolve(out)
          }
        }
      }),
    [...TABLES],
  )
  const demo = new Set(raw.instructions!.filter((i) => i.origin === 'demo').map((i) => i.id as string))
  const key = (row: Record<string, unknown>) => String(row.id ?? row.instructionId)
  const result = {} as Dump
  for (const table of TABLES) {
    result[table] = raw[table]!
      .filter((row) => !demo.has(String(table === 'instructions' ? row.id : row.instructionId)))
      .sort((x, y) => key(x).localeCompare(key(y)))
  }
  return result
}

async function saveBackup(page: Page): Promise<string> {
  await page.goto('/#/data')
  await expect(page.locator('[data-backup-summary]')).toContainText('В копию войдут')
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Создать резервную копию' }).click(),
  ])
  expect(file.suggestedFilename()).toMatch(/^yasno-backup-\d{4}-\d{2}-\d{2}\.json$/)
  return file.path()
}

async function chooseBackup(page: Page, path: string) {
  await page.goto('/#/data')
  await page.getByLabel('Файл резервной копии').setInputFiles(path)
}

/** Библиотека A: всё, что должно пережить перенос. */
async function prepareA(page: Page) {
  // Пример в той же базе (загружается с пустой библиотеки) — в копию не войдёт.
  await page.goto('/')
  await page.getByRole('button', { name: 'Посмотреть пример' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Фруктовый десерт' })).toBeVisible()
  const tea = await createPublished(page, 'Чай', ['Налейте воду в чайник.', 'Включите чайник.', 'Положите пакетик в чашку.'])
  await runTrial(page, 1, ['Самостоятельно', 'С подсказкой', 'Самостоятельно'], {
    1: { reasons: ['Не найден предмет'], note: 'Искал кнопку' },
  })
  await page.goto(`/#/instructions/${tea}`)
  await runTrial(page, 1, ['Самостоятельно', 'С помощью', 'Самостоятельно'])

  // Задача редактору по шагу 2.
  await page.goto(`/#/instructions/${tea}/issues`)
  const card = page.locator('article', { has: page.getByRole('heading', { name: 'Включите чайник.' }) })
  await card.getByRole('button', { name: 'Создать задачу' }).click()
  await card.getByLabel(/Что исправить/).fill('Сказать, где кнопка.')
  await card.getByRole('button', { name: 'Сохранить задачу' }).click()
  await expectTaskSaved(card, 'Сказать, где кнопка.')

  // Версия 2 и незавершённое испытание по ней.
  await page.goto(`/#/instructions/${tea}/edit`)
  await stepFields(page).nth(1).fill('Нажмите кнопку внизу чайника.')
  await expect(saved(page)).toBeVisible()
  await publishButton(page).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Опубликовать версию 2' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Чай' })).toBeVisible()
  await page.getByRole('button', { name: 'Начать испытание версии 2' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Действие 1 из 3' })).toBeVisible()
  await page.locator('label', { has: page.getByRole('radio', { name: 'Самостоятельно', exact: true }) }).click()
  await expect(saved(page)).toBeVisible()

  // Неопубликованный черновик версии 3.
  await page.goto(`/#/instructions/${tea}/edit`)
  await stepFields(page).nth(2).fill('Положите один пакетик в чашку.')
  await expect(saved(page)).toBeVisible()

  // Вторая инструкция и третья — только черновик.
  await createPublished(page, 'Бутерброд', ['Возьмите хлеб.', 'Положите сыр.'])
  await page.goto('/')
  await page.getByRole('button', { name: /^(Новая инструкция|Создать инструкцию)$/ }).filter({ visible: true }).first().click()
  await page.getByLabel('Название').fill('Каша')
  await stepFields(page).first().fill('Насыпьте крупу в кастрюлю.')
  await expect(saved(page)).toBeVisible()

  return tea
}

test('A → резервная копия → чистый B: все таблицы совпадают, испытание продолжается, повтор без дублей', async ({
  browser,
  baseURL,
}) => {
  // Два профиля и полный набор данных: сценарий длинный, под нагрузкой полного прогона 30 с мало.
  test.setTimeout(90_000)
  const a = await device(browser, baseURL)
  const tea = await prepareA(a.page)

  await a.page.goto('/#/data')
  await expect(a.page.locator('[data-backup-summary]')).toHaveText(
    'В копию войдут: 3 инструкции, 3 опубликованные версии, 2 черновика, 3 испытания (незавершённых: 1), 1 задача редактору.',
  )
  await expect(a.page.getByText('Вымышленный пример в копию не входит')).toBeVisible()
  await expect(a.page.getByText('Файл не зашифрован')).toBeVisible()
  const path = await saveBackup(a.page)
  const source = await dump(a.page)
  expect(source.sessions.some((s) => s.status === 'in_progress')).toBe(true)

  const b = await device(browser, baseURL)
  await b.page.goto('/')
  await chooseBackup(b.page, path)
  const preview = b.page.locator('[data-restore-preview]')
  await expect(preview).toBeVisible()
  const row = (name: string) => preview.getByRole('row', { name: new RegExp(`^${name}`) })
  await expect(row('Инструкции').getByRole('cell')).toHaveText(['3', '0'])
  await expect(row('Испытания')).toContainText('незавершённых: 1')
  await b.page.getByRole('button', { name: 'Восстановить', exact: true }).click()
  await expect(b.page.getByRole('status').filter({ hasText: 'Восстановлено' })).toBeVisible()

  // Полное сравнение всех сущностей.
  expect(await dump(b.page)).toEqual(source)

  // Незавершённое испытание продолжается на B.
  await b.page.goto(`/#/instructions/${tea}`)
  await b.page.getByRole('link', { name: 'Продолжить испытание' }).click()
  await expect(b.page.getByRole('heading', { level: 1, name: /Действие \d из 3/ })).toBeVisible()

  // Повторная загрузка ничего не добавляет.
  const before = await dump(b.page)
  await chooseBackup(b.page, path)
  await expect(b.page.getByText('Добавлять нечего')).toBeVisible()
  await expect(b.page.getByRole('button', { name: 'Восстановить', exact: true })).toHaveCount(0)
  expect(await dump(b.page)).toEqual(before)

  // Пример на B не появился, а библиотека показывает восстановленное.
  await b.page.goto('/')
  await expect(b.page.getByRole('link', { name: /Чай/ }).first()).toBeVisible()
  await expect(b.page.getByText('Фруктовый десерт')).toHaveCount(0)

  await a.context.close()
  await b.context.close()
})

test('конфликт на непустой базе: расходящаяся инструкция не перезаписывается, остальные восстанавливаются', async ({
  browser,
  baseURL,
}) => {
  // Два профиля и полный набор данных: сценарий длинный, под нагрузкой полного прогона 30 с мало.
  test.setTimeout(90_000)
  const a = await device(browser, baseURL)
  const tea = await createPublished(a.page, 'Чай', ['Налейте воду.', 'Включите чайник.'])
  await runTrial(a.page, 1, ['Самостоятельно', 'С помощью'])
  await createPublished(a.page, 'Бутерброд', ['Возьмите хлеб.', 'Положите сыр.'])
  const path = await saveBackup(a.page)

  // B: восстановил копию, затем изменил задачу по «Чаю» у себя; у B есть и своя инструкция.
  const b = await device(browser, baseURL)
  await b.page.goto('/')
  await chooseBackup(b.page, path)
  await b.page.getByRole('button', { name: 'Восстановить', exact: true }).click()
  await expect(b.page.getByRole('status').filter({ hasText: 'Восстановлено' })).toBeVisible()
  await b.page.goto(`/#/instructions/${tea}/issues`)
  const card = b.page.locator('article', { has: b.page.getByRole('heading', { name: 'Включите чайник.' }) })
  await card.getByRole('button', { name: 'Создать задачу' }).click()
  await card.getByLabel(/Что исправить/).fill('Задача, поставленная на B.')
  await card.getByRole('button', { name: 'Сохранить задачу' }).click()
  await expectTaskSaved(card, 'Задача, поставленная на B.')
  await createPublished(b.page, 'Своя на B', ['Шаг один.', 'Шаг два.'])

  // A тем временем ставит свою задачу на тот же шаг и добавляет инструкцию.
  await a.page.goto(`/#/instructions/${tea}/issues`)
  const cardA = a.page.locator('article', { has: a.page.getByRole('heading', { name: 'Включите чайник.' }) })
  await cardA.getByRole('button', { name: 'Создать задачу' }).click()
  await cardA.getByLabel(/Что исправить/).fill('Задача, поставленная на A.')
  await cardA.getByRole('button', { name: 'Сохранить задачу' }).click()
  await expectTaskSaved(cardA, 'Задача, поставленная на A.')
  await createPublished(a.page, 'Компот', ['Налейте воду.', 'Положите ягоды.'])
  const second = await saveBackup(a.page)

  const before = await dump(b.page)
  await chooseBackup(b.page, second)
  const blocked = b.page.getByRole('alert').filter({ hasText: 'Не восстановится: 1 инструкция' })
  await expect(blocked).toContainText('«Чай»')
  await expect(blocked).toContainText('уже есть своя задача по этому действию')
  await b.page.getByRole('button', { name: 'Восстановить', exact: true }).click()
  await expect(b.page.getByRole('status').filter({ hasText: 'Восстановлено' })).toBeVisible()

  const after = await dump(b.page)
  // Всё, что было на B, осталось как было.
  for (const table of TABLES) for (const r of before[table]) expect(after[table]).toContainEqual(r)
  expect(after.issues.map((i) => i.task)).toEqual(['Задача, поставленная на B.'])
  expect(after.instructions.map((i) => i.title).sort()).toEqual(['Бутерброд', 'Компот', 'Своя на B', 'Чай'])

  await a.context.close()
  await b.context.close()
})

test('отказ IndexedDB при восстановлении — откат: ничего не записано; файл переноса и копия не путаются', async ({
  browser,
  baseURL,
}) => {
  // Два профиля и полный набор данных: сценарий длинный, под нагрузкой полного прогона 30 с мало.
  test.setTimeout(90_000)
  const a = await device(browser, baseURL)
  const id = await createPublished(a.page, 'Чай', ['Налейте воду.', 'Включите чайник.'])
  await runTrial(a.page, 1, ['Самостоятельно', 'С помощью'])
  const path = await saveBackup(a.page)

  const b = await device(browser, baseURL)
  await b.page.goto('/')
  await chooseBackup(b.page, path)
  await expect(b.page.locator('[data-restore-preview]')).toBeVisible()
  await b.page.evaluate(() => {
    const original = IDBObjectStore.prototype.add
    IDBObjectStore.prototype.add = function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['add']>) {
      if (this.name === 'sessions') throw new DOMException('Simulated write failure', 'QuotaExceededError')
      return original.apply(this, args)
    }
  })
  await b.page.getByRole('button', { name: 'Восстановить', exact: true }).click()
  await expect(b.page.getByRole('alert')).toContainText('Ничего не восстановлено')
  const state = await dump(b.page)
  for (const table of TABLES) expect(state[table]).toEqual([])

  // Резервную копию нельзя загрузить как файл переноса — и наоборот; объяснение ведёт на нужную страницу.
  await b.page.goto('/#/import')
  await b.page.getByLabel('Файл JSON').setInputFiles(path)
  await expect(b.page.getByRole('alert')).toContainText('Это резервная копия всех данных')
  await b.page.getByRole('link', { name: 'Перейти к резервным копиям' }).click()
  await expect(b.page.getByRole('heading', { level: 1, name: 'Данные и резервные копии' })).toBeVisible()

  await a.page.goto(`/#/instructions/${id}/export`)
  const [transfer] = await Promise.all([
    a.page.waitForEvent('download'),
    a.page.getByRole('button', { name: 'Сохранить файл' }).click(),
  ])
  await chooseBackup(b.page, await transfer.path())
  await expect(b.page.getByRole('alert')).toContainText('Это файл переноса одной инструкции')

  await a.context.close()
  await b.context.close()
})

for (const width of [320, 375, 768, 1440]) {
  test(`страница данных на ширине ${width}: действия доступны, нет горизонтальной прокрутки`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    await createPublished(page, 'Чай', ['Налейте воду.', 'Включите чайник.'])
    await page.goto('/#/data')
    await expect(page.getByRole('button', { name: 'Создать резервную копию' })).toBeEnabled()
    await expect(page.getByLabel('Файл резервной копии')).toBeVisible()
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    expect(overflow).toBeLessThanOrEqual(0)
    // В глобальной навигации нового пункта нет; страница открывается из подвала.
    await page.goto('/')
    await expect(page.getByRole('navigation', { name: 'Основная навигация' }).getByRole('link', { name: /Данные/ })).toHaveCount(0)
    await page.getByRole('contentinfo').getByRole('link', { name: 'Резервная копия' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Данные и резервные копии' })).toBeVisible()
  })
}
