import { writeFile } from 'node:fs/promises'
import { expect, test, type Browser, type Page } from '@playwright/test'

/**
 * Снимки основных экранов на четырёх ширинах для сравнения «до/после» этапа 4.
 * Каждая ширина — отдельный чистый контекст браузера, данные вымышленные (пример + своя инструкция).
 * Запуск: UX_SHOTS_DIR=/путь npx playwright test e2e/ux-v4-shots.spec.ts --project desktop
 */
const dir = process.env.UX_SHOTS_DIR
test.skip(!dir, 'снимки не запрошены')

const sizes = [
  { width: 320, height: 700 },
  { width: 375, height: 812 },
  { width: 768, height: 1024 },
  { width: 1440, height: 900 },
] as const

async function snap(page: Page, width: number, name: string, fullPage = true) {
  await page.waitForTimeout(300)
  await page.screenshot({ path: `${dir}/${width}-${name}.png`, fullPage })
}

async function fresh(browser: Browser, width: number, height: number) {
  const context = await browser.newContext({ viewport: { width, height }, locale: 'ru-RU', reducedMotion: 'reduce', acceptDownloads: true })
  const page = await context.newPage()
  return { context, page }
}

const idFrom = (page: Page) => /#\/instructions\/([0-9a-f-]{36})/.exec(page.url())![1]!

async function loadDemo(page: Page) {
  await page.goto('/')
  await page.getByRole('button', { name: /пример/i }).first().click()
  await expect(page.getByRole('heading', { level: 1, name: 'Фруктовый десерт' })).toBeVisible()
  return idFrom(page)
}

