import { readFile } from 'node:fs/promises'
import { expect, test, type Browser, type Dialog, type Page } from '@playwright/test'
import { checkConsole, createPublished, openTab, publishButton, runTrial, track, expectTaskSaved } from './helpers'

/** Вкладка раздела инструкции (этап 4: разделы — вкладками в контексте инструкции). */
const sectionTab = (page: Page, name: string) =>
  page.getByRole('navigation', { name: 'Разделы инструкции' }).getByRole('link', { name: new RegExp(`^${name}`) })

checkConsole()

/** Регрессионные сценарии по замечаниям аудита третьего этапа (reports/stage-3-review.md). */

const STEPS = ['Положите лист на стол.', 'Сложите лист пополам.', 'Нарисуйте круг.']
const card = (page: Page) => page.locator('article').first()

type StoredIssue = { id: string; task: string; revision: number; status: string }
async function storedIssues(page: Page) {
  return page.evaluate(
    () =>
      new Promise<StoredIssue[]>((resolve) => {
        const open = indexedDB.open('yasno-na-dele')
        open.onsuccess = () => {
          const req = open.result.transaction('issues').objectStore('issues').getAll()
          req.onsuccess = () => {
            open.result.close()
            resolve(req.result as StoredIssue[])
          }
        }
      }),
  )
}

/** Инструкция, испытание с затруднением на шаге 2 и задача с исходным текстом. Возвращает id. */
async function withIssue(page: Page) {
  const id = await createPublished(page, 'Открытка', STEPS)
  await runTrial(page, 1, ['Самостоятельно', 'С подсказкой', 'Самостоятельно'])
  await page.goto(`/#/instructions/${id}/issues`)
  await card(page).getByRole('button', { name: 'Создать задачу' }).click()
  await card(page).getByLabel(/Что исправить/).fill('Исходная задача')
  await card(page).getByRole('button', { name: 'Сохранить задачу' }).click()
  await expectTaskSaved(card(page), 'Исходная задача')
  return id
}

test.describe('S3-01: два редактора одной задачи', () => {
  test('правка другой вкладки не перезаписывается молча, локальный текст сохраняется', async ({ page, context }) => {
    const id = await withIssue(page)
    const b = await openTab(context)
    await b.goto(`/#/instructions/${id}/issues`)

    // A открывает форму от ревизии 1 и печатает, не сохраняя.
    await card(page).getByRole('button', { name: 'Изменить текст задачи' }).click()
    await card(page).getByLabel(/Что исправить/).fill('Правка первого редактора')

    // B сохраняет свою правку.
    await card(b).getByRole('button', { name: 'Изменить текст задачи' }).click()
    await card(b).getByLabel(/Что исправить/).fill('Правка второго редактора')
    await card(b).getByRole('button', { name: 'Сохранить текст' }).click()
    await expectTaskSaved(card(b), 'Правка второго редактора')

    // A получает фоновое обновление снимка (150 мс после события Dexie) и только потом сохраняет.
    await page.waitForTimeout(800)
    await card(page).getByRole('button', { name: 'Сохранить текст' }).click()

    const conflict = card(page).getByRole('alert')
    await expect(conflict).toContainText('Задачу изменили в другой вкладке')
    await expect(conflict).toContainText('Правка второго редактора')
    await expect(page.getByText('Текст задачи сохранён.')).toHaveCount(0)
    await expect(card(page).getByLabel(/Что исправить/)).toHaveValue('Правка первого редактора')
    let [issue] = await storedIssues(page)
    expect(issue).toMatchObject({ task: 'Правка второго редактора', revision: 2 })

    // Уход внутри приложения не теряет локальный текст: сохранить нельзя без решения — предупреждение.
    await page.getByRole('link', { name: 'Открытка' }).first().click()
    const leave = page.getByRole('dialog', { name: 'Правки не сохранены' })
    await expect(leave).toBeVisible()
    await leave.getByRole('button', { name: 'Остаться' }).click()
    await expect(card(page).getByLabel(/Что исправить/)).toHaveValue('Правка первого редактора')
    ;[issue] = await storedIssues(page)
    expect(issue?.task).toBe('Правка второго редактора')

    // Осознанное решение: сохранить свой текст после повторной сверки.
    await conflict.getByRole('button', { name: 'Сохранить мой текст' }).click()
    await expect(card(page).getByText('Правка первого редактора')).toBeVisible()
    ;[issue] = await storedIssues(page)
    expect(issue).toMatchObject({ task: 'Правка первого редактора', revision: 3 })
  })

  test('смена состояния в другой вкладке не мешает сохранить текст и не теряется', async ({ page, context }) => {
    const id = await withIssue(page)
    const b = await openTab(context)
    await b.goto(`/#/instructions/${id}/issues`)
    await card(page).getByRole('button', { name: 'Изменить текст задачи' }).click()
    await card(page).getByLabel(/Что исправить/).fill('Текст A')
    await card(b).locator('label', { hasText: 'В работе' }).click()
    await expect(card(b).getByRole('radio', { name: 'В работе' })).toBeChecked()
    await page.waitForTimeout(800)
    await card(page).getByRole('button', { name: 'Сохранить текст' }).click()
    await expectTaskSaved(card(page), 'Текст A')
    await expect(card(page).getByRole('radio', { name: 'В работе' })).toBeChecked()
    const [issue] = await storedIssues(page)
    expect(issue).toMatchObject({ task: 'Текст A', status: 'in_progress', revision: 3 })
  })

  test('можно взять актуальный текст другой вкладки', async ({ page, context }) => {
    const id = await withIssue(page)
    const b = await openTab(context)
    await b.goto(`/#/instructions/${id}/issues`)
    await card(page).getByRole('button', { name: 'Изменить текст задачи' }).click()
    await card(page).getByLabel(/Что исправить/).fill('Моя версия')
    await card(b).getByRole('button', { name: 'Изменить текст задачи' }).click()
    await card(b).getByLabel(/Что исправить/).fill('Версия B')
    await card(b).getByRole('button', { name: 'Сохранить текст' }).click()
    await expectTaskSaved(card(b), 'Версия B')
    await page.waitForTimeout(800)
    await card(page).getByRole('button', { name: 'Сохранить текст' }).click()
    await card(page).getByRole('alert').getByRole('button', { name: 'Взять текст из другой вкладки' }).click()
    await expect(card(page).getByLabel(/Что исправить/)).toHaveValue('Версия B')
    // Теперь сохранение идёт от новой ревизии и проходит без конфликта.
    await card(page).getByLabel(/Что исправить/).fill('Версия B, уточнённая')
    await card(page).getByRole('button', { name: 'Сохранить текст' }).click()
    await expectTaskSaved(card(page), 'Версия B, уточнённая')
    const [issue] = await storedIssues(page)
    expect(issue).toMatchObject({ task: 'Версия B, уточнённая', revision: 3 })
  })
})

