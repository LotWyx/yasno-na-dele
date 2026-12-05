import { expect, test } from '@playwright/test'

/** Скриншоты видимой области (без растягивания sticky-элементов). Только при SCREENSHOTS_DIR. */
const dir = process.env.SCREENSHOTS_DIR
test.skip(!dir, 'скриншоты не запрошены')

test('экраны в видимой области', async ({ page }) => {
  const name = test.info().project.name
  await page.goto('/')
  await page.getByRole('button', { name: 'Посмотреть пример' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Фруктовый десерт' })).toBeVisible()
  await page.screenshot({ path: `${dir}/vp-${name}-instruction.png` })
  await page.getByRole('link', { name: 'Внести правки' }).click()
  const step = page.getByRole('textbox', { name: 'Действие 2 из 5' })
  await step.fill('Очистите банан от кожуры полностью.')
  await step.scrollIntoViewIfNeeded()
  await page.screenshot({ path: `${dir}/vp-${name}-editor.png` })
  await page.goto('/#/')
  await expect(page.getByText('Есть неопубликованные правки')).toBeVisible()
  await page.screenshot({ path: `${dir}/vp-${name}-library.png` })
})
