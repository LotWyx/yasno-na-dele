import { expect, test, type Page } from '@playwright/test'
import {
  breakReads,
  breakWrites,
  checkConsole,
  holdStore,
  horizontalOverflow,
  loadDemo,
  openTab,
  readStored,
  readStoredDraft,
  releaseStore,
  repairReads,
  repairWrites,
  writeStored,
} from './helpers'

/**
 * Регрессии аудита второго этапа (reports/stage-2-review.md, S2-01–S2-09).
 * Задержка записи — удержанием транзакции той же таблицы, отказы — подменой методов IndexedDB.
 */
checkConsole()

type StoredObservation = { id: string; stepId: string; outcome: string; reasons: string[]; note: string; updatedAt: string }
type StoredSession = {
  id: string
  instructionVersionId: string
  status: string
  currentStepId: string | null
  observations: StoredObservation[]
  finishedAt?: string | null
  revision: number
}
type StoredVersion = { id: string; steps: Array<{ stepId: string; text: string }> }

const stepHeading = (page: Page, n: number, total = 5) =>
  page.getByRole('heading', { level: 1, name: `Действие ${n} из ${total}` })
const reviewHeading = (page: Page) => page.getByRole('heading', { level: 1, name: 'Проверка перед завершением' })
const resultsHeading = (page: Page) => page.getByRole('heading', { level: 1, name: /Итоги испытания/ })
const outcome = (page: Page, name: string) => page.getByRole('radio', { name, exact: true })
const choose = (page: Page, name: string) => page.locator('label', { has: outcome(page, name) }).click()
const next = (page: Page) => page.getByRole('button', { name: /^(Дальше|К проверке)$/ })
const saved = (page: Page) => page.getByText(/Сохранено в/).filter({ visible: true })
const saving = (page: Page) => page.getByText('Сохраняем…').filter({ visible: true }).first()
const leaveDialog = (page: Page) => page.getByRole('dialog', { name: 'Правки не сохранены' })
const finishButton = (page: Page) => page.getByRole('button', { name: 'Завершить испытание' })

/** Переход не состоялся: спустя время, за которое он обычно завершается, экран и адрес прежние. */
async function stillOn(page: Page, url: RegExp) {
  await page.waitForTimeout(500)
  expect(page.url()).toMatch(url)
}

function trialId(page: Page) {
  const id = /#\/trials\/([0-9a-f-]+)/.exec(page.url())?.[1]
  if (!id) throw new Error(`нет id испытания в ${page.url()}`)
  return id
}

async function startDemoTrial(page: Page) {
  const instructionId = await loadDemo(page)
  await page.getByRole('button', { name: 'Начать испытание версии 2' }).click()
  await expect(stepHeading(page, 1)).toBeVisible()
  return { instructionId, sessionId: trialId(page) }
}

async function markAllAndReview(page: Page, choice = 'Самостоятельно') {
  for (let i = 1; i <= 5; i++) {
    await expect(stepHeading(page, i)).toBeVisible()
    await choose(page, choice)
    await expect(saved(page)).toBeVisible()
    await next(page).click()
  }
  await expect(reviewHeading(page)).toBeVisible()
  await expect(saved(page)).toBeVisible()
}

async function readVersion(page: Page, versionId: string) {
  return readStored<StoredVersion>(page, 'versions', versionId)
}

