import { expect, test, type Page } from '@playwright/test'
import { breakWrites, checkConsole, horizontalOverflow, loadDemo, openTab, readStored, repairWrites } from './helpers'

/** Вкладка раздела инструкции (этап 4: разделы — вкладками в контексте инструкции). */
const sectionTab = (page: Page, name: string) =>
  page.getByRole('navigation', { name: 'Разделы инструкции' }).getByRole('link', { name: new RegExp(`^${name}`) })

checkConsole()

type StoredSession = {
  instructionVersionId: string
  status: string
  currentStepId: string | null
  observations: Array<{ stepId: string; outcome: string; reasons: string[]; note: string }>
}
type StoredVersion = { id: string; steps: Array<{ stepId: string }> }

const stepHeading = (page: Page, n: number, total = 5) =>
  page.getByRole('heading', { level: 1, name: `Действие ${n} из ${total}` })
const outcome = (page: Page, name: string) => page.getByRole('radio', { name, exact: true })
/** Нажатие на вариант, как пальцем: по подписи, сам переключатель визуально скрыт. */
const choose = (page: Page, name: string) => page.locator('label', { has: outcome(page, name) }).click()
const reason = (page: Page, name: string) => page.getByRole('checkbox', { name })
const toggleReason = (page: Page, name: string) => page.locator('label', { has: reason(page, name) }).click()
const next = (page: Page) => page.getByRole('button', { name: /^(Дальше|К проверке)$/ })
const trialSaved = (page: Page) => page.getByText(/Сохранено в/).filter({ visible: true })

function trialId(page: Page) {
  const id = /#\/trials\/([0-9a-f-]+)/.exec(page.url())?.[1]
  if (!id) throw new Error(`нет id испытания в ${page.url()}`)
  return id
}

/** Загружает пример и начинает испытание его последней версии. */
async function startDemoTrial(page: Page) {
  const instructionId = await loadDemo(page)
  await page.getByRole('button', { name: 'Начать испытание версии 2' }).click()
  await expect(stepHeading(page, 1)).toBeVisible()
  return { instructionId, sessionId: trialId(page) }
}

test('испытание начинается только по опубликованной версии и привязано к ней', async ({ page }) => {
  const { instructionId, sessionId } = await startDemoTrial(page)
  const session = await readStored<StoredSession>(page, 'sessions', sessionId)
  const versions = await page.evaluate(
    (id) =>
      new Promise<StoredVersion[]>((resolve) => {
        const open = indexedDB.open('yasno-na-dele')
        open.onsuccess = () => {
          const req = open.result.transaction('versions').objectStore('versions').index('instructionId').getAll(id)
          req.onsuccess = () => resolve(req.result as StoredVersion[])
        }
      }),
    instructionId,
  )
  const v2 = versions.find((v) => v.id === session?.instructionVersionId)
  expect(v2, 'испытание ссылается на существующую версию').toBeTruthy()
  expect(versions.filter((v) => v.id === session?.instructionVersionId)).toHaveLength(1)
  expect(session?.currentStepId).toBe(v2?.steps[0]?.stepId)

  // У неопубликованной инструкции нет кнопки испытания: её страница — редактор.
  // На смартфоне создание — действие библиотеки: в заголовке или в пустом состоянии.
  await page.goto('/')
  await page.getByRole('button', { name: /^(Новая инструкция|Создать инструкцию)$/ }).filter({ visible: true }).first().click()
  await expect(page.getByRole('heading', { level: 1, name: 'Новая инструкция' })).toBeVisible()
  await expect(page.getByRole('button', { name: /Начать испытание/ })).toHaveCount(0)
})

test('пять шагов отмечаются по одному нажатию, без текста и без автоперехода', async ({ page }) => {
  const { sessionId } = await startDemoTrial(page)
  const choices = ['Самостоятельно', 'С подсказкой', 'С помощью', 'Не получилось', 'Не проверялось']
  for (const [i, choice] of choices.entries()) {
    await expect(stepHeading(page, i + 1)).toBeVisible()
    await choose(page, choice)
    // Выбор не переключает шаг сам.
    await expect(stepHeading(page, i + 1)).toBeVisible()
    await expect(outcome(page, choice)).toBeChecked()
    await expect(trialSaved(page)).toBeVisible()
    await next(page).click()
  }
  await expect(page.getByRole('heading', { level: 1, name: 'Проверка перед завершением' })).toBeVisible()
  await expect(page.getByText('Отмечено 5 из 5.')).toBeVisible()

  const session = await readStored<StoredSession>(page, 'sessions', sessionId)
  expect(session?.observations.map((o) => o.outcome)).toEqual([
    'independent',
    'prompted',
    'assisted',
    'not_completed',
    'not_tested',
  ])
  expect(session?.observations.every((o) => o.note === '' && o.reasons.length === 0)).toBe(true)
})

