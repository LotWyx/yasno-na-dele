import { expect, test, type Page } from '@playwright/test'
import { horizontalOverflow, loadDemo } from './helpers'

/**
 * V5.1: основные экраны на пяти размерах — без горизонтальной прокрутки, обрезанных кнопок и с крупными
 * зонами нажатия у выбора результата. Снимки — только при V51_SHOTS_DIR. Данные — вымышленный пример.
 */
const dir = process.env.V51_SHOTS_DIR
const sizes = [
  { width: 320, height: 700 },
  { width: 375, height: 812 },
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1440, height: 900 },
] as const

async function shot(page: Page, name: string) {
  const { width, height } = page.viewportSize()!
  if (dir) await page.screenshot({ path: `${dir}/${width}x${height}-${name}.png` })
}

async function expectFits(page: Page, name: string) {
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
  expect(await horizontalOverflow(page), `${name}: горизонтальная прокрутка`).toBeLessThanOrEqual(0)
  await shot(page, name)
}

for (const size of sizes) {
  test(`экраны ${size.width}×${size.height}`, async ({ page }) => {
    test.skip(test.info().project.name !== 'desktop', 'размеры задаются внутри теста')
    await page.setViewportSize(size)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const id = await loadDemo(page)
    // Ждём, пока уйдёт уведомление о загрузке примера, — чтобы оно не попало в снимки.
    await expect(page.getByText('Пример загружен.')).toHaveCount(0, { timeout: 10_000 })

    await page.goto('/#/')
    await expectFits(page, '01-library')
    await page.goto(`/#/instructions/${id}/v/2`)
    await expectFits(page, '02-version-2')
    await page.goto(`/#/instructions/${id}/issues`)
    await expectFits(page, '03-issues')
    await page.goto(`/#/instructions/${id}/compare`)
    await expectFits(page, '04-compare')
    await page.goto('/#/data')
    await expectFits(page, '05-data')
    await page.goto('/#/about')
    await expectFits(page, '06-about')

    await page.goto(`/#/instructions/${id}/v/2`)
    await page.getByRole('link', { name: 'Внести правки' }).click()
    await expect(page.getByRole('textbox', { name: 'Действие 3 из 5' })).toBeVisible()
    await expectFits(page, '07-editor')

    // Испытание версии 2: действие 3 с изображением.
    await page.goto(`/#/instructions/${id}/v/2`)
    await page.getByRole('button', { name: 'Начать испытание версии 2' }).click()
    const pick = (name: string) => page.locator('label', { has: page.getByRole('radio', { name, exact: true }) }).click()
    for (let n = 1; n <= 2; n += 1) {
      await expect(page.getByRole('heading', { level: 1, name: `Действие ${n} из 5` })).toBeVisible()
      await pick('Самостоятельно')
      await page.getByRole('button', { name: 'Дальше' }).click()
    }
    await expect(page.getByRole('heading', { level: 1, name: 'Действие 3 из 5' })).toBeVisible()
    await expect(page.locator('[data-step-image="ok"]').first()).toBeVisible()
    await expectFits(page, '08-trial-image')
    const group = page.getByRole('group', { name: 'Как прошло действие?' })
    for (const option of await group.locator('label').all()) {
      const box = await option.boundingBox()
      expect(box!.height, 'вариант результата не меньше 44 px').toBeGreaterThanOrEqual(44)
    }
    const jump = page.getByRole('button', { name: 'Выбрать, как прошло действие' })
    if (size.width < 1024) {
      await expect(jump).toBeInViewport()
      // Кнопку не закрывает нижняя панель: в её центре — она сама.
      const covered = await jump.evaluate((el) => {
        const r = el.getBoundingClientRect()
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
        return !el.contains(hit)
      })
      expect(covered, 'кнопку перехода к выбору закрывает другой элемент').toBe(false)
      await jump.click()
      await expect(group).toBeFocused()
      await expect(group).toBeInViewport()
      await shot(page, '09-trial-image-choice')
    } else {
      await expect(jump).toBeHidden()
    }
  })
}