test.describe('S2-01: уход во время незавершённой записи', () => {
  test('испытание: уход ждёт записи, при отказе — предупреждение, отметка не теряется', async ({ page }) => {
    const { sessionId } = await startDemoTrial(page)
    // Сверка после начала испытания успевает пройти: удерживается именно запись отметки.
    await page.waitForTimeout(500)
    await holdStore(page, 'sessions')
    await breakWrites(page, 'sessions')
    await choose(page, 'С подсказкой')
    await expect(saving(page)).toBeVisible()

    await page.getByRole('link', { name: 'Выйти из испытания' }).click()
    // Запись ещё не подтверждена — экран не размонтируется и «Сохранено» не появляется.
    await stillOn(page, /#\/trials\//)
    await expect(stepHeading(page, 1)).toBeVisible()
    await expect(saved(page)).toHaveCount(0)

    await releaseStore(page)
    const dialog = leaveDialog(page)
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: 'Остаться' }).click()
    await expect(stepHeading(page, 1)).toBeVisible()
    await expect(outcome(page, 'С подсказкой')).toBeChecked()

    await repairWrites(page)
    await page.getByRole('button', { name: 'Повторить сохранение' }).click()
    await expect(saved(page)).toBeVisible()
    const session = await readStored<StoredSession>(page, 'sessions', sessionId)
    expect(session?.observations.map((o) => o.outcome)).toEqual(['prompted'])
  })

  test('испытание: если задержанная запись удалась, уход продолжается сам', async ({ page }) => {
    const { sessionId } = await startDemoTrial(page)
    // Сверка после начала испытания успевает пройти: удерживается именно запись отметки.
    await page.waitForTimeout(500)
    await holdStore(page, 'sessions')
    await choose(page, 'С помощью')
    await expect(saving(page)).toBeVisible()
    await page.getByRole('link', { name: 'Выйти из испытания' }).click()
    await stillOn(page, /#\/trials\//)
    await expect(stepHeading(page, 1)).toBeVisible()

    await releaseStore(page)
    await expect(page.getByRole('heading', { level: 1, name: 'Фруктовый десерт' })).toBeVisible()
    await expect(leaveDialog(page)).toBeHidden()
    const session = await readStored<StoredSession>(page, 'sessions', sessionId)
    expect(session?.observations.map((o) => o.outcome)).toEqual(['assisted'])
  })

  test('редактор: уход во время записи черновика не теряет правку при отказе', async ({ page }) => {
    const instructionId = await loadDemo(page)
    await page.getByRole('link', { name: 'Внести правки' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Черновик версии 3' })).toBeVisible()
    await expect(saved(page)).toBeVisible()
    // Сверка с базой после открытия (через 120 мс после записи) успевает пройти: удерживается именно запись.
    await page.waitForTimeout(500)

    await holdStore(page, 'drafts')
    await breakWrites(page, 'drafts')
    await page.getByLabel('Название').fill('Фруктовый десерт с ягодами')
    // Задержка набора — 600 мс: после неё запись уже начата и ждёт транзакцию.
    await page.waitForTimeout(800)
    await expect(saving(page)).toBeVisible()

    await page.getByRole('navigation', { name: 'Основная навигация' }).getByRole('link', { name: 'Инструкции' }).click()
    await stillOn(page, /\/edit$/)
    await expect(page.getByRole('heading', { level: 1, name: 'Черновик версии 3' })).toBeVisible()

    await releaseStore(page)
    const dialog = leaveDialog(page)
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: 'Остаться' }).click()
    await expect(page.getByLabel('Название')).toHaveValue('Фруктовый десерт с ягодами')

    await repairWrites(page)
    await page.getByRole('button', { name: 'Повторить сохранение' }).click()
    await expect(saved(page)).toBeVisible()
    expect((await readStoredDraft(page, instructionId))?.title).toBe('Фруктовый десерт с ягодами')
  })
})

test('S2-02: ошибка фонового чтения не размонтирует испытание и не теряет заметку', async ({ page, context }) => {
  const { instructionId, sessionId } = await startDemoTrial(page)
  await choose(page, 'С подсказкой')
  await expect(saved(page)).toBeVisible()
  await page.getByRole('button', { name: 'Добавить заметку' }).click()

  const note = 'Несохранённая заметка до ошибки чтения'
  await breakWrites(page, 'sessions')
  await page.getByLabel(/Заметка/).fill(note)
  await expect(page.getByRole('alert').filter({ hasText: 'Не удалось сохранить отметку' })).toBeVisible()
  await breakReads(page, 'instructions')

  // Вкладка Б меняет инструкцию — вкладка А перечитывает библиотеку и получает отказ чтения.
  const tabB = await openTab(context)
  await tabB.goto(`/#/instructions/${instructionId}/edit`)
  await tabB.getByLabel('Название').fill('Фруктовый десерт — правка Б')
  await expect(saved(tabB)).toBeVisible()

  const readFailure = page.getByText('Не удалось обновить данные из хранилища браузера')
  await expect(readFailure).toBeVisible()
  await expect(page.getByText('Не удалось открыть локальное хранилище')).toHaveCount(0)
  await expect(stepHeading(page, 1)).toBeVisible()
  await expect(page.getByLabel(/Заметка/)).toHaveValue(note)
  // Ложного «Сохранено» нет: заметка по-прежнему не записана.
  await expect(saved(page)).toHaveCount(0)

  await repairReads(page)
  await page.getByRole('button', { name: 'Повторить чтение' }).click()
  await expect(readFailure).toBeHidden()
  await repairWrites(page)
  await page.getByRole('button', { name: 'Повторить сохранение' }).click()
  await expect(saved(page)).toBeVisible()
  const session = await readStored<StoredSession>(page, 'sessions', sessionId)
  expect(session?.observations[0]).toMatchObject({ outcome: 'prompted', note })
  await tabB.close()
})

