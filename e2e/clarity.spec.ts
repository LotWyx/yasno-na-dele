import { expect, test, type Page } from '@playwright/test'
import { checkConsole, horizontalOverflow, publishButton, readStored, saved, stepFields } from './helpers'

/**
 * «Подсказки по формулировкам» в редакторе: компактная сводка, подсказки под действиями, переход к шагу,
 * «Понятно», чек-лист перед публикацией, одна прокрутка страницы на всех ширинах.
 */

checkConsole()

const STEPS = [
  'Поставьте пустую миску на стол.',
  'Очистите банан.',
  'Разделите банан на небольшие кусочки.',
  'Аккуратно возьмите миску и быстро добавьте немного йогурта.',
]

async function draftWith(page: Page, title: string, steps: string[]) {
  await page.goto('/')
  await page.getByRole('button', { name: /^(Новая инструкция|Создать инструкцию)$/ }).filter({ visible: true }).first().click()
  await expect(page.getByRole('heading', { level: 1, name: 'Новая инструкция' })).toBeVisible()
  await page.getByLabel('Название').fill(title)
  await page.getByRole('button', { name: 'Вставить списком' }).click()
  await page.getByLabel('Вставьте список действий').fill(steps.join('\n'))
  await page.getByRole('button', { name: /^Добавить \d+ действи/ }).click()
  await expect(stepFields(page)).toHaveCount(steps.length)
}

const scrollToPart = (page: Page, part: number) =>
  page.evaluate((p) => window.scrollTo(0, document.documentElement.scrollHeight * p - innerHeight), part)
/** Хотя бы одна кнопка «Опубликовать…» целиком в окне и не перекрыта. */
const publishInViewport = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('button')]
      .filter((b) => b.textContent?.trim().startsWith('Опубликовать'))
      .some((b) => {
        const r = b.getBoundingClientRect()
        if (r.height === 0 || r.top < 0 || r.bottom > innerHeight) return false
        return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('button') === b
      }),
  )
const panel = (page: Page) => page.locator('[data-clarity-panel]')
const inline = (page: Page, number: number) => page.locator(`[data-step-clarity="${number}"]`)
const SUMMARY_5 = '5 мест стоит перечитать: в 2 действиях. Подсказки — под этими действиями.'
const SUMMARY_4 = '4 места стоит перечитать: в 1 действии. Подсказки — под этими действиями.'