test('перезагрузка посреди испытания: тот же шаг, отметки, причины и заметка на месте', async ({ page }) => {
  const { sessionId } = await startDemoTrial(page)
  await choose(page, 'Самостоятельно')
  await next(page).click()
  await choose(page, 'С подсказкой')
  await toggleReason(page, 'Неясное количество')
  await page.getByRole('button', { name: 'Добавить заметку' }).click()
  await page.getByLabel(/Заметка/).fill('Спросил, какой толщины кружочки.')
  await expect(trialSaved(page)).toBeVisible()
  await next(page).click()
  await expect(stepHeading(page, 3)).toBeVisible()
  await expect(trialSaved(page)).toBeVisible()

  await page.reload()
  await expect(stepHeading(page, 3)).toBeVisible()
  await expect(page.getByText('Отмечено 2 из 5')).toBeVisible()
  await page.getByRole('button', { name: 'Назад' }).click()
  await expect(stepHeading(page, 2)).toBeVisible()
  await expect(outcome(page, 'С подсказкой')).toBeChecked()
  await expect(page.getByRole('checkbox', { name: 'Неясное количество' })).toBeChecked()
  await expect(page.getByLabel(/Заметка/)).toHaveValue('Спросил, какой толщины кружочки.')

  const session = await readStored<StoredSession>(page, 'sessions', sessionId)
  expect(session?.observations[1]).toMatchObject({ outcome: 'prompted', reasons: ['quantity'] })
})

test('исправление ответа на экране проверки заменяет прежнюю отметку', async ({ page }) => {
  const { sessionId } = await startDemoTrial(page)
  await choose(page, 'Самостоятельно')
  await next(page).click()
  await choose(page, 'С помощью')
  await toggleReason(page, 'Не найден предмет')
  for (let i = 2; i <= 5; i++) await next(page).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Проверка перед завершением' })).toBeVisible()

  await page.getByRole('button', { name: /Действие 2\./ }).click()
  await expect(stepHeading(page, 2)).toBeVisible()
  await expect(outcome(page, 'С помощью')).toBeChecked()
  await choose(page, 'Самостоятельно')
  // Причины нужны только при затруднении — они исчезают вместе с ним.
  await expect(page.getByRole('checkbox', { name: 'Не найден предмет' })).toHaveCount(0)
  await expect(trialSaved(page)).toBeVisible()

  const session = await readStored<StoredSession>(page, 'sessions', sessionId)
  expect(session?.observations).toHaveLength(2)
  expect(session?.observations[1]).toMatchObject({ outcome: 'independent', reasons: [] })
})

test('завершение: подтверждение пропусков, отчёт, список испытаний и неизменность', async ({ page }) => {
  const { instructionId, sessionId } = await startDemoTrial(page)
  await choose(page, 'Самостоятельно')
  await next(page).click()
  await choose(page, 'Не получилось')
  await toggleReason(page, 'Неясен порядок')
  for (let i = 2; i <= 5; i++) await next(page).click()

  await page.getByRole('button', { name: 'Завершить испытание' }).click()
  const dialog = page.getByRole('dialog', { name: 'Завершить, не отметив все действия?' })
  await expect(dialog).toContainText('Без отметки: 3 действия')
  await dialog.getByRole('button', { name: 'Завершить испытание' }).click()

  await expect(page.getByRole('heading', { level: 1, name: 'Итоги испытания: Фруктовый десерт' })).toBeVisible()
  await expect(page.getByText(/Затруднения в 1 из 5 действий/)).toBeVisible()
  await expect(page.getByText('Что затруднило:')).toBeVisible()
  // Отчёт только для чтения: выбора результата здесь нет.
  await expect(page.getByRole('radio')).toHaveCount(0)
  const session = await readStored<StoredSession>(page, 'sessions', sessionId)
  expect(session?.status).toBe('finished')

  await page.getByRole('link', { name: 'К версии 2' }).click()
  await sectionTab(page, 'Испытания').click()
  // В примере есть и вымышленные завершённые испытания версии 2 — проверяем именно это испытание.
  const listed = page.locator(`a[href="#/trials/${sessionId}"]`)
  await expect(listed).toBeVisible()
  await expect(listed).toHaveAccessibleName(/испытание версии 2[\s,]*завершено/i)
  // Можно сразу начать следующее испытание той же версии.
  await expect(page.getByRole('button', { name: 'Начать испытание версии 2' })).toBeVisible()
  expect(page.url()).toContain(instructionId)
})

test('отказ IndexedDB: отметка остаётся, уход предупреждает, повтор сохраняет', async ({ page }) => {
  const { sessionId } = await startDemoTrial(page)
  await breakWrites(page, 'sessions')
  await choose(page, 'С подсказкой')
  await expect(page.getByRole('alert').filter({ hasText: 'Не удалось сохранить отметку' })).toBeVisible()
  await expect(outcome(page, 'С подсказкой')).toBeChecked()

  await page.getByRole('link', { name: 'Выйти из испытания' }).click()
  const leave = page.getByRole('dialog', { name: 'Правки не сохранены' })
  await expect(leave).toBeVisible()
  await leave.getByRole('button', { name: 'Остаться' }).click()
  await expect(stepHeading(page, 1)).toBeVisible()

  await repairWrites(page)
  await page.getByRole('button', { name: 'Повторить сохранение' }).click()
  await expect(trialSaved(page)).toBeVisible()
  const session = await readStored<StoredSession>(page, 'sessions', sessionId)
  expect(session?.observations[0]?.outcome).toBe('prompted')

  // Теперь всё сохранено — уход без вопросов.
  await page.getByRole('link', { name: 'Выйти из испытания' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Фруктовый десерт' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Продолжить испытание' })).toBeVisible()
})