test.describe('S2-03: завершение испытания', () => {
  test('во время завершения отметки не меняются; итог совпадает с подтверждённым снимком', async ({ page }) => {
    const { sessionId } = await startDemoTrial(page)
    await markAllAndReview(page)
    await page.waitForTimeout(600)

    await holdStore(page, 'sessions')
    await finishButton(page).click()
    // Попытка открыть первый шаг и изменить отметку, пока завершение ждёт базу.
    const firstRow = page.getByRole('button', { name: /Действие 1\./ })
    await expect(firstRow).toBeDisabled()
    await firstRow.click({ force: true })
    await expect(reviewHeading(page)).toBeVisible()
    await expect(page.getByRole('button', { name: 'К действиям' })).toBeDisabled()

    await releaseStore(page)
    await expect(resultsHeading(page)).toBeVisible()
    const session = await readStored<StoredSession>(page, 'sessions', sessionId)
    expect(session?.status).toBe('finished')
    expect(session?.observations.map((o) => o.outcome)).toEqual(Array(5).fill('independent'))
  })

  test('если завершить не удалось, редактирование возвращается и правка сохраняется', async ({ page }) => {
    const { sessionId } = await startDemoTrial(page)
    await markAllAndReview(page)
    await page.waitForTimeout(600)

    await holdStore(page, 'sessions')
    await breakWrites(page, 'sessions')
    await finishButton(page).click()
    await expect(page.getByRole('button', { name: /Действие 1\./ })).toBeDisabled()
    await releaseStore(page)
    await expect(page.getByText('Не удалось завершить испытание').first()).toBeVisible()
    await expect(reviewHeading(page)).toBeVisible()

    await repairWrites(page)
    await page.getByRole('button', { name: /Действие 1\./ }).click()
    await expect(stepHeading(page, 1)).toBeVisible()
    await choose(page, 'С помощью')
    await expect(saved(page)).toBeVisible()
    const session = await readStored<StoredSession>(page, 'sessions', sessionId)
    expect(session?.status).toBe('in_progress')
    expect(session?.observations[0]?.outcome).toBe('assisted')
  })
})

test.describe('S2-04: целостность при открытии испытания', () => {
  const corrupted = (page: Page) => page.getByRole('heading', { level: 1, name: 'Запись испытания повреждена' })

  test('подменённый текст версии при прежней контрольной сумме', async ({ page }) => {
    const { sessionId } = await startDemoTrial(page)
    await choose(page, 'Самостоятельно')
    await expect(saved(page)).toBeVisible()
    const session = await readStored<StoredSession>(page, 'sessions', sessionId)
    const version = await readVersion(page, session!.instructionVersionId)
    const tampered = structuredClone(version!)
    tampered.steps[0]!.text = 'Подменённый текст шага'
    await writeStored(page, 'versions', tampered)

    await page.reload()
    await expect(corrupted(page)).toBeVisible()
    await expect(page.getByText('Подменённый текст шага')).toHaveCount(0)
    await expect(page.getByRole('radio')).toHaveCount(0)
    // Запись не удалена и не перезаписана.
    const after = await readStored<StoredSession>(page, 'sessions', sessionId)
    expect(after?.revision).toBe(session?.revision)
    expect(after?.observations).toHaveLength(1)
  })

  test('наблюдение по чужому шагу и чужой текущий шаг', async ({ page }) => {
    const { sessionId } = await startDemoTrial(page)
    await choose(page, 'Самостоятельно')
    await expect(saved(page)).toBeVisible()
    const session = (await readStored<StoredSession>(page, 'sessions', sessionId))!
    const foreign = crypto.randomUUID()
    const first = session.observations[0]!
    await writeStored(page, 'sessions', {
      ...session,
      currentStepId: foreign,
      observations: [...session.observations, { ...first, id: crypto.randomUUID(), stepId: foreign }],
    })

    await page.reload()
    await expect(corrupted(page)).toBeVisible()
    await expect(page.getByRole('radio')).toHaveCount(0)
    const after = await readStored<StoredSession>(page, 'sessions', sessionId)
    expect(after?.observations).toHaveLength(2)
    expect(after?.revision).toBe(session.revision)
  })

  test('повреждение во время испытания останавливает запись поверх записи', async ({ page }) => {
    const { sessionId } = await startDemoTrial(page)
    await choose(page, 'Самостоятельно')
    await expect(saved(page)).toBeVisible()
    const session = (await readStored<StoredSession>(page, 'sessions', sessionId))!
    await writeStored(page, 'sessions', { ...session, status: 'finished', finishedAt: null, revision: session.revision + 1 })

    await expect(page.getByText('Запись испытания в браузере повреждена')).toBeVisible()
    await expect(outcome(page, 'С помощью')).toBeDisabled()
    const after = await readStored<StoredSession>(page, 'sessions', sessionId)
    expect(after?.revision).toBe(session.revision + 1)
    expect(after?.finishedAt).toBeNull()
  })
})

