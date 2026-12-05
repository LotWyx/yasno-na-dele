import { expect, test, type Page } from '@playwright/test'
import { checkConsole, createPublished, horizontalOverflow, loadDemo, publishButton, readStored, runTrial, stepFields, expectTaskSaved } from './helpers'

/** Вкладка раздела инструкции (этап 4: разделы — вкладками в контексте инструкции). */
const sectionTab = (page: Page, name: string) =>
  page.getByRole('navigation', { name: 'Разделы инструкции' }).getByRole('link', { name: new RegExp(`^${name}`) })

checkConsole()

/** Каталог для снимков: без переменной окружения снимки не сохраняются. */
const shotsDir = process.env.SCREENSHOTS_DIR
async function shot(page: Page, name: string) {
  if (shotsDir) await page.screenshot({ path: `${shotsDir}/stage3-${test.info().project.name}-${name}.png`, fullPage: true })
}

const STEPS = [
  'Поставьте кружку на стол.',
  'Положите чайный пакетик в кружку.',
  'Налейте немного горячей воды.',
  'Подождите и выньте пакетик.',
]

type StoredIssue = { status: string; task: string; sourceObservationIds: string[]; versionNumber: number; stepId: string }
type StoredSession = { observations: Array<{ id: string; stepId: string; outcome: string }>; instructionVersionId: string }

const card = (page: Page, text: string) => page.locator('article', { has: page.getByRole('heading', { name: text }) })

test('сквозной путь: v1 → испытание → затруднение → задача → правка → v2 → повторное испытание', async ({ page }) => {
  const id = await createPublished(page, 'Чай в пакетике', STEPS)

  // Два испытания версии 1: на шаге 3 оба раза понадобилась подсказка или помощь.
  const first = await runTrial(page, 1, ['Самостоятельно', 'Самостоятельно', 'С подсказкой', 'Самостоятельно'], {
    2: { reasons: ['Неясное количество'], note: 'Спросил, сколько воды' },
  })
  await page.goto(`/#/instructions/${id}`)
  await runTrial(page, 1, ['Самостоятельно', 'Не проверялось', 'С помощью', undefined])
  await page.goto(`/#/instructions/${id}`)

  // Страница инструкции ведёт к замечаниям.
  await sectionTab(page, 'Замечания').click()
  await expect(page.getByRole('heading', { level: 1, name: 'Замечания по действиям' })).toBeVisible()
  const problem = card(page, STEPS[2]!)
  await expect(page.locator('article')).toHaveCount(1)
  await expect(problem.getByText('Затруднение в 2 из 2 испытаний, где действие отмечено')).toBeVisible()
  await expect(problem.getByText('Неясное количество: 1')).toBeVisible()
  await expect(problem.getByText('«Спросил, сколько воды»')).toBeVisible()
  await expect(problem.getByRole('link', { name: /^Испытание от/ })).toHaveCount(2)
  await shot(page, '01-issues')

  // Задача редактору с исходными наблюдениями.
  await problem.getByRole('button', { name: 'Создать задачу' }).click()
  await problem.getByLabel(/Что исправить/).fill('Указать, сколько воды наливать')
  await problem.getByRole('button', { name: 'Сохранить задачу' }).click()
  await expectTaskSaved(problem, 'Указать, сколько воды наливать')
  await expect(problem.getByRole('radio', { name: 'Новая' })).toBeChecked()
  await problem.locator('label', { hasText: 'В работе' }).click()
  await expect(problem.getByRole('radio', { name: 'В работе' })).toBeChecked()

  const firstSession = await readStored<StoredSession>(page, 'sessions', first)
  const stepId = firstSession!.observations.find((o) => o.outcome === 'prompted')!.stepId

  // «Внести правку» — в черновик, к нужному шагу; опубликованная версия не меняется.
  await problem.getByRole('link', { name: /Внести правку/ }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Черновик версии 2' })).toBeVisible()
  await expect(page.getByText('Правка по замечанию: действие 3')).toBeVisible()
  await expect(stepFields(page).nth(2)).toBeFocused()
  await stepFields(page).nth(2).fill('Налейте горячую воду до половины кружки.')
  await expect(page.getByText(/Сохранено в/).filter({ visible: true })).toBeVisible()

  // Правка текста не закрывает задачу сама.
  await page.goto(`/#/instructions/${id}/issues`)
  await expect(problem.getByRole('radio', { name: 'В работе' })).toBeChecked()
  await expect(problem.getByText(/В черновике формулировка уже изменена/)).toBeVisible()

  await page.goto(`/#/instructions/${id}/edit`)
  await publishButton(page).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Опубликовать версию 2' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Чай в пакетике' })).toBeVisible()

  // Повторное испытание новой версии.
  await runTrial(page, 2, ['Самостоятельно', 'Самостоятельно', 'Самостоятельно', 'Самостоятельно'])
  await page.goto(`/#/instructions/${id}/issues`)
  await expect(problem.getByText(/В версии 2 формулировка другая/)).toBeVisible()
  await expect(page.getByRole('heading', { level: 2, name: /Версия 2/ })).toBeVisible()
  await problem.locator('label', { hasText: 'Исправлено' }).click()
  await expect(problem.getByRole('radio', { name: 'Исправлено' })).toBeChecked()

  const issues = await page.evaluate(
    () =>
      new Promise<StoredIssue[]>((resolve) => {
        const open = indexedDB.open('yasno-na-dele')
        open.onsuccess = () => {
          const req = open.result.transaction('issues').objectStore('issues').getAll()
          req.onsuccess = () => resolve(req.result as StoredIssue[])
        }
      }),
  )
  expect(issues).toHaveLength(1)
  expect(issues[0]).toMatchObject({ status: 'fixed', versionNumber: 1, stepId, task: 'Указать, сколько воды наливать' })
  expect(issues[0]!.sourceObservationIds).toHaveLength(2)
  // Исходное наблюдение не изменилось.
  expect(await readStored<StoredSession>(page, 'sessions', first)).toEqual(firstSession)
  await shot(page, '02-issues-after-retest')
})