for (const { width, height } of sizes) {
  test(`экраны ${width}`, async ({ browser, baseURL }) => {
    test.skip(test.info().project.name !== 'desktop', 'размеры задаются внутри теста')
    test.setTimeout(180_000)
    const { context, page } = await fresh(browser, width, height)
    await page.goto(baseURL!)

    await page.goto('/')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await snap(page, width, '01-library-empty')
    await page.goto('/#/about')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await snap(page, width, '02-about')

    const id = await loadDemo(page)
    await snap(page, width, '03-instruction')
    await page.goto(`/#/instructions/${id}/v/1`)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await snap(page, width, '04-version-1')

    await page.goto(`/#/instructions/${id}/issues`)
    await expect(page.locator('article').first()).toBeVisible()
    await snap(page, width, '05-issues')
    await page.getByRole('button', { name: 'Изменить текст задачи' }).first().click()
    await page.getByLabel(/Что исправить/).first().fill('Уточнить количество йогурта и как перемешивать — пример длинного текста задачи редактору.')
    await snap(page, width, '06-issue-edit', false)
    await page.getByRole('button', { name: 'Отмена' }).first().click()

    await page.goto(`/#/instructions/${id}/compare`)
    await expect(page.locator('[data-compare-step]').first()).toBeVisible()
    await page.locator('[data-compare-step]').nth(2).getByText('Все результаты').click()
    await snap(page, width, '07-compare')

    await page.goto(`/#/instructions/${id}/export`)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await page.locator('label', { hasText: 'Результаты для редактора' }).click()
    await snap(page, width, '08-export')
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Сохранить файл' }).click()])
    const file = (await download.path())!
    const json = JSON.parse(await (await import('node:fs/promises')).readFile(file, 'utf8'))

    // Конфликт импорта: изменённое название версии 1 в файле.
    json.versions[0].title = 'Другое название'
    const conflictPath = `${dir}/.conflict-${width}.json`
    await writeFile(conflictPath, JSON.stringify(json))
    await page.goto('/#/import')
    await page.locator('input[type=file]').setInputFiles(conflictPath)
    await expect(page.getByRole('alert').first()).toBeVisible()
    await snap(page, width, '10-import-conflict')

    // Предпросмотр импорта — в чистом профиле.
    const other = await fresh(browser, width, height)
    await other.page.goto('/#/import')
    await other.page.locator('input[type=file]').setInputFiles(file)
    await expect(other.page.getByRole('button', { name: 'Загрузить', exact: true })).toBeVisible()
    await snap(other.page, width, '09-import-preview')
    await other.page.goto('/#/import')
    await expect(other.page.getByRole('heading', { level: 1 })).toBeVisible()
    await snap(other.page, width, '09a-import-empty')
    await other.context.close()

    // Редактор черновика и окно публикации.
    await page.goto(`/#/instructions/${id}/edit`)
    await expect(page.getByRole('textbox', { name: /^Действие 1 из/ })).toBeVisible()
    await page.getByRole('textbox', { name: /^Действие 2 из/ }).fill('Очистите банан от кожуры полностью.')
    await expect(page.getByText(/Сохранено в/).filter({ visible: true })).toBeVisible()
    await snap(page, width, '11-editor', false)
    await snap(page, width, '11a-editor-full')
    await page.getByRole('button', { name: /^Опубликовать/ }).filter({ visible: true }).first().click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await snap(page, width, '12-publish-dialog', false)
    await page.keyboard.press('Escape')

    // Испытание версии 2: шаг, проверка, итоги.
    await page.goto(`/#/instructions/${id}`)
    await page.getByRole('button', { name: /^Начать испытание/ }).first().click()
    await expect(page.getByRole('radio', { name: /Самостоятельно/ }).first()).toBeVisible()
    await snap(page, width, '13-trial-step', false)
    await page.locator('label', { hasText: 'С подсказкой' }).first().click()
    await snap(page, width, '13a-trial-step-difficulty')
    for (let i = 0; i < 3; i++) {
      await page.getByRole('button', { name: /^(Дальше|К проверке)$/ }).click()
      await page.locator('label', { hasText: 'Самостоятельно' }).first().click()
    }
    // Последний шаг остаётся без отметки — на проверке видно, что пропущено.
    await page.getByRole('button', { name: /^(Дальше|К проверке)$/ }).click()
    await page.getByRole('button', { name: /^(Дальше|К проверке)$/ }).click()
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await snap(page, width, '14-trial-review')
    await page.getByRole('button', { name: /Завершить/ }).filter({ visible: true }).first().click()
    const confirm = page.getByRole('dialog')
    if (await confirm.isVisible().catch(() => false)) await confirm.getByRole('button', { name: /Завершить/ }).click()
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await page.waitForTimeout(500)
    await snap(page, width, '15-trial-results')

    // Библиотека с несколькими инструкциями: пример, своя, «Без названия».
    await page.goto('/')
    await page.getByRole('button', { name: /(Создать|Новая) инструкц/ }).filter({ visible: true }).first().click()
    await page.getByLabel('Название').fill('Чай с лимоном')
    await page.getByRole('textbox', { name: /^Действие 1 из/ }).fill('Налейте воду в чайник.')
    await expect(page.getByText(/Сохранено в/).filter({ visible: true })).toBeVisible()
    await snap(page, width, '16-editor-new', false)
    await page.goto('/')
    await page.getByRole('button', { name: /(Создать|Новая) инструкц/ }).filter({ visible: true }).first().click()
    await page.getByRole('textbox', { name: /^Действие 1 из/ }).fill('Шаг без названия инструкции.')
    await expect(page.getByText(/Сохранено в/).filter({ visible: true })).toBeVisible()
    await page.goto('/')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await snap(page, width, '17-library-filled')
    await context.close()

    // Знакомство (этап 4) и раздел «Испытания» — в чистом профиле.
    const tour = await fresh(browser, width, height)
    await tour.page.goto('/')
    await tour.page.getByRole('button', { name: 'Пройти знакомство' }).click()
    // Знакомство — spotlight-слой (подробные снимки — e2e/spotlight-tour.spec.ts).
    const card = tour.page.locator('dialog[data-spotlight] [data-tour-card][aria-busy="false"]')
    await expect(card.getByText('Этап 1 из 7')).toBeVisible()
    await snap(tour.page, width, '18-tour-1', false)
    await card.getByRole('button', { name: 'Далее' }).click()
    await expect(card.getByText('Этап 2 из 7')).toBeVisible()
    await snap(tour.page, width, '19-tour-2-trial', false)
    for (let n = 3; n <= 6; n++) {
      await card.getByRole('button', { name: 'Далее' }).click()
      await expect(card.getByText(`Этап ${n} из 7`)).toBeVisible()
    }
    await snap(tour.page, width, '20-tour-6-compare', false)
    await card.getByRole('button', { name: 'Пропустить' }).click()
    const demoId = idFrom(tour.page)
    await tour.page.goto(`/#/instructions/${demoId}/trials`)
    await expect(tour.page.getByRole('heading', { level: 1, name: 'Испытания' })).toBeVisible()
    await snap(tour.page, width, '21-trials')
    await tour.context.close()
  })
}