test('S2-05: итоги, удалённые в другой вкладке, не показываются как существующие', async ({ page, context }) => {
  await startDemoTrial(page)
  await markAllAndReview(page)
  await finishButton(page).click()
  await expect(resultsHeading(page)).toBeVisible()

  const tabB = await openTab(context)
  await tabB.goto(page.url())
  await expect(resultsHeading(tabB)).toBeVisible()

  await page.getByRole('button', { name: 'Удалить испытание' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Удалить испытание' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Фруктовый десерт' })).toBeVisible()

  await expect(tabB.getByRole('heading', { level: 1, name: 'Испытание удалили' })).toBeVisible()
  await expect(resultsHeading(tabB)).toHaveCount(0)
  await expect(tabB.getByRole('button', { name: 'Удалить испытание' })).toHaveCount(0)
  await expect(tabB.getByRole('link', { name: 'К версии 2' })).toBeVisible()
  await tabB.close()
})

test.describe('S2-06: итоги без оснований для вывода', () => {
  test('ни одного проверенного шага — нейтральное сообщение', async ({ page }) => {
    await startDemoTrial(page)
    for (let i = 1; i <= 5; i++) await next(page).click()
    await finishButton(page).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Завершить испытание' }).click()
    await expect(resultsHeading(page)).toBeVisible()
    await expect(page.getByText('Ни одно действие не проверено')).toBeVisible()
    await expect(page.getByText(/сработал/)).toHaveCount(0)
  })

  test('только «Не проверялось» и пропуски — тоже без вывода о тексте', async ({ page }) => {
    await startDemoTrial(page)
    await choose(page, 'Не проверялось')
    await expect(saved(page)).toBeVisible()
    for (let i = 1; i <= 5; i++) await next(page).click()
    await finishButton(page).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Завершить испытание' }).click()
    await expect(page.getByText('Ни одно действие не проверено')).toBeVisible()
    await expect(page.getByText(/сработал/)).toHaveCount(0)
  })

  test('без затруднений — описание, а не оценка качества', async ({ page }) => {
    await startDemoTrial(page)
    await choose(page, 'Самостоятельно')
    await expect(saved(page)).toBeVisible()
    for (let i = 1; i <= 5; i++) await next(page).click()
    await finishButton(page).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Завершить испытание' }).click()
    await expect(page.getByText('Затруднений не отмечено в 1 проверенном действии из 5')).toBeVisible()
    await expect(page.getByText(/сработал/)).toHaveCount(0)
  })
})

for (const width of [320, 375]) {
  test(`S2-07: испытание при тексте 200% на ${width} px`, async ({ page }) => {
    test.skip(test.info().project.name !== 'desktop', 'ширина задаётся внутри теста')
    await page.setViewportSize({ width, height: width === 320 ? 700 : 812 })
    await startDemoTrial(page)
    await choose(page, 'С подсказкой')
    await page.getByRole('button', { name: 'Добавить заметку' }).click()
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '200%'
    })
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0)
    const inside = async (label: string, locator: ReturnType<Page['locator']>) => {
      const box = await locator.boundingBox()
      expect(box, label).not.toBeNull()
      expect(box!.x, label).toBeGreaterThanOrEqual(0)
      expect(box!.x + box!.width, label).toBeLessThanOrEqual(width + 0.5)
    }
    for (const name of ['Самостоятельно', 'С подсказкой', 'С помощью', 'Не получилось', 'Не проверялось']) {
      await inside(name, page.locator('label', { has: outcome(page, name) }))
    }
    await inside('заметка', page.getByLabel(/Заметка/))
    await inside('Назад', page.getByRole('button', { name: 'Назад' }))
    await inside('Дальше', next(page))
    // Подписи не обрезаны: текст кнопки помещается в кнопку.
    for (const button of [page.getByRole('button', { name: 'Назад' }), next(page)]) {
      expect(await button.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
    }
    const dir = process.env.SCREENSHOTS_DIR
    if (dir) await page.screenshot({ path: `${dir}/text200-${width}.png`, fullPage: true })

    for (let i = 1; i <= 5; i++) await next(page).click()
    await expect(reviewHeading(page)).toBeVisible()
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0)
    await inside('К действиям', page.getByRole('button', { name: 'К действиям' }))
    await inside('Завершить', finishButton(page))
  })
}