test('замечания читаются без горизонтальной прокрутки на 320–1440', async ({ page }) => {
  test.skip(test.info().project.name !== 'desktop', 'ширины задаются внутри теста')
  const id = await createPublished(page, 'Очень длинное название инструкции для проверки переноса строк', [
    'Короткий шаг.',
    'Очень длинный шаг с подробным описанием действия, которое нужно выполнить аккуратно и без спешки, придерживая предмет обеими руками.',
  ])
  await runTrial(page, 1, ['С помощью', 'Не получилось'], {
    1: { reasons: ['Неясно, когда действие закончено', 'Не найден предмет'], note: 'Длинная заметка '.repeat(14).trim() },
  })
  for (const [width, height] of [
    [320, 700],
    [375, 812],
    [768, 1024],
    [1440, 900],
  ] as const) {
    await page.setViewportSize({ width, height })
    await page.goto(`/#/instructions/${id}/issues`)
    await expect(page.locator('article')).toHaveCount(2)
    expect(await horizontalOverflow(page), `ширина ${width}`).toBeLessThanOrEqual(0)
    await shot(page, `03-issues-${width}`)
  }
})

test('пример показывает весь цикл: замечания, задачи, v2, повторное испытание и сравнение', async ({ page }) => {
  const id = await loadDemo(page)
  // Испытания примера помечены как вымышленные и отделены по названию от собственных.
  await sectionTab(page, 'Испытания').click()
  await expect(page.getByRole('link', { name: /^Пример: испытание версии 1/ })).toHaveCount(3)
  await expect(page.getByRole('link', { name: /^Пример: испытание версии 2/ })).toHaveCount(3)
  await sectionTab(page, 'Текст и версии').click()
  await shot(page, '04-demo-instruction')

  await sectionTab(page, 'Замечания').click()
  await expect(page.getByText('Вымышленный пример').first()).toBeVisible()
  const cut = card(page, 'Разделите банан на небольшие кусочки.')
  await expect(cut.getByText('Затруднение в 3 из 3 испытаний, где действие отмечено')).toBeVisible()
  await expect(cut.getByRole('radio', { name: 'Исправлено' })).toBeChecked()
  await expect(cut.getByText(/В версии 2 формулировка другая/)).toBeVisible()
  await expect(card(page, 'Добавьте немного йогурта и перемешайте.').getByRole('radio', { name: 'Проверить повторно' })).toBeChecked()
  await shot(page, '05-demo-issues')
  // Ссылка из карточки ведёт к исходному испытанию; его отметки только для чтения.
  await cut.getByRole('link', { name: /^Испытание от/ }).first().click()
  await expect(page.getByRole('heading', { level: 1, name: /Итоги испытания/ })).toBeVisible()
  await expect(page.getByRole('radio')).toHaveCount(0)
  await page.goto(`/#/instructions/${id}/issues`)

  await sectionTab(page, 'Сравнение').click()
  await expect(page.getByRole('heading', { level: 1, name: 'Сравнение версий' })).toBeVisible()
  await expect(page.getByText('Результаты могут зависеть от участников, условий и повторного знакомства с задачей.')).toBeVisible()
  const rows = page.locator('[data-compare-step]')
  await expect(rows).toHaveCount(5)
  const third = rows.nth(2)
  await expect(third.getByText('Формулировка изменена')).toBeVisible()
  await expect(third.getByText('Затруднение в 3 из 3')).toBeVisible()
  await expect(third.getByText('Затруднение в 0 из 3')).toBeVisible()
  await expect(third.getByText(/затруднений с этим действием меньше/)).toBeVisible()
  await expect(rows.nth(0).getByText('Без изменений')).toBeVisible()
  // Ни одна формулировка не утверждает доказанного улучшения.
  await expect(page.getByText(/доказ(ано|анно)|эффективн(ее|ость доказана)|стала лучше/i)).toHaveCount(0)
  await shot(page, '06-demo-compare')

  // Удаление примера не трогает собственные данные.
  const own = await createPublished(page, 'Своя инструкция', ['Первый шаг.', 'Второй шаг.'])
  await runTrial(page, 1, ['С помощью', 'Самостоятельно'])
  await page.goto('/')
  await page.getByRole('button', { name: 'Удалить пример' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Удалить пример' }).click()
  await expect(page.getByText('Пример удалён. Ваши инструкции не затронуты.')).toBeVisible()
  await page.goto(`/#/instructions/${own}/issues`)
  await expect(page.locator('article')).toHaveCount(1)
  await page.goto(`/#/instructions/${id}`)
  await expect(page.getByRole('heading', { level: 1, name: 'Инструкция не найдена' })).toBeVisible()
})

test('сравнение и экраны переноса без горизонтальной прокрутки на 320–1440', async ({ page }) => {
  test.skip(test.info().project.name !== 'desktop', 'ширины задаются внутри теста')
  const id = await loadDemo(page)
  for (const [width, height] of [
    [320, 700],
    [375, 812],
    [768, 1024],
    [1440, 900],
  ] as const) {
    await page.setViewportSize({ width, height })
    for (const [path, name] of [
      [`/#/instructions/${id}/compare`, 'compare'],
      [`/#/instructions/${id}/issues`, 'issues-demo'],
      [`/#/instructions/${id}/export`, 'export'],
      [`/#/import`, 'import'],
      [`/#/instructions/${id}`, 'instruction'],
    ] as const) {
      await page.goto(path)
      await expect(page.locator('#page-title')).toBeVisible()
      expect(await horizontalOverflow(page), `${name} ${width}`).toBeLessThanOrEqual(0)
      if (width === 320 || width === 1440) await shot(page, `07-${name}-${width}`)
    }
  }
})