/** Отдельный профиль браузера — своя IndexedDB, как другое устройство. */
async function device(browser: Browser, baseURL: string | undefined) {
  const context = await browser.newContext({ baseURL })
  return { context, page: track(await context.newPage()) }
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

async function exportJson(page: Page, instructionId: string, kind: string) {
  await page.goto(`/#/instructions/${instructionId}/export`)
  await page.locator('label', { hasText: kind }).click()
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /^Сохранить файл/ }).click()])
  return JSON.parse(await readFile((await download.path())!, 'utf8'))
}

async function chooseFile(page: Page, json: unknown, name = 'file.json') {
  await page.goto('/#/import')
  await page.getByLabel(/Файл JSON/).setInputFiles({ name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(json)) })
}

/** Обновление страницы, которое должно вызвать стандартное предупреждение браузера. Возвращает диалог. */
async function reloadExpectingWarning(page: Page): Promise<Dialog> {
  const dialog = page.waitForEvent('dialog', { timeout: 5000 })
  await page.evaluate(() => {
    setTimeout(() => location.reload(), 0)
  })
  const shown = await dialog
  expect(shown.type()).toBe('beforeunload')
  return shown
}

/** Обновление без предупреждения: любой диалог фиксируется и проваливает проверку. */
async function reloadWithoutWarning(page: Page) {
  const dialogs: string[] = []
  const onDialog = (d: Dialog) => {
    dialogs.push(d.type())
    void d.accept()
  }
  page.on('dialog', onDialog)
  await page.reload()
  page.off('dialog', onDialog)
  expect(dialogs).toEqual([])
}