test('S2-08: на 320 px проверка показывает формулировки шагов полностью', async ({ page }) => {
  test.skip(test.info().project.name !== 'desktop', 'ширина задаётся внутри теста')
  await page.setViewportSize({ width: 320, height: 700 })
  await startDemoTrial(page)
  for (let i = 1; i <= 5; i++) await next(page).click()
  await expect(reviewHeading(page)).toBeVisible()
  const rows = page.getByRole('list', { name: 'Действия и отметки' }).getByRole('button')
  await expect(rows).toHaveCount(5)
  for (const row of await rows.all()) {
    const text = row.locator('[data-step-text]')
    // Текст не обрезан: видимая высота равна полной.
    expect(await text.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1)
    const textBox = await text.boundingBox()
    // Под текст отдана основная ширина строки (раньше колонка «Изменить» оставляла около 125 px).
    expect(textBox!.width).toBeGreaterThanOrEqual(170)
  }
  expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0)
})

test('S2-09: уведомление о примере не перехватывает нажатия в испытании', async ({ page }) => {
  test.skip(test.info().project.name !== 'desktop', 'ширина задаётся внутри теста')
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('/')
  await page.getByRole('button', { name: 'Посмотреть пример' }).click()
  await page.getByRole('button', { name: 'Начать испытание версии 2' }).click()
  await expect(stepHeading(page, 1)).toBeVisible()
  await choose(page, 'С подсказкой')
  // Без ожидания исчезновения уведомлений: нажатие доходит до кнопки с первого раза.
  await page.getByRole('button', { name: 'Добавить заметку' }).click({ timeout: 2000 })
  await expect(page.getByLabel(/Заметка/)).toBeFocused()
  // Ни одно уведомление не лежит поверх рабочих кнопок.
  const toasts = await page.locator('[data-toast]').all()
  for (const target of [page.getByRole('button', { name: 'Назад' }), next(page), page.getByLabel(/Заметка/)]) {
    const box = (await target.boundingBox())!
    for (const t of toasts) {
      const tb = await t.boundingBox()
      if (!tb) continue
      const overlap = tb.x < box.x + box.width && box.x < tb.x + tb.width && tb.y < box.y + box.height && box.y < tb.y + tb.height
      expect(overlap).toBe(false)
    }
  }
})

test('S2-09: уведомление во время испытания не лежит поверх вариантов, заметки и кнопок', async ({ page, context }) => {
  test.skip(test.info().project.name !== 'desktop', 'ширина задаётся внутри теста')
  await page.setViewportSize({ width: 375, height: 812 })
  await startDemoTrial(page)
  await choose(page, 'С подсказкой')
  await expect(saved(page)).toBeVisible()
  await page.getByRole('button', { name: 'Добавить заметку' }).click()

  // Другая вкладка меняет отметку — здесь появляется информационное уведомление.
  const tabB = await openTab(context)
  await tabB.goto(page.url())
  await choose(tabB, 'С помощью')
  await expect(saved(tabB)).toBeVisible()
  const notice = page.locator('[data-toast]').filter({ hasText: 'Отметки обновлены' })
  await expect(notice).toBeVisible()

  const box = (await notice.boundingBox())!
  const targets = [
    page.getByRole('button', { name: 'Назад' }),
    next(page),
    page.getByLabel(/Заметка/),
    ...['Самостоятельно', 'С подсказкой', 'С помощью', 'Не получилось', 'Не проверялось'].map((name) =>
      page.locator('label', { has: outcome(page, name) }),
    ),
  ]
  for (const target of targets) {
    const t = await target.boundingBox()
    if (!t) continue
    const overlap = box.x < t.x + t.width && t.x < box.x + box.width && box.y < t.y + t.height && t.y < box.y + box.height
    expect(overlap, (await target.textContent()) ?? '').toBe(false)
  }
  await tabB.close()
})