test('две вкладки: свежие отметки подхватываются, несохранённые не затираются молча', async ({ page, context }) => {
  const { sessionId } = await startDemoTrial(page)
  const tabB = await openTab(context)
  await tabB.goto(page.url())
  await expect(stepHeading(tabB, 1)).toBeVisible()

  // А отмечает шаг — у Б нет своих несохранённых отметок, она просто показывает новое.
  await choose(page, 'Самостоятельно')
  await expect(trialSaved(page)).toBeVisible()
  await expect(outcome(tabB, 'Самостоятельно')).toBeChecked()

  // У Б запись ломается — её отметка остаётся несохранённой. А тем временем меняет испытание.
  await breakWrites(tabB, 'sessions')
  await choose(tabB, 'С помощью')
  await expect(tabB.getByRole('alert').filter({ hasText: 'Не удалось сохранить отметку' })).toBeVisible()
  await next(page).click()
  await choose(page, 'С подсказкой')
  await expect(trialSaved(page)).toBeVisible()

  await expect(tabB.getByText('Отметки изменили в другой вкладке')).toBeVisible()
  await expect(outcome(tabB, 'С помощью')).toBeChecked()
  await repairWrites(tabB)
  const keep = tabB.getByRole('button', { name: 'Оставить отметки этой вкладки' })
  await keep.click()
  // Если Б ещё не узнала о самой свежей записи А, её отметки не перезаписываются молча:
  // предупреждение остаётся на месте, объясняет причину и просит выбрать ещё раз.
  const again = tabB.getByText(/данные в другой вкладке снова изменились/)
  await expect(trialSaved(tabB).or(again)).toBeVisible()
  if (await again.isVisible()) await keep.click()
  await expect(tabB.getByText('Отметки изменили в другой вкладке')).toBeHidden()
  await expect(trialSaved(tabB)).toBeVisible()

  const session = await readStored<StoredSession>(page, 'sessions', sessionId)
  expect(session?.observations).toHaveLength(1)
  expect(session?.observations[0]?.outcome).toBe('assisted')
  // Вкладка А без своих правок подхватывает выбор Б — вместе с шагом, на котором стоит Б.
  await expect(page.getByText('Отметки обновлены: их изменили в другой вкладке.')).toBeVisible()
  await expect(stepHeading(page, 1)).toBeVisible()
  await expect(outcome(page, 'С помощью')).toBeChecked()
  await tabB.close()
})

test('завершение в другой вкладке переводит вторую к итогам', async ({ page, context }) => {
  await startDemoTrial(page)
  await choose(page, 'Самостоятельно')
  const tabB = await openTab(context)
  await tabB.goto(page.url())
  await expect(outcome(tabB, 'Самостоятельно')).toBeChecked()
  for (let i = 0; i < 5; i++) await next(page).click()
  await page.getByRole('button', { name: 'Завершить испытание' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Завершить испытание' }).click()
  await expect(page.getByRole('heading', { level: 1, name: /Итоги испытания/ })).toBeVisible()
  await expect(tabB.getByRole('heading', { level: 1, name: /Итоги испытания/ })).toBeVisible()
  await tabB.close()
})

for (const width of [320, 375, 768, 1440]) {
  test(`экран испытания на ширине ${width} px`, async ({ page }) => {
    test.skip(test.info().project.name !== 'desktop', 'ширина задаётся внутри теста')
    await page.setViewportSize({ width, height: 800 })
    await startDemoTrial(page)
    await choose(page, 'С подсказкой')
    await page.getByRole('button', { name: 'Добавить заметку' }).click()
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0)
    // Крупные цели: варианты результата и кнопки навигации.
    for (const name of ['Самостоятельно', 'С подсказкой', 'С помощью', 'Не получилось', 'Не проверялось']) {
      const box = await page.locator('label', { has: outcome(page, name) }).boundingBox()
      expect(box?.height ?? 0, name).toBeGreaterThanOrEqual(44)
      expect((box?.x ?? 0) + (box?.width ?? 0), name).toBeLessThanOrEqual(width)
    }
    for (const button of [page.getByRole('button', { name: 'Назад' }), next(page)]) {
      const box = await button.boundingBox()
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
      expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(800)
    }
    const dir = process.env.SCREENSHOTS_DIR
    if (dir) await page.screenshot({ path: `${dir}/trial-${width}.png` })

    // Экран проверки: кнопки нижней панели целиком в пределах экрана.
    for (let i = 1; i <= 5; i++) await next(page).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Проверка перед завершением' })).toBeVisible()
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0)
    for (const button of [page.getByRole('button', { name: 'К действиям' }), page.getByRole('button', { name: 'Завершить испытание' })]) {
      const box = await button.boundingBox()
      expect(box?.x ?? -1).toBeGreaterThanOrEqual(0)
      expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width)
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
    }
  })
}
