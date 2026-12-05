import { expect, test, type Page } from '@playwright/test'
import { checkConsole, loadDemo } from './helpers'

/**
 * Этап 4: новая структура (разделы инструкции вкладками) на всех целевых ширинах,
 * доступность навигации и подсказок. Автотест — не замена ручной проверке с экранным диктором.
 */
checkConsole()

const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)

function smallTargets(page: Page) {
  return page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('main button, main a[href], header a[href], header button, nav a, [data-tour-card] button')]
      .filter((el) => el.offsetParent !== null && !el.closest('.sr-only'))
      .map((el) => {
        const stretched = getComputedStyle(el, '::after').position === 'absolute' && el.closest('li') !== null
        const target = stretched ? el.closest('li')! : el
        return { text: (el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 40), h: Math.round(target.getBoundingClientRect().height) }
      })
      .filter((item) => item.h < 44),
  )
}

const tabs = (page: Page) => page.getByRole('navigation', { name: 'Разделы инструкции' })

for (const width of [320, 375, 390, 768, 1440]) {
  test(`разделы инструкции на ${width} px: без горизонтальной прокрутки, крупные цели, одна текущая вкладка`, async ({ page }) => {
    test.skip(test.info().project.name !== 'desktop', 'ширина задаётся внутри теста')
    await page.setViewportSize({ width, height: 800 })
    await page.goto('/')
    expect(await overflow(page), 'библиотека пустая').toBeLessThanOrEqual(0)
    if (width < 768) expect(await smallTargets(page), 'библиотека пустая').toEqual([])

    const id = await loadDemo(page)
    const screens: Array<[string, string, string | RegExp]> = [
      ['overview', `/#/instructions/${id}`, 'Фруктовый десерт'],
      ['trials', `/#/instructions/${id}/trials`, 'Испытания'],
      ['issues', `/#/instructions/${id}/issues`, 'Замечания по действиям'],
      ['compare', `/#/instructions/${id}/compare/1/2`, 'Сравнение версий'],
      ['export', `/#/instructions/${id}/export`, 'Сохранить в файл'],
    ]
    for (const [name, url, title] of screens) {
      await page.goto(url)
      await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible()
      await expect(tabs(page).locator('[aria-current="page"]')).toHaveCount(1)
      expect(await overflow(page), name).toBeLessThanOrEqual(0)
      if (width < 768) expect(await smallTargets(page), name).toEqual([])
    }
    for (const url of ['/#/about', '/#/import', '/']) {
      await page.goto(url)
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
      expect(await overflow(page), url).toBeLessThanOrEqual(0)
      if (width < 768) expect(await smallTargets(page), url).toEqual([])
    }
  })
}

test('вкладки ведут по циклу работы и доступны с клавиатуры', async ({ page }) => {
  const id = await loadDemo(page)
  const nav = tabs(page)
  await expect(nav.getByRole('link', { name: /^Текст и версии/ })).toHaveAttribute('aria-current', 'page')
  // Число в названии вкладки озвучивается словами, открытые задачи — тоже.
  await expect(nav.getByRole('link', { name: /^Замечания/ })).toHaveAccessibleName(/действий с затруднениями, открытых задач: 1/)
  await nav.getByRole('link', { name: /^Испытания/ }).focus()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(new RegExp(`${id}/trials$`))
  await expect(page.getByRole('heading', { level: 1, name: 'Испытания' })).toBeVisible()
  // Контекст инструкции не теряется: название ведёт к обзору.
  await page.getByRole('link', { name: 'Фруктовый десерт' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Фруктовый десерт' })).toBeVisible()
})

test('страница инструкции: «Что дальше» предлагает одно следующее действие', async ({ page }) => {
  await loadDemo(page)
  const next = page.getByRole('region', { name: 'Разберите замечания' })
  await expect(next).toBeVisible()
  await next.getByRole('link', { name: 'Открыть замечания' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Замечания по действиям' })).toBeVisible()
})

test('подсказка первого черновика скрывается насовсем и не мешает работе', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Создать инструкцию' }).click()
  const hint = page.getByRole('complementary', { name: 'Как писать действия' })
  await expect(hint).toBeVisible()
  await hint.getByRole('button', { name: 'Скрыть подсказку «Как писать действия»' }).click()
  await expect(hint).toHaveCount(0)
  await page.reload()
  await expect(page.getByLabel('Название')).toBeVisible()
  await expect(page.getByRole('complementary', { name: 'Как писать действия' })).toHaveCount(0)
})

test('экспорт объясняет, как передать файл, без обещаний синхронизации', async ({ page }) => {
  const id = await loadDemo(page)
  await page.goto(`/#/instructions/${id}/export`)
  const how = page.getByRole('complementary', { name: 'Как передать' })
  await expect(how.getByRole('listitem')).toHaveCount(5)
  await expect(how).toContainText('Автоматической синхронизации между устройствами нет')
  await expect(how).toContainText('открыть его прямо в мессенджере нельзя')
  await page.getByRole('radio', { name: /Результаты для редактора/ }).check()
  await expect(how.getByRole('listitem')).toHaveCount(4)
})

test('«Как это работает» отвечает на вопросы и не обещает эффективности', async ({ page }) => {
  await page.goto('/#/about')
  for (const q of [
    'Зачем это нужно?',
    'Для кого?',
    'Как проходит проверка?',
    'Что означают результаты?',
    'Как исправляют инструкцию?',
    'Где хранятся данные?',
    'Как передать инструкцию и результаты?',
    'Чего приложение не делает?',
  ]) {
    await expect(page.getByRole('heading', { level: 2, name: q })).toBeVisible()
  }
  const text = (await page.locator('main').textContent()) ?? ''
  expect(text).not.toMatch(/доказано|гарантир|эффективнее|партн[её]р/i)
  expect(text).toContain('не защищает данные')
})

test('сравнение с одной версией объясняет, что делать дальше', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Создать инструкцию' }).click()
  await page.getByLabel('Название').fill('Одна версия')
  await page.getByRole('button', { name: 'Вставить списком' }).click()
  await page.getByLabel('Вставьте список действий').fill('Возьмите чашку.\nНалейте воду.')
  await page.getByRole('button', { name: 'Добавить 2 действия' }).click()
  await expect(page.getByText(/Сохранено в/).filter({ visible: true })).toBeVisible()
  await page.getByRole('button', { name: /^Опубликовать/ }).filter({ visible: true }).first().click()
  await page.getByRole('dialog').getByRole('button', { name: 'Опубликовать версию 1' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Одна версия' })).toBeVisible()
  await tabs(page).getByRole('link', { name: /^Сравнение/ }).click()
  await expect(page.getByText('Сравнивать пока не с чем')).toBeVisible()
  await expect(page.getByRole('link', { name: 'К замечаниям' })).toBeVisible()
})