test.describe('S3R-01: обновление и закрытие вкладки с несохранённой задачей', () => {
  test('несохранённый текст: предупреждение браузера; отказ сохраняет текст, согласие ничего не записывает', async ({ page }) => {
    await withIssue(page)
    // Открыть форму без правок — предупреждения нет.
    await card(page).getByRole('button', { name: 'Изменить текст задачи' }).click()
    await reloadWithoutWarning(page)

    await card(page).getByRole('button', { name: 'Изменить текст задачи' }).click()
    const field = card(page).getByLabel(/Что исправить/)
    await field.fill('Несохранённая правка')
    const first = await reloadExpectingWarning(page)
    await first.dismiss()
    await expect(field).toHaveValue('Несохранённая правка')
    expect((await storedIssues(page))[0]).toMatchObject({ task: 'Исходная задача', revision: 1 })

    // Закрытие вкладки — то же предупреждение; при отказе вкладка остаётся открытой.
    const closing = page.waitForEvent('dialog')
    await page.close({ runBeforeUnload: true })
    const onClose = await closing
    expect(onClose.type()).toBe('beforeunload')
    await onClose.dismiss()
    expect(page.isClosed()).toBe(false)
    await expect(field).toHaveValue('Несохранённая правка')

    // Согласие уйти: страница обновлена, текст не записан автоматически.
    const second = await reloadExpectingWarning(page)
    await Promise.all([page.waitForEvent('load'), second.accept()])
    await expectTaskSaved(card(page), 'Исходная задача')
    expect((await storedIssues(page))[0]).toMatchObject({ task: 'Исходная задача', revision: 1 })
  })

  test('конфликт двух вкладок: предупреждение при обновлении, локальный текст цел, чужой не перезаписан', async ({ page, context }) => {
    const id = await withIssue(page)
    const b = await openTab(context)
    await b.goto(`/#/instructions/${id}/issues`)
    await card(page).getByRole('button', { name: 'Изменить текст задачи' }).click()
    const field = card(page).getByLabel(/Что исправить/)
    await field.fill('Локальный текст A')

    await card(b).getByRole('button', { name: 'Изменить текст задачи' }).click()
    await card(b).getByLabel(/Что исправить/).fill('Сохранённый текст B')
    await card(b).getByRole('button', { name: 'Сохранить текст' }).click()
    await expectTaskSaved(card(b), 'Сохранённый текст B')

    // Фоновое обновление библиотеки в A не трогает локальный текст.
    await page.waitForTimeout(800)
    await expect(field).toHaveValue('Локальный текст A')
    await card(page).getByRole('button', { name: 'Сохранить текст' }).click()
    await expect(card(page).getByRole('alert')).toContainText('Задачу изменили в другой вкладке')

    const warning = await reloadExpectingWarning(page)
    await warning.dismiss()
    await expect(field).toHaveValue('Локальный текст A')
    await expect(card(page).getByRole('alert')).toContainText('Сохранённый текст B')
    expect((await storedIssues(page))[0]).toMatchObject({ task: 'Сохранённый текст B', revision: 2 })

    // Даже согласие уйти не записывает конфликтующий текст поверх B.
    const again = await reloadExpectingWarning(page)
    await Promise.all([page.waitForEvent('load'), again.accept()])
    await expect(card(page).getByText('Сохранённый текст B')).toBeVisible()
    expect((await storedIssues(page))[0]).toMatchObject({ task: 'Сохранённый текст B', revision: 2 })
  })

  test('после сохранения, отмены и разрешения конфликта лишнего предупреждения нет', async ({ page, context }) => {
    const id = await withIssue(page)
    // Сохранение.
    await card(page).getByRole('button', { name: 'Изменить текст задачи' }).click()
    await card(page).getByLabel(/Что исправить/).fill('Сохранённая правка')
    await card(page).getByRole('button', { name: 'Сохранить текст' }).click()
    await expectTaskSaved(card(page), 'Сохранённая правка')
    await reloadWithoutWarning(page)

    // Отмена.
    await card(page).getByRole('button', { name: 'Изменить текст задачи' }).click()
    await card(page).getByLabel(/Что исправить/).fill('Передумал')
    await card(page).getByRole('button', { name: 'Отмена' }).click()
    await reloadWithoutWarning(page)
    expect((await storedIssues(page))[0]?.task).toBe('Сохранённая правка')

    // Конфликт, разрешённый выбором текста другой вкладки, — тоже без предупреждения.
    const b = await openTab(context)
    await b.goto(`/#/instructions/${id}/issues`)
    await card(page).getByRole('button', { name: 'Изменить текст задачи' }).click()
    await card(page).getByLabel(/Что исправить/).fill('Текст A')
    await card(b).getByRole('button', { name: 'Изменить текст задачи' }).click()
    await card(b).getByLabel(/Что исправить/).fill('Текст B')
    await card(b).getByRole('button', { name: 'Сохранить текст' }).click()
    await expectTaskSaved(card(b), 'Текст B')
    await page.waitForTimeout(800)
    await card(page).getByRole('button', { name: 'Сохранить текст' }).click()
    await card(page).getByRole('alert').getByRole('button', { name: 'Взять текст из другой вкладки' }).click()
    await expect(card(page).getByLabel(/Что исправить/)).toHaveValue('Текст B')
    await reloadWithoutWarning(page)
    expect((await storedIssues(page))[0]).toMatchObject({ task: 'Текст B' })
  })
})

