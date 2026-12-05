import { readFile } from 'node:fs/promises'
import { expect, test, type Browser, type Page } from '@playwright/test'
import { checkConsole, createPublished, publishButton, runTrial, stepFields, track, expectTaskSaved } from './helpers'

/**
 * Этап 4, сценарий B из ТЗ: реальная работа на двух устройствах (два профиля браузера) через новый
 * интерфейс — вкладки разделов, «Что дальше», экспорт/импорт. На устройстве редактора перед этим
 * пройдено и пропущено знакомство: оно не должно мешать обычной работе и смешивать данные.
 */
checkConsole()

const STEPS = ['Возьмите чистую кружку.', 'Положите в кружку немного заварки.', 'Налейте горячую воду.']

async function device(browser: Browser, baseURL: string | undefined) {
  const context = await browser.newContext({ baseURL })
  return { context, page: track(await context.newPage()) }
}

const tab = (page: Page, name: string) =>
  page.getByRole('navigation', { name: 'Разделы инструкции' }).getByRole('link', { name: new RegExp(`^${name}`) })

async function exportFile(page: Page, id: string, kind: 'Инструкция для наставника' | 'Результаты для редактора') {
  await page.goto(`/#/instructions/${id}`)
  await tab(page, 'Сохранить в файл').click()
  await page.getByRole('radio', { name: new RegExp(kind) }).check()
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Сохранить файл' }).click()])
  return (await download.path())!
}

async function importFile(page: Page, path: string) {
  await page.goto('/')
  await page.getByRole('navigation', { name: 'Основная навигация' }).getByRole('link', { name: 'Загрузить файл' }).or(
    page.getByRole('main').getByRole('link', { name: 'Загрузить файл' }),
  ).first().click()
  await expect(page.getByRole('heading', { level: 1, name: 'Загрузить файл' })).toBeVisible()
  await page.getByLabel('Файл JSON').setInputFiles(path)
  await page.getByRole('button', { name: 'Загрузить', exact: true }).click()
}

test('сценарий B: два устройства, v1 → испытание → замечания → задача → v2 → повторное испытание → сравнение', async ({
  browser,
  baseURL,
}) => {
  test.skip(test.info().project.name !== 'desktop', 'два устройства моделируются в одном проекте')
  test.setTimeout(120_000)
  const editor = await device(browser, baseURL)
  const mentor = await device(browser, baseURL)

  // Редактор сначала заглянул в знакомство и пропустил его.
  await editor.page.goto('/')
  await editor.page.getByRole('button', { name: 'Пройти знакомство' }).click()
  await editor.page.locator('dialog[data-spotlight]').getByRole('button', { name: 'Пропустить' }).click()

  // 1–3. Создать, опубликовать v1, сохранить файл для наставника.
  const id = await createPublished(editor.page, 'Чай в кружке', STEPS)
  await expect(editor.page.getByRole('region', { name: 'Проверьте версию 1 на деле' })).toBeVisible()
  const v1File = await exportFile(editor.page, id, 'Инструкция для наставника')
  const v1Json = JSON.parse(await readFile(v1File, 'utf8')) as { instruction: { title: string; origin?: string } }
  // В файле — только эта инструкция, пример знакомства в него не попадает.
  expect(v1Json.instruction.title).toBe('Чай в кружке')
  expect(v1Json.instruction.origin).not.toBe('demo')

  // 4–6. Наставник: загрузить, провести испытание, вернуть результаты.
  await importFile(mentor.page, v1File)
  await expect(mentor.page.getByRole('heading', { level: 1, name: 'Чай в кружке' })).toBeVisible()
  await runTrial(mentor.page, 1, ['Самостоятельно', 'С подсказкой', 'Самостоятельно'], {
    1: { reasons: ['Неясное количество'], note: 'Спросил, сколько заварки' },
  })
  await mentor.page.goto(`/#/instructions/${id}`)
  await runTrial(mentor.page, 1, ['Самостоятельно', 'С помощью', 'Самостоятельно'])
  const results1 = await exportFile(mentor.page, id, 'Результаты для редактора')

  // 7–9. Редактор: загрузить результаты, посмотреть замечания, создать задачу.
  await importFile(editor.page, results1)
  await expect(editor.page.getByRole('heading', { level: 1, name: 'Чай в кружке' })).toBeVisible()
  await expect(editor.page.getByRole('region', { name: 'Разберите замечания' })).toBeVisible()
  await tab(editor.page, 'Замечания').click()
  const card = editor.page.locator('article', { hasText: STEPS[1]! })
  await expect(card.getByText('Затруднение в 2 из 2 испытаний, где действие отмечено')).toBeVisible()
  await expect(card.getByText('«Спросил, сколько заварки»')).toBeVisible()
  await card.getByRole('button', { name: 'Создать задачу' }).click()
  await card.getByLabel(/Что исправить/).fill('Указать количество заварки в ложках')
  await card.getByRole('button', { name: 'Сохранить задачу' }).click()
  await expectTaskSaved(card, 'Указать количество заварки в ложках')

  // 10–11. Исправить текст и опубликовать v2.
  await card.getByRole('link', { name: /Внести правку/ }).click()
  await expect(stepFields(editor.page).nth(1)).toBeFocused()
  await stepFields(editor.page).nth(1).fill('Положите в кружку 1 чайную ложку заварки.')
  await expect(editor.page.getByText(/Сохранено в/).filter({ visible: true })).toBeVisible()
  await publishButton(editor.page).click()
  await editor.page.getByRole('dialog').getByRole('button', { name: 'Опубликовать версию 2' }).click()
  await expect(editor.page.getByRole('heading', { level: 2, name: 'Версия 2' })).toBeVisible()
  const v2File = await exportFile(editor.page, id, 'Инструкция для наставника')

  // 12. Повторное испытание у наставника.
  await importFile(mentor.page, v2File)
  await expect(mentor.page.getByRole('heading', { level: 1, name: 'Чай в кружке' })).toBeVisible()
  await runTrial(mentor.page, 2, ['Самостоятельно', 'Самостоятельно', 'Самостоятельно'])
  await mentor.page.goto(`/#/instructions/${id}`)
  await runTrial(mentor.page, 2, ['Самостоятельно', 'Самостоятельно', 'С подсказкой'])
  const results2 = await exportFile(mentor.page, id, 'Результаты для редактора')

  // 13. Сравнение у редактора: абсолютные числа и оговорка.
  await importFile(editor.page, results2)
  await expect(editor.page.getByRole('heading', { level: 1, name: 'Чай в кружке' })).toBeVisible()
  await tab(editor.page, 'Сравнение').click()
  await expect(editor.page.getByRole('heading', { level: 1, name: 'Сравнение версий' })).toBeVisible()
  const row = editor.page.locator('[data-compare-step][data-step-number="2"]')
  await expect(row.getByText('Затруднение в 2 из 2')).toBeVisible()
  await expect(row.getByText('Затруднение в 0 из 2')).toBeVisible()
  await expect(editor.page.getByText('Это наблюдения, а не доказательство')).toBeVisible()

  // Знакомство не вернулось само, пример остался отдельно.
  await expect(editor.page.locator('dialog[data-spotlight]')).toHaveCount(0)
  await expect(editor.page.getByRole('region', { name: 'Знакомство на паузе' })).toHaveCount(0)
  await editor.page.goto('/')
  await expect(editor.page.getByRole('heading', { level: 2, name: /^Мои инструкции/ })).toBeVisible()
  await expect(editor.page.getByRole('heading', { level: 2, name: 'Пример' })).toBeVisible()

  await editor.context.close()
  await mentor.context.close()
})