/** Прокручиваемые области, кроме самой страницы (и полей ввода). */
const nestedScrollers = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('body *')]
      .filter((el) => {
        if (el instanceof HTMLTextAreaElement) return false
        const style = getComputedStyle(el)
        return /(auto|scroll)/.test(style.overflowY) && el.scrollHeight > el.clientHeight + 1
      })
      .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)}`),
  )
const summary = (page: Page) => page.locator('[data-clarity-summary]')
const selection = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement as HTMLTextAreaElement | null
    return { label: el?.getAttribute('aria-label') ?? null, text: el?.value.slice(el.selectionStart, el.selectionEnd) ?? '' }
  })

test('подсказки следуют за текстом; показаны под действиями; переход выделяет фрагмент; «Понятно» скрывает до изменения формулировки', async ({
  page,
}) => {
  await draftWith(page, 'Фруктовый десерт', STEPS)
  await expect(summary(page)).toHaveText(SUMMARY_5)
  await expect(page.getByRole('heading', { name: 'Подсказки по формулировкам' })).toBeVisible()

  // Под действиями — свёрнутая строка с найденными словами.
  await expect(inline(page, 1)).toHaveCount(0)
  await expect(inline(page, 3).getByRole('button')).toHaveText(/1 подсказка.*«небольшие»/)
  await expect(inline(page, 4).getByRole('button').first()).toHaveAttribute('aria-expanded', 'false')
  await expect(inline(page, 4).locator('[data-clarity-hint]')).toHaveCount(0)

  // Сводка свёрнута; список раскрывается явно и не подменяет текст шагов.
  const toggle = panel(page).getByRole('button', { name: 'Показать все подсказки' })
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(panel(page).getByText('Чек-лист хорошей инструкции')).toHaveCount(0)
  await toggle.click()
  await expect(panel(page).getByRole('button', { name: 'Свернуть' })).toHaveAttribute('aria-expanded', 'true')
  await expect(panel(page).locator('mark')).toHaveText(['небольшие', 'Аккуратно', 'возьмите … добавьте', 'быстро', 'немного'])
  await expect(panel(page)).toContainText('Смысл текста алгоритм не понимает')

  // Переход к шагу: поле в фокусе, фрагмент выделен, подсказки этого действия раскрыты рядом с ним.
  await panel(page).getByRole('button', { name: 'Перейти к действию 3: «небольшие»' }).click()
  await expect.poll(() => selection(page)).toEqual({ label: 'Действие 3 из 4', text: 'небольшие' })
  await expect(stepFields(page).nth(2)).toBeInViewport()
  await expect(inline(page, 3).locator('[data-clarity-hint]')).toHaveCount(1)
  await expect(inline(page, 3)).toContainText('Размер не указан')
  await panel(page).getByRole('button', { name: 'Перейти к действию 4: «немного»' }).click()
  await expect.poll(() => selection(page)).toEqual({ label: 'Действие 4 из 4', text: 'немного' })

  // «Выделить в тексте» под действием делает то же самое.
  await inline(page, 4).getByRole('button', { name: 'Выделить в тексте действия 4: «быстро»' }).click()
  await expect.poll(() => selection(page)).toEqual({ label: 'Действие 4 из 4', text: 'быстро' })

  // Правка текста — подсказка исчезает, новый текст тоже анализируется; сам текст не меняется.
  await stepFields(page).nth(2).fill('Разделите банан на кусочки размером с ноготь.')
  await expect(summary(page)).toHaveText(SUMMARY_4)
  await expect(inline(page, 3)).toHaveCount(0)
  await expect(stepFields(page).nth(2)).toHaveValue('Разделите банан на кусочки размером с ноготь.')
  await stepFields(page).nth(1).fill('Очистите банан как обычно.')
  await expect(summary(page)).toHaveText(SUMMARY_5)
  await expect(stepFields(page).nth(1)).toHaveValue('Очистите банан как обычно.')

  // «Понятно» под действием скрывает подсказку для этой формулировки; последняя — фокус возвращается в поле.
  await inline(page, 2).getByRole('button').first().click()
  await inline(page, 2).getByRole('button', { name: 'Понятно, скрыть подсказку «как обычно» в действии 2' }).click()
  await expect(summary(page)).toHaveText(SUMMARY_4)
  await expect(page.locator(':focus')).toHaveAccessibleName('Действие 2 из 4')
  await expect(panel(page).getByText('Скрыто подсказок: 1.')).toBeVisible()

  // Несколько подсказок в действии: фокус переходит к следующей.
  await inline(page, 4).getByRole('button', { name: 'Понятно, скрыть подсказку «Аккуратно» в действии 4' }).click()
  await expect(page.locator(':focus')).toHaveAccessibleName('Понятно, скрыть подсказку «возьмите … добавьте» в действии 4')
  await expect(panel(page).getByText('Скрыто подсказок: 2.')).toBeVisible()
  await panel(page).getByRole('button', { name: 'Показать снова' }).click()
  await page.getByRole('button', { name: 'Понятно, скрыть подсказку «как обычно» в действии 2' }).click()

  // После перезагрузки скрытие сохраняется (это настройка интерфейса, не данные инструкции)…
  await expect(saved(page)).toBeVisible()
  await page.reload()
  await expect(summary(page)).toHaveText(SUMMARY_4)
  // …а изменённая формулировка снова получает подсказку.
  await stepFields(page).nth(1).fill('Очистите банан как обычно, без ножа.')
  await expect(summary(page)).toHaveText(SUMMARY_5)

  // «Показать снова» возвращает скрытые подсказки текущего текста.
  await stepFields(page).nth(1).fill('Очистите банан как обычно.')
  await expect(panel(page).getByText('Скрыто подсказок: 1.')).toBeVisible()
  await panel(page).getByRole('button', { name: 'Показать снова' }).click()
  await expect(summary(page)).toHaveText(SUMMARY_5)

  // Подсказки не попадают в черновик: в IndexedDB только текст шагов.
  await expect(saved(page)).toBeVisible()
  const id = /#\/instructions\/([0-9a-f-]+)/.exec(page.url())![1]!
  const draft = await readStored<Record<string, unknown>>(page, 'drafts', id)
  expect(Object.keys(draft ?? {}).sort()).toEqual(
    ['baseVersionId', 'description', 'instructionId', 'revision', 'steps', 'title', 'updatedAt'].sort(),
  )
})

test('чек-лист перед публикацией: подсказки не мешают публикации, текст публикуется как написан', async ({ page }) => {
  await draftWith(page, 'Фруктовый десерт', STEPS)
  await publishButton(page).click()
  const dialog = page.getByRole('dialog', { name: 'Опубликовать версию 1?' })
  const checklist = dialog.getByRole('list', { name: 'Перед публикацией' })
  await expect(checklist).toContainText('Все действия заполнены.')
  await expect(checklist).toContainText('Подсказки по формулировкам: 5 мест стоит перечитать. Публиковать можно и так.')

  // «Посмотреть подсказки» закрывает окно и раскрывает панель.
  await dialog.getByRole('button', { name: 'Посмотреть подсказки' }).click()
  await expect(dialog).toBeHidden()
  await expect(panel(page).getByRole('button', { name: 'Свернуть' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Подсказки по формулировкам' })).toBeFocused()

  // Публикация не блокируется подсказками.
  await publishButton(page).click()
  await dialog.getByRole('button', { name: 'Опубликовать версию 1' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Фруктовый десерт' })).toBeVisible()
  const id = /#\/instructions\/([0-9a-f-]+)/.exec(page.url())![1]!
  const versions = await page.evaluate(
    (instructionId) =>
      new Promise<Array<{ steps: Array<{ text: string }> }>>((resolve) => {
        const open = indexedDB.open('yasno-na-dele')
        open.onsuccess = () => {
          const request = open.result.transaction('versions').objectStore('versions').index('instructionId').getAll(instructionId)
          request.onsuccess = () => {
            resolve(request.result)
            open.result.close()
          }
        }
      }),
    id,
  )
  expect(versions).toHaveLength(1)
  expect(versions[0]!.steps.map((s) => s.text)).toEqual(STEPS)

  // Новый черновик от опубликованной версии: подсказки снова видны, версия 1 не меняется.
  await page.getByRole('link', { name: /Внести правки/ }).first().click()
  await expect(summary(page)).toHaveText(SUMMARY_5)
})

test('без подсказок: «замечаний по известным правилам нет» и честная оговорка', async ({ page }) => {
  await draftWith(page, 'Чай', ['Налейте 200 мл воды в чайник.', 'Включите чайник.'])
  await expect(summary(page)).toHaveText(
    'Замечаний по известным правилам нет. Это не гарантирует, что инструкция понятна: автоматическая проверка ищет только знакомые ей формулировки, а понятность показывает испытание.',
  )
  await expect(page.getByText('Подсказок нет')).toHaveCount(0)
  await expect(page.locator('[data-step-clarity]')).toHaveCount(0)
  await expect(panel(page).getByRole('button', { name: 'Показать все подсказки' })).toHaveCount(0)
  await panel(page).getByRole('button', { name: 'Как работает проверка' }).click()
  await expect(panel(page)).toContainText('Смысл текста алгоритм не понимает')
  await publishButton(page).click()
  await expect(page.getByRole('dialog').getByRole('list', { name: 'Перед публикацией' })).toContainText(
    'Подсказки по формулировкам: замечаний по известным правилам нет. Это не гарантирует понятность',
  )
})

test('работа с клавиатуры: подсказки под действием и список в панели', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'клавиатурный сценарий — на настольном профиле')
  await draftWith(page, 'Десерт', STEPS)

  // Из поля действия Tab ведёт к строке подсказок этого действия.
  await stepFields(page).nth(2).focus()
  await page.keyboard.press('Tab')
  await expect(page.locator(':focus')).toHaveAttribute('aria-expanded', 'false')
  await expect(page.locator(':focus')).toContainText('1 подсказка')
  await page.keyboard.press('Enter')
  await expect(page.locator(':focus')).toHaveAttribute('aria-expanded', 'true')
  await page.keyboard.press('Tab')
  await expect(page.locator(':focus')).toHaveAccessibleName('Выделить в тексте действия 3: «небольшие»')
  await page.keyboard.press('Enter')
  await expect.poll(() => selection(page)).toEqual({ label: 'Действие 3 из 4', text: 'небольшие' })
  // Ввод заменяет выделенный фрагмент — обычное редактирование, без автоисправлений.
  await page.keyboard.type('крошечные')
  await expect(stepFields(page).nth(2)).toHaveValue('Разделите банан на крошечные кусочки.')

  // Сводка: раскрыть с клавиатуры и перейти к первой подсказке.
  const toggle = panel(page).getByRole('button', { name: 'Показать все подсказки' })
  await toggle.focus()
  await page.keyboard.press('Enter')
  await expect(page.locator(':focus')).toHaveAccessibleName('Свернуть')
  await page.keyboard.press('Tab')
  await expect(page.locator(':focus')).toHaveAccessibleName('Перейти к действию 4: «Аккуратно»')
  await page.keyboard.press('Enter')
  await expect.poll(() => selection(page)).toEqual({ label: 'Действие 4 из 4', text: 'Аккуратно' })
})

for (const [width, height] of [
  [320, 700],
  [375, 812],
  [390, 844],
  [768, 1024],
  [1440, 900],
] as const) {
  test(`ширина ${width}: одна прокрутка, публикация под рукой, переход работает, ничего не перекрыто`, async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'размер окна задаётся явно')
    await page.setViewportSize({ width, height })
    const many = [...STEPS, ...Array.from({ length: 12 }, (_, i) => `Положите ${i + 1} ягоду в миску.`), STEPS[3]!]
    await draftWith(page, 'Фруктовый десерт', many)
    await panel(page).getByRole('button', { name: 'Показать все подсказки' }).click()
    expect(await nestedScrollers(page)).toEqual([])

    const go = panel(page).getByRole('button', { name: `Перейти к действию ${many.length}: «быстро»` })
    await go.scrollIntoViewIfNeeded()
    expect((await go.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    await go.click()
    await expect.poll(() => selection(page)).toEqual({ label: `Действие ${many.length} из ${many.length}`, text: 'быстро' })
    const field = stepFields(page).nth(many.length - 1)
    await expect(field).toBeInViewport()

    // Поле в фокусе и раскрытые подсказки не спрятаны под закреплённой панелью снизу.
    const dismiss = inline(page, many.length).getByRole('button', { name: /^Понятно, скрыть подсказку «Аккуратно»/ })
    for (const target of [field, dismiss]) {
      await target.scrollIntoViewIfNeeded()
      const box = (await target.boundingBox())!
      const hit = await page.evaluate(
        ([x, y]) => document.elementFromPoint(x!, y!)?.closest('textarea, button')?.outerHTML.slice(0, 60) ?? null,
        [box.x + box.width / 2, box.y + box.height / 2],
      )
      expect(hit, 'элемент перекрыт').toBe(await target.evaluate((el) => el.outerHTML.slice(0, 60)))
      expect(box.height).toBeGreaterThanOrEqual(44)
    }

    // Кнопка публикации под рукой: внизу длинной страницы (список раскрыт) и в её середине (список свёрнут).
    // На смартфоне и планшете — закреплённая панель снизу, на широком экране — закреплённая панель справа.
    await scrollToPart(page, 1)
    await expect.poll(() => publishInViewport(page)).toBe(true)
    await panel(page).getByRole('button', { name: 'Свернуть' }).click()
    await scrollToPart(page, 0.5)
    await expect.poll(() => publishInViewport(page)).toBe(true)
    expect(await nestedScrollers(page)).toEqual([])
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0)
  })
}