test.describe('Переход во время сохранения задачи', () => {
  test('уход дожидается идущей записи, а не запускает вторую: нет ложного конфликта и диалога', async ({ page }) => {
    await withIssue(page)
    await card(page).getByRole('button', { name: 'Изменить текст задачи' }).click()
    await card(page).getByLabel(/Что исправить/).fill('Правка перед уходом')
    // Запись задачи задерживается: другая транзакция держит таблицу ~1,5 с.
    await page.evaluate(
      () =>
        new Promise<void>((started) => {
          const open = indexedDB.open('yasno-na-dele')
          open.onsuccess = () => {
            const tx = open.result.transaction('issues', 'readwrite')
            const store = tx.objectStore('issues')
            const until = performance.now() + 1500
            const spin = () => {
              if (performance.now() < until) store.count().onsuccess = spin
            }
            spin()
            tx.oncomplete = () => open.result.close()
            started()
          }
        }),
    )
    await card(page).getByRole('button', { name: 'Сохранить текст' }).click()
    // Пока запись ждёт, редактор уходит по ссылке в шапке.
    await page.getByRole('banner').getByRole('link', { name: 'Инструкции' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Инструкции' })).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    const issues = await storedIssues(page)
    expect(issues).toHaveLength(1)
    expect(issues[0]).toMatchObject({ task: 'Правка перед уходом', revision: 2 })
  })
})

test.describe('S3-02: повторяющиеся шаги черновика', () => {
  test.beforeEach(() => {
    test.skip(test.info().project.name !== 'desktop', 'два устройства моделируются в одном проекте')
  })

  test('файл с повторяющимися stepId в черновике отклоняется целиком до записи', async ({ page, browser, baseURL }) => {
    const id = await createPublished(page, 'Открытка', STEPS)
    const json = await exportJson(page, id, 'Инструкция для наставника')
    const version = json.versions[0]
    const dup = crypto.randomUUID()
    json.kind = 'results'
    json.draft = {
      instructionId: id,
      title: 'Открытка',
      description: '',
      steps: [...version.steps.map((s: { stepId: string; text: string }) => ({ stepId: s.stepId, text: s.text })), { stepId: dup, text: 'Шаг А' }, { stepId: dup, text: 'Шаг Б' }],
      baseVersionId: version.id,
      revision: 1,
      updatedAt: new Date().toISOString(),
    }
    const b = await device(browser, baseURL)
    await b.page.goto('/')
    const before = await dump(b.page)
    await chooseFile(b.page, json)
    await expect(b.page.getByRole('alert')).toContainText('В черновике из файла повторяются действия')
    await expect(b.page.getByRole('button', { name: 'Загрузить', exact: true })).toHaveCount(0)
    expect(await dump(b.page)).toEqual(before)
    await b.context.close()
  })

  test('черновик с повторяющимися stepId не публикуется, черновик и версия 1 сохраняются', async ({ page }) => {
    const id = await createPublished(page, 'Открытка', STEPS)
    await page.getByRole('link', { name: 'Внести правки' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Черновик версии 2' })).toBeVisible()
    // Повреждение в обход редактора, затем перезагрузка: редактор читает черновик из базы.
    await page.evaluate(
      (instructionId) =>
        new Promise<void>((resolve) => {
          const open = indexedDB.open('yasno-na-dele')
          open.onsuccess = () => {
            const store = open.result.transaction('drafts', 'readwrite').objectStore('drafts')
            const get = store.get(instructionId)
            get.onsuccess = () => {
              const dup = crypto.randomUUID()
              const draft = get.result
              draft.steps.push({ stepId: dup, text: 'Шаг А' }, { stepId: dup, text: 'Шаг Б' })
              draft.revision += 1
              store.put(draft).onsuccess = () => {
                open.result.close()
                resolve()
              }
            }
          }
        }),
      id,
    )
    await page.reload()
    await expect(page.getByRole('heading', { level: 1, name: 'Черновик версии 2' })).toBeVisible()
    const before = await dump(page)
    // Публиковать повреждённый черновик нельзя: редактор показывает причину и не предлагает публикацию.
    await expect(page.getByRole('alert')).toContainText('одинаковый идентификатор')
    await expect(publishButton(page)).toHaveCount(0)
    await page.waitForTimeout(500)
    const after = await dump(page)
    expect(after.versions).toEqual(before.versions)
    expect(after.versions).toHaveLength(1)
    expect(after.drafts).toEqual(before.drafts)

    // Явное восстановление: тексты сохраняются, шагам выдаются свои идентификаторы, затем публикация.
    await page.getByRole('button', { name: 'Разделить повторяющиеся действия' }).click()
    await expect(page.getByRole('textbox', { name: /^Действие 5 из 5$/ })).toHaveValue('Шаг Б')
    await expect(page.getByText(/Сохранено в/).filter({ visible: true })).toBeVisible()
    await publishButton(page).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Опубликовать версию 2' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Открытка' })).toBeVisible()
    const published = await dump(page)
    const v2 = (published.versions as Array<{ number: number; steps: Array<{ stepId: string; text: string }> }>).find((v) => v.number === 2)!
    expect(new Set(v2.steps.map((s) => s.stepId)).size).toBe(5)
    expect(v2.steps.map((s) => s.text).slice(3)).toEqual(['Шаг А', 'Шаг Б'])
    expect(published.versions).toContainEqual(before.versions![0])
    // Испытание по новой версии запускается.
    await page.getByRole('button', { name: 'Начать испытание версии 2' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Действие 1 из 5' })).toBeVisible()
  })
})

/**
 * Диагностическое наполнение базы: N завершённых испытаний по всем шагам последней версии,
 * заметки предельной длины, затруднение на шаге 1 и задача, ссылающаяся на все такие наблюдения.
 * Записи проходят тот же контракт целостности, что и созданные через интерфейс.
 */
async function seedTrials(page: Page, instructionId: string, count: number) {
  await page.evaluate(
    ([id, n]) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('yasno-na-dele')
        open.onsuccess = () => {
          const db = open.result
          const read = db.transaction('versions').objectStore('versions').index('instructionId').getAll(id)
          read.onsuccess = () => {
            const version = (read.result as Array<{ id: string; number: number; steps: Array<{ stepId: string }> }>).sort((a, b) => b.number - a.number)[0]!
            const tx = db.transaction(['sessions', 'issues'], 'readwrite')
            const sources: string[] = []
            const base = Date.parse('2026-11-01T09:00:00.000Z')
            for (let i = 0; i < n; i++) {
              const at = new Date(base + i * 3_600_000).toISOString()
              const observations = version.steps.map((step, s) => {
                const obsId = crypto.randomUUID()
                if (s === 0) sources.push(obsId)
                return {
                  id: obsId,
                  stepId: step.stepId,
                  outcome: s === 0 ? 'prompted' : 'independent',
                  reasons: s === 0 ? ['quantity'] : [],
                  note: `Заметка ${i}-${s} `.padEnd(250, 'ж'),
                  updatedAt: at,
                }
              })
              tx.objectStore('sessions').add({
                id: crypto.randomUUID(),
                instructionId: id,
                instructionVersionId: version.id,
                versionNumber: version.number,
                origin: 'user',
                status: 'finished',
                currentStepId: version.steps.at(-1)!.stepId,
                observations,
                startedAt: at,
                finishedAt: at,
                updatedAt: at,
                revision: 2,
              })
            }
            const now = new Date().toISOString()
            tx.objectStore('issues').add({
              id: crypto.randomUUID(),
              instructionId: id,
              instructionVersionId: version.id,
              versionNumber: version.number,
              stepId: version.steps[0]!.stepId,
              origin: 'user',
              status: 'in_progress',
              task: 'Уточнить количество',
              sourceObservationIds: sources,
              createdAt: now,
              updatedAt: now,
              revision: 1,
            })
            tx.oncomplete = () => {
              db.close()
              resolve()
            }
            tx.onerror = () => reject(tx.error)
          }
        }
      }),
    [instructionId, count] as const,
  )
}

/** Сохраняет «Результаты для редактора». Большой набор приложение отдаёт частями — сохраняются все. */
async function exportAllParts(page: Page, instructionId: string): Promise<string[]> {
  await page.goto(`/#/instructions/${instructionId}/export`)
  await page.locator('label', { hasText: 'Результаты для редактора' }).click()
  const single = page.waitForEvent('download', { timeout: 4000 }).catch(() => null)
  await page.getByRole('button', { name: 'Сохранить файл' }).click()
  const download = await single
  if (download) return [(await download.path())!]
  const parts = page.getByRole('button', { name: /^Сохранить часть \d+ из \d+/ })
  await expect(parts.first()).toBeVisible()
  const paths: string[] = []
  for (let i = 0; i < (await parts.count()); i++) {
    const [d] = await Promise.all([page.waitForEvent('download'), parts.nth(i).click()])
    paths.push((await d.path())!)
  }
  return paths
}

async function importPath(page: Page, path: string) {
  await page.goto('/#/import')
  await page.getByLabel(/Файл JSON/).setInputFiles(path)
}

const byId = (rows: unknown[] | undefined) =>
  [...(rows ?? [])].sort((a, b) => ((a as { id: string }).id < (b as { id: string }).id ? -1 : 1))

const MANY_STEPS = Array.from({ length: 30 }, (_, i) => `Шаг номер ${i + 1}: аккуратно выполните действие.`)

test.describe('S3-03: большой набор результатов', () => {
  test.beforeEach(() => {
    test.skip(test.info().project.name !== 'desktop', 'два устройства моделируются в одном проекте')
  })

  test('30 шагов, 60 испытаний, 1800 наблюдений: каждый созданный файл загружается, данные восстанавливаются полностью', async ({ page, browser, baseURL }) => {
    test.setTimeout(120_000)
    const id = await createPublished(page, 'Большая инструкция', MANY_STEPS)
    await seedTrials(page, id, 60)
    await page.reload()
    const source = await dump(page)
    expect(source.sessions).toHaveLength(60)
    expect((source.sessions as Array<{ observations: unknown[] }>).reduce((n, s) => n + s.observations.length, 0)).toBe(1800)

    const files = await exportAllParts(page, id)
    const b = await device(browser, baseURL)
    await b.page.goto('/')
    for (const file of files) {
      await importPath(b.page, file)
      await expect(b.page.getByRole('alert')).toHaveCount(0)
      await expect(b.page.getByRole('button', { name: 'Загрузить', exact: true })).toBeVisible({ timeout: 15_000 })
      await b.page.getByRole('button', { name: 'Загрузить', exact: true }).click()
      await expect(b.page.getByRole('heading', { level: 1, name: 'Большая инструкция' })).toBeVisible()
    }
    const restored = await dump(b.page)
    expect(byId(restored.versions)).toEqual(byId(source.versions))
    expect(byId(restored.sessions)).toEqual(byId(source.sessions))
    expect(byId(restored.issues)).toEqual(byId(source.issues))

    // Повторная загрузка любого файла ничего не добавляет.
    await importPath(b.page, files[0]!)
    await expect(b.page.getByText('Всё из этого файла уже есть на устройстве')).toBeVisible()
    expect(await dump(b.page)).toEqual(restored)
    await b.context.close()
  })

  test('набор больше 4 МБ сохраняется частями; порядок загрузки объяснён, данные восстанавливаются', async ({ page, browser, baseURL }) => {
    test.setTimeout(180_000)
    const id = await createPublished(page, 'Большая инструкция', MANY_STEPS)
    await seedTrials(page, id, 250)
    await page.reload()
    const source = await dump(page)

    const files = await exportAllParts(page, id)
    expect(files.length).toBeGreaterThanOrEqual(2)
    for (const file of files) {
      const text = await readFile(file, 'utf8')
      expect(Buffer.byteLength(text, 'utf8')).toBeLessThanOrEqual(4 * 1024 * 1024)
    }

    const b = await device(browser, baseURL)
    await b.page.goto('/')
    // Последняя часть содержит задачу по наблюдениям из предыдущих: первой её загрузить нельзя.
    await importPath(b.page, files.at(-1)!)
    await expect(b.page.getByRole('alert')).toContainText('Сначала загрузите части 1')
    await expect(b.page.getByRole('button', { name: 'Загрузить', exact: true })).toHaveCount(0)
    expect((await dump(b.page)).sessions).toEqual([])

    for (const [i, file] of files.entries()) {
      await importPath(b.page, file)
      await expect(b.page.getByText(`Часть ${i + 1} из ${files.length}`).first()).toBeVisible({ timeout: 20_000 })
      await b.page.getByRole('button', { name: 'Загрузить', exact: true }).click()
      await expect(b.page.getByRole('heading', { level: 1, name: 'Большая инструкция' })).toBeVisible({ timeout: 20_000 })
    }
    const restored = await dump(b.page)
    expect(byId(restored.versions)).toEqual(byId(source.versions))
    expect(byId(restored.sessions)).toEqual(byId(source.sessions))
    expect(byId(restored.issues)).toEqual(byId(source.issues))
    await b.context.close()
  })
})

test.describe('S3-04 и S3-05: контракт входящих данных', () => {
  test.beforeEach(() => {
    test.skip(test.info().project.name !== 'desktop', 'два устройства моделируются в одном проекте')
  })

  test('S3-04: та же отметка в другой инструкции — конфликт, база не меняется', async ({ page, browser, baseURL }) => {
    const first = await createPublished(page, 'Первая', STEPS)
    await runTrial(page, 1, ['С помощью', 'Самостоятельно', 'Самостоятельно'])
    const a = await dump(page)
    const takenId = (a.sessions![0] as { observations: Array<{ id: string }> }).observations[0]!.id
    expect(first).toBeTruthy()

    const other = await device(browser, baseURL)
    const second = await createPublished(other.page, 'Вторая', STEPS)
    await runTrial(other.page, 1, ['С помощью', 'Самостоятельно', 'Самостоятельно'])
    const json = await exportJson(other.page, second, 'Результаты для редактора')
    const ownId = json.sessions[0].observations[0].id
    await other.context.close()

    await chooseFile(page, JSON.parse(JSON.stringify(json).replaceAll(ownId, takenId)))
    await expect(page.getByRole('alert')).toContainText('совпадают по идентификатору с отметками другого испытания')
    await expect(page.getByRole('button', { name: 'Загрузить', exact: true })).toHaveCount(0)
    expect(await dump(page)).toEqual(a)
  })

  test('S3-05: черновик от устаревшей версии не загружается, его текст виден до подтверждения', async ({ page, browser, baseURL }) => {
    const id = await createPublished(page, 'Открытка', STEPS)
    const v1 = (await dump(page)).versions![0] as { id: string; steps: Array<{ stepId: string; text: string }> }
    await page.getByRole('link', { name: 'Внести правки' }).click()
    await page.getByRole('textbox', { name: /^Действие 1 из/ }).fill('Положите чистый лист на стол.')
    await expect(page.getByText(/Сохранено в/).filter({ visible: true })).toBeVisible()
    await publishButton(page).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Опубликовать версию 2' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Открытка' })).toBeVisible()
    const json = await exportJson(page, id, 'Результаты для редактора')
    json.draft = {
      instructionId: id,
      title: 'Открытка',
      description: '',
      steps: v1.steps.map((s) => ({ stepId: s.stepId, text: `${s.text} (правка из старого черновика)` })),
      baseVersionId: v1.id,
      revision: 2,
      updatedAt: new Date().toISOString(),
    }

    const b = await device(browser, baseURL)
    await b.page.goto('/')
    await chooseFile(b.page, json)
    await expect(b.page.getByText(/Черновик из файла не загружается: он начат от версии 1, а последняя версия — 2/)).toBeVisible()
    await b.page.getByText(/Текст черновика из файла/).click()
    await expect(b.page.getByText('Сложите лист пополам. (правка из старого черновика)')).toBeVisible()
    await b.page.getByRole('button', { name: 'Загрузить', exact: true }).click()
    await expect(b.page.getByRole('heading', { level: 1, name: 'Открытка' })).toBeVisible()
    const after = await dump(b.page)
    expect(after.drafts).toEqual([])
    expect(after.versions).toHaveLength(2)
    // Редактор не заходит в тупик: черновик начинается от последней версии.
    await b.page.getByRole('link', { name: 'Внести правки' }).click()
    await expect(b.page.getByRole('heading', { level: 1, name: 'Черновик версии 3' })).toBeVisible()
    await expect(b.page.getByText(/Опубликовать его нельзя/)).toHaveCount(0)
    await b.context.close()
  })
})

