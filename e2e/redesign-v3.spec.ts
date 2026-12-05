import { expect, test, type Page } from '@playwright/test'
import { horizontalOverflow, loadDemo } from './helpers'

/**
 * Проверки редизайна v3 на четырёх размерах экрана: горизонтальная прокрутка, перекрытие
 * содержимого закреплёнными панелями, зоны нажатия на узких экранах, видимый фокус,
 * работа с клавиатуры и prefers-reduced-motion. Размеры задаются внутри теста — только проект desktop.
 */
const viewports = [
  { width: 320, height: 700 },
  { width: 375, height: 812 },
  { width: 768, height: 1024 },
  { width: 1440, height: 900 },
] as const

test.beforeEach(() => {
  test.skip(test.info().project.name !== 'desktop', 'размеры задаются внутри теста')
})

/** Конец страницы не прячется под закреплённой нижней панелью (если она есть). */
async function lastContentClearOfBottomBar(page: Page) {
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  return page.evaluate(() => {
    const bar = [...document.querySelectorAll<HTMLElement>('body *')].find((el) => {
      const style = getComputedStyle(el)
      return style.position === 'fixed' && el.getBoundingClientRect().bottom >= window.innerHeight - 1 && el.offsetHeight > 40
    })
    if (!bar) return { overlap: 0 }
    const barTop = bar.getBoundingClientRect().top
    const items = [...document.querySelectorAll<HTMLElement>('main button, main a, main textarea, main input, main p, main li, footer p')].filter(
      (el) => !bar.contains(el) && el.offsetParent !== null && el.getBoundingClientRect().height > 0,
    )
    const lowest = Math.max(...items.map((el) => el.getBoundingClientRect().bottom))
    return { overlap: Math.round(lowest - barTop) }
  })
}

/** Кнопки и ссылки внутри страницы, которые меньше 44 px по высоте (на узких экранах). */
function smallTargets(page: Page) {
  return page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('main button, main a[href], header a[href], header button, nav button, nav a')]
      .filter((el) => el.offsetParent !== null && !el.closest('.sr-only'))
      .map((el) => {
        // Ссылка-название в строке списка растянута псевдоэлементом на всю строку: зона нажатия — строка.
        const stretched = getComputedStyle(el, '::after').position === 'absolute'
        const target = stretched ? (el.closest('li') ?? el) : el
        return { text: (el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 40), h: Math.round(target.getBoundingClientRect().height) }
      })
      .filter((item) => item.h < 44),
  )
}

/** С DESIGN_SHOTS_DIR сохраняет кадр для промежуточных ширин (320 и 768); 375 и 1440 снимает design-shots. */
async function shot(page: Page, width: number, name: string) {
  const dir = process.env.DESIGN_SHOTS_DIR
  if (!dir || (width !== 320 && width !== 768)) return
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.screenshot({ path: `${dir}/w${width}-${name}.png` })
}

async function expectScreenFits(page: Page, label: string, width: number, name: string) {
  await shot(page, width, name)
  expect(await horizontalOverflow(page), `${label}: горизонтальная прокрутка`).toBeLessThanOrEqual(0)
  expect((await lastContentClearOfBottomBar(page)).overlap, `${label}: содержимое под нижней панелью`).toBeLessThanOrEqual(0)
  if (width < 768) expect(await smallTargets(page), `${label}: зоны нажатия`).toEqual([])
}

for (const viewport of viewports) {
  test(`основные экраны на ${viewport.width}×${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport)
    const w = viewport.width

    await page.goto('/')
    await expect(page.getByRole('heading', { level: 1, name: /Проверяйте инструкции на деле/ })).toBeVisible()
    await expectScreenFits(page, 'пустая библиотека', w, '01-home-empty')

    await loadDemo(page)
    await expectScreenFits(page, 'страница версии', w, '04-version')

    await page.getByRole('link', { name: 'Внести правки' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Черновик версии 3' })).toBeVisible()
    await expectScreenFits(page, 'редактор', w, '05-editor-draft')

    await page.goto('/')
    await expect(page.getByRole('link', { name: 'Фруктовый десерт' })).toBeVisible()
    await expectScreenFits(page, 'библиотека', w, '02-library')

    await page.getByRole('link', { name: 'Фруктовый десерт' }).click()
    await page.getByRole('button', { name: /Начать испытание/ }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Действие 1 из 5' })).toBeVisible()
    await page.locator('label', { has: page.getByRole('radio', { name: 'С подсказкой', exact: true }) }).click()
    await page.getByRole('button', { name: 'Добавить заметку' }).click()
    await expectScreenFits(page, 'шаг испытания', w, '08-trial-difficulty')

    for (let i = 1; i <= 5; i++) await page.getByRole('button', { name: /^(Дальше|К проверке)$/ }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Проверка перед завершением' })).toBeVisible()
    await expectScreenFits(page, 'проверка перед завершением', w, '09-trial-review')

    await page.getByRole('button', { name: 'Завершить испытание' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Завершить испытание' }).click()
    await expect(page.getByRole('heading', { level: 1, name: /Итоги испытания/ })).toBeVisible()
    // Итоги — уже не режим испытания: общая навигация вернулась.
    await expect(page.getByRole('navigation', { name: 'Основная навигация' })).toBeVisible()
    await expectScreenFits(page, 'итоги', w, '10-trial-results')
  })
}

test('видимый фокус и выбор результата с клавиатуры', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await loadDemo(page)
  await page.getByRole('button', { name: /Начать испытание/ }).focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { level: 1, name: 'Действие 1 из 5' })).toBeVisible()

  // Tab доходит до первого варианта; стрелка выбирает следующий; фокус виден на подписи варианта.
  const first = page.getByRole('radio', { name: 'Самостоятельно', exact: true })
  for (let i = 0; i < 10 && !(await first.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press('Tab')
  await expect(first).toBeFocused()
  await page.keyboard.press('Space')
  await expect(first).toBeChecked()
  await page.keyboard.press('ArrowDown')
  const second = page.getByRole('radio', { name: 'С подсказкой', exact: true })
  await expect(second).toBeChecked()
  const outline = await page.locator('label', { has: second }).evaluate((el) => getComputedStyle(el).outlineStyle + ' ' + getComputedStyle(el).outlineWidth)
  expect(outline).toMatch(/solid [23]px/)

  // Без автоперехода: шаг тот же, пока не нажата «Дальше».
  await expect(page.getByRole('heading', { level: 1, name: 'Действие 1 из 5' })).toBeVisible()
  const nextButton = page.getByRole('button', { name: 'Дальше' })
  await nextButton.focus()
  const ring = await nextButton.evaluate((el) => getComputedStyle(el).outlineStyle)
  expect(ring).toBe('solid')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { level: 1, name: 'Действие 2 из 5' })).toBeVisible()
})

test('prefers-reduced-motion отключает анимации и переходы', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await loadDemo(page)
  const durations = await page.getByRole('button', { name: /Начать испытание/ }).evaluate((el) => {
    const style = getComputedStyle(el)
    return [style.transitionDuration, style.animationDuration]
  })
  for (const value of durations) expect(parseFloat(value)).toBeLessThan(0.001)
})
