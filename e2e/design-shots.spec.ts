import { expect, test, type Page } from '@playwright/test'

/**
 * Снимки основных экранов для сравнения дизайна «до/после».
 * Запуск: DESIGN_SHOTS_DIR=/путь npx playwright test e2e/design-shots.spec.ts --project desktop
 */
const dir = process.env.DESIGN_SHOTS_DIR
test.skip(!dir, 'снимки дизайна не запрошены')

const sizes = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'mobile', width: 375, height: 812 },
] as const

async function snap(page: Page, size: string, name: string, fullPage = false) {
  await page.waitForTimeout(250)
  await page.screenshot({ path: `${dir}/${size}-${name}.png`, fullPage })
}

for (const size of sizes) {
  test(`экраны ${size.name}`, async ({ page }) => {
    test.skip(test.info().project.name !== 'desktop', 'размеры задаются внутри теста')
    await page.setViewportSize({ width: size.width, height: size.height })
    await page.emulateMedia({ reducedMotion: 'reduce' })

    await page.goto('/')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await snap(page, size.name, '01-home-empty', true)

    // Своя инструкция с черновиком и пример
    await page.getByRole('button', { name: 'Создать инструкцию' }).click()
    await page.getByLabel('Название').fill('Чай с лимоном')
    await page.getByLabel(/Для чего эта инструкция/).fill('Заварить чай в кружке без помощи')
    await page.getByRole('button', { name: 'Вставить списком' }).click()
    await page
      .getByLabel('Вставьте список шагов')
      .fill('Налейте воду в чайник.\nВключите чайник.\nПоложите пакетик в кружку.\nЗалейте кипяток.\nДобавьте дольку лимона.')
    await page.getByRole('button', { name: 'Добавить 5 шагов' }).click()
    await expect(page.getByText(/Сохранено в/).filter({ visible: true })).toBeVisible()
    await snap(page, size.name, '03-editor-new')
    await snap(page, size.name, '03-editor-new-full', true)

    await page.goto('/#/')
    await page.getByRole('button', { name: /пример/i }).first().click()
    await expect(page.getByRole('heading', { level: 1, name: 'Фруктовый десерт' })).toBeVisible()
    await page.waitForTimeout(5500) // уведомление исчезает
    await snap(page, size.name, '04-version', true)

    await page.getByRole('link', { name: 'Внести правки' }).click()
    await page.getByRole('textbox', { name: 'Шаг 2 из 5' }).fill('Очистите банан от кожуры полностью.')
    await expect(page.getByText(/Сохранено в/).filter({ visible: true })).toBeVisible()
    await snap(page, size.name, '05-editor-draft')

    await page.getByRole('button', { name: /^Опубликовать/ }).filter({ visible: true }).first().click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await snap(page, size.name, '06-dialog')
    await page.keyboard.press('Escape')

    await page.goto('/#/')
    await expect(page.getByRole('link', { name: 'Чай с лимоном' })).toBeVisible()
    await snap(page, size.name, '02-library', true)
  })
}

for (const size of sizes) {
  test(`испытание ${size.name}`, async ({ page }) => {
    test.skip(test.info().project.name !== 'desktop', 'размеры задаются внутри теста')
    await page.setViewportSize({ width: size.width, height: size.height })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('/')
    await page.getByRole('button', { name: /пример/i }).first().click()
    await expect(page.getByRole('heading', { level: 1, name: 'Фруктовый десерт' })).toBeVisible()
    await page.waitForTimeout(5500)
    await page.getByRole('button', { name: 'Начать испытание версии 2' }).click()
    const pick = (name: string) => page.locator('label', { has: page.getByRole('radio', { name, exact: true }) }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Шаг 1 из 5' })).toBeVisible()
    await snap(page, size.name, '07-trial-step')
    await pick('Самостоятельно')
    await page.getByRole('button', { name: 'Дальше' }).click()
    await pick('Самостоятельно')
    await page.getByRole('button', { name: 'Дальше' }).click()
    await pick('С подсказкой')
    await page.locator('label', { has: page.getByRole('checkbox', { name: 'Неясное количество' }) }).click()
    await page.getByRole('button', { name: 'Добавить заметку' }).click()
    await page.getByLabel(/Заметка/).fill('Спросил, какой толщины кружочки.')
    await expect(page.getByText(/Сохранено в/).filter({ visible: true })).toBeVisible()
    await snap(page, size.name, '08-trial-difficulty')
    await snap(page, size.name, '08-trial-difficulty-full', true)
    await page.getByRole('button', { name: 'Дальше' }).click()
    await pick('Самостоятельно')
    await page.getByRole('button', { name: 'Дальше' }).click()
    await page.getByRole('button', { name: 'К проверке' }).click()
    await snap(page, size.name, '09-trial-review')
    await page.getByRole('button', { name: 'Завершить испытание' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Завершить испытание' }).click()
    await expect(page.getByRole('heading', { level: 1, name: /Итоги испытания/ })).toBeVisible()
    await page.waitForTimeout(5500)
    await snap(page, size.name, '10-trial-results', true)
    await page.getByRole('link', { name: 'К версии 2' }).click()
    await expect(page.getByRole('link', { name: /испытание версии 2[\s,]*завершено/i }).first()).toBeVisible()
    await snap(page, size.name, '11-version-with-trials', true)
  })
}