test('S3-06: сравнение показывает пять исходов, испытания и проверенные шаги — числа совпадают с исходными наблюдениями', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Посмотреть пример' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Фруктовый десерт' })).toBeVisible()
  const data = await dump(page)
  type V = { id: string; number: number; steps: Array<{ stepId: string }> }
  type S = { instructionVersionId: string; status: string; observations: Array<{ stepId: string; outcome: string }> }
  const versions = (data.versions as V[]).sort((a, b) => a.number - b.number)
  const sessions = data.sessions as S[]
  const outcomes = ['independent', 'prompted', 'assisted', 'not_completed', 'not_tested']
  const expected = (version: V, stepId: string) => {
    const own = sessions.filter((s) => s.instructionVersionId === version.id && s.status === 'finished')
    const marks = own.map((s) => s.observations.find((o) => o.stepId === stepId)?.outcome)
    return [
      ...outcomes.map((o) => marks.filter((m) => m === o).length),
      marks.filter((m) => m === undefined).length,
      own.length,
      marks.filter((m) => m !== undefined && m !== 'not_tested').length,
    ].map(String)
  }

  await sectionTab(page, 'Сравнение').click()
  const rows = page.locator('[data-compare-step]')
  await expect(rows).toHaveCount(5)
  for (let i = 0; i < 5; i++) {
    const row = rows.nth(i)
    const stepId = (await row.getAttribute('data-compare-step'))!
    await row.getByText('Все результаты').click()
    const table = row.getByRole('table')
    const cells = async (col: number) =>
      table.locator('tbody tr').evaluateAll((trs, c) => trs.map((tr) => tr.querySelectorAll('td')[c]!.textContent!.trim()), col)
    expect(await cells(0), `шаг ${i + 1}, версия 1`).toEqual(expected(versions[0]!, stepId))
    expect(await cells(1), `шаг ${i + 1}, версия 2`).toEqual(expected(versions[1]!, stepId))
  }
  // Шаг 3: в v1 две подсказки и одна помощь; в v2 — трижды самостоятельно.
  expect(await rows.nth(2).getByRole('table').locator('tbody tr').nth(1).locator('td').first().textContent()).toBe('2')
  await expect(page.getByText(/доказ(ано|анно)|эффективн(ее|ость доказана)/i)).toHaveCount(0)
})

/** Элементы, которые закрывает видимое уведомление: кнопки, поля, ссылки, таблица предпросмотра, текст карточек. */
async function coveredByToasts(page: Page) {
  return page.evaluate(() => {
    const toasts = [...document.querySelectorAll<HTMLElement>('[data-toast]')].filter((t) => t.offsetParent !== null || getComputedStyle(t).position === 'fixed')
    const rects = toasts.map((t) => t.getBoundingClientRect())
    const targets = [...document.querySelectorAll<HTMLElement>('button, a, input, textarea, select, summary, table, [data-problem-card] p, [data-problem-card] h3')]
    const hits: string[] = []
    for (const el of targets) {
      if (el.closest('[data-toast]')) continue
      const r = el.getBoundingClientRect()
      if (r.width === 0 || r.height === 0) continue
      if (rects.some((t) => r.left < t.right && r.right > t.left && r.top < t.bottom && r.bottom > t.top)) {
        hits.push(`${el.tagName.toLowerCase()}: ${(el.textContent ?? '').trim().slice(0, 40)}`)
      }
    }
    return { toasts: toasts.length, hits }
  })
}

test('S3-07: уведомления не перекрывают предпросмотр, замечания, сравнение, экспорт и редактор', async ({ page }) => {
  test.skip(test.info().project.name !== 'desktop', 'ширины задаются внутри теста')
  test.setTimeout(120_000)
  for (const [width, height] of [
    [320, 700],
    [375, 812],
    [768, 1024],
    [1440, 900],
  ] as const) {
    await page.setViewportSize({ width, height })
    await page.goto('/')
    await page.evaluate(() => indexedDB.deleteDatabase('yasno-na-dele'))
    await page.reload()
    await page.getByRole('button', { name: 'Посмотреть пример' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Фруктовый десерт' })).toBeVisible()
    const id = /#\/instructions\/([0-9a-f-]+)/.exec(page.url())![1]!

    // Сразу после загрузки примера — к замечаниям: прежнее сообщение не ложится на карточки.
    await sectionTab(page, 'Замечания').click()
    await expect(page.locator('article').first()).toBeVisible()
    expect((await coveredByToasts(page)).hits, `замечания ${width}`).toEqual([])
    // Действие на карточке даёт сообщение в потоке страницы.
    const withTask = page.locator('article', { has: page.getByRole('radio', { name: 'В работе' }) }).first()
    await withTask.locator('label', { hasText: 'В работе' }).click()
    await withTask.scrollIntoViewIfNeeded()
    await expect(page.locator('[data-toast]').first()).toBeVisible()
    expect((await coveredByToasts(page)).hits, `замечания после действия ${width}`).toEqual([])

    // Экспорт: сообщение о сохранённом файле.
    await page.goto(`/#/instructions/${id}/export`)
    await page.locator('label', { hasText: 'Результаты для редактора' }).click()
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Сохранить файл' }).click()])
    await expect(page.locator('[data-toast]').first()).toBeVisible()
    expect((await coveredByToasts(page)).hits, `экспорт ${width}`).toEqual([])

    // Импорт того же файла сразу после экспорта: предпросмотр не закрыт.
    await page.goto('/#/import')
    await page.getByLabel(/Файл JSON/).setInputFiles((await download.path())!)
    await expect(page.getByRole('table', { name: 'Что изменится' })).toBeVisible()
    expect((await coveredByToasts(page)).hits, `импорт ${width}`).toEqual([])

    await page.goto(`/#/instructions/${id}/compare`)
    await expect(page.locator('[data-compare-step]').first()).toBeVisible()
    expect((await coveredByToasts(page)).hits, `сравнение ${width}`).toEqual([])

    // Редактор: удаление шага даёт сообщение с «Вернуть».
    await page.goto(`/#/instructions/${id}/edit`)
    await page.getByRole('button', { name: 'Удалить действие 2' }).click()
    const undo = page.locator('[data-toast]').getByRole('button', { name: 'Вернуть' })
    await expect(undo).toBeVisible()
    expect((await coveredByToasts(page)).hits, `редактор ${width}`).toEqual([])
    await undo.click()
  }
})
