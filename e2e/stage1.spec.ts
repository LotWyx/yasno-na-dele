import { expect, test, type Page } from '@playwright/test'

/** Каталог для скриншотов задаётся переменной окружения; без неё скриншоты не сохраняются. */
const shotsDir = process.env.SCREENSHOTS_DIR

async function shot(page: Page, name: string) {
  if (!shotsDir) return
  await page.screenshot({ path: `${shotsDir}/${test.info().project.name}-${name}.png`, fullPage: true })
}

// Любая ошибка в консоли браузера — провал теста.
let consoleErrors: string[] = []
test.beforeEach(({ page }) => {
  consoleErrors = []
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text())
  })
  page.on('pageerror', (error) => consoleErrors.push(error.message))
})
test.afterEach(() => {
  expect(consoleErrors).toEqual([])
})

const stepFields = (page: Page) => page.getByRole('textbox', { name: /^Действие \d+ из \d+$/ })

async function stepTexts(page: Page) {
  return stepFields(page).evaluateAll((nodes) => nodes.map((n) => (n as HTMLTextAreaElement).value))
}

test('создание, перестановка, сохранение и публикация версий', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1, name: /Проверяйте инструкции на деле/ })).toBeVisible()
  await shot(page, '01-empty-library')

  // Создание инструкции
  await page.getByRole('button', { name: 'Создать инструкцию' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Новая инструкция' })).toBeVisible()
  await page.getByLabel('Название').fill('Чай с лимоном')
  await page.getByLabel(/Для чего эта инструкция/).fill('Заварить чай в кружке')

  // Ввод шагов: Enter создаёт следующий шаг
  const first = stepFields(page).first()
  await first.fill('Налейте воду в чайник.')
  await first.press('End')
  await first.press('Enter')
  await page.keyboard.type('Включите чайник.')

  // Вставка списком
  await page.getByRole('button', { name: 'Вставить списком' }).click()
  await page.getByLabel('Вставьте список действий').fill('1. Положите пакетик в кружку.\n2) Залейте кипяток.\n\n- Добавьте дольку лимона.')
  await page.getByRole('button', { name: 'Добавить 3 действия' }).click()
  expect(await stepTexts(page)).toEqual([
    'Налейте воду в чайник.',
    'Включите чайник.',
    'Положите пакетик в кружку.',
    'Залейте кипяток.',
    'Добавьте дольку лимона.',
  ])

  // Редактирование и перестановка: кнопкой и клавишами Alt+↑
  await stepFields(page).nth(1).fill('Включите чайник и дождитесь щелчка.')
  await page.getByRole('button', { name: 'Переместить действие 3 выше' }).click()
  await expect(page.getByRole('button', { name: 'Переместить действие 2 выше' })).toBeFocused()
  expect((await stepTexts(page))[1]).toBe('Положите пакетик в кружку.')
  await stepFields(page).nth(1).focus()
  await page.keyboard.press('Alt+ArrowDown')
  expect(await stepTexts(page)).toEqual([
    'Налейте воду в чайник.',
    'Включите чайник и дождитесь щелчка.',
    'Положите пакетик в кружку.',
    'Залейте кипяток.',
    'Добавьте дольку лимона.',
  ])

  // Удаление и возврат шага
  await page.getByRole('button', { name: 'Удалить действие 5' }).click()
  await expect(stepFields(page)).toHaveCount(4)
  await page.getByRole('button', { name: 'Вернуть' }).click()
  await expect(stepFields(page)).toHaveCount(5)

  await expect(page.getByText(/Сохранено в/).filter({ visible: true })).toBeVisible()
  await shot(page, '02-editor')

  // Восстановление после перезагрузки
  await page.reload()
  await expect(stepFields(page)).toHaveCount(5)
  await expect(page.getByLabel('Название')).toHaveValue('Чай с лимоном')
  expect((await stepTexts(page))[4]).toBe('Добавьте дольку лимона.')

  // Ошибка валидации: пустой шаг
  await page.getByRole('button', { name: 'Добавить действие' }).click()
  await page.getByRole('button', { name: /^Опубликовать/ }).first().click()
  await expect(page.getByText('Действие 6 пустое. Заполните его или удалите.').first()).toBeVisible()
  await expect(stepFields(page).nth(5)).toBeFocused()
  await shot(page, '03-editor-validation')
  await page.keyboard.press('Backspace')
  await expect(stepFields(page)).toHaveCount(5)

  // Публикация версии 1
  await page.getByRole('button', { name: /^Опубликовать/ }).first().click()
  const dialog = page.getByRole('dialog', { name: 'Опубликовать версию 1?' })
  await expect(dialog).toBeVisible()
  await shot(page, '04-publish-dialog')
  await dialog.getByRole('button', { name: 'Опубликовать версию 1' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Чай с лимоном' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Версия 1' })).toBeVisible()
  // В опубликованной версии нет полей ввода
  await expect(page.locator('main textarea, main input[type="text"]')).toHaveCount(0)
  await shot(page, '05-version-1')

  // Правка → версия 2; версия 1 не меняется
  await page.getByRole('link', { name: 'Внести правки' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Черновик версии 2' })).toBeVisible()
  await stepFields(page).nth(4).fill('Добавьте одну тонкую дольку лимона.')
  await expect(page.getByText('В версии 1:')).toBeVisible()
  await shot(page, '06-draft-v2')
  await page.getByRole('button', { name: /^Опубликовать/ }).first().click()
  await page.getByRole('dialog').getByRole('button', { name: 'Опубликовать версию 2' }).click()
  await expect(page.getByRole('heading', { name: 'Версия 2' })).toBeVisible()
  await expect(page.getByText('Было:')).toBeVisible()
  await shot(page, '07-version-2-diff')

  await page.getByRole('link', { name: /Версия 1/ }).click()
  // Дожидаемся страницы версии 1, иначе текст «Было: …» версии 2 даёт ложное совпадение.
  await expect(page.getByRole('heading', { level: 2, name: 'Версия 1' })).toBeVisible()
  await expect(page.getByText('Действие 5. Добавьте дольку лимона.', { exact: true })).toBeVisible()
  await expect(page.getByText('Добавьте одну тонкую дольку лимона.')).toHaveCount(0)

  // Библиотека показывает обе версии
  await page.goto('/#/')
  await expect(page.getByRole('link', { name: 'Чай с лимоном' })).toBeVisible()
  await expect(page.getByText('Готова к испытанию')).toBeVisible()
  await shot(page, '08-library')
})

test('пример загружается с пометкой и удаляется отдельно', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Посмотреть пример' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Фруктовый десерт' })).toBeVisible()
  await expect(page.getByText('Вымышленный пример').first()).toBeVisible()
  await shot(page, '09-demo')
  await page.goto('/#/')
  await page.getByRole('button', { name: 'Удалить пример' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Удалить пример' }).click()
  await expect(page.getByRole('heading', { level: 1, name: /Проверяйте инструкции на деле/ })).toBeVisible()
})

test('клавиатура: переход по ссылкам с видимым фокусом', async ({ page }) => {
  await page.goto('/#/about')
  await page.keyboard.press('Tab')
  const skip = page.getByRole('link', { name: 'Перейти к содержимому' })
  await expect(skip).toBeFocused()
  await expect(skip).toBeVisible()
  // Фокус каждого следующего элемента обведён
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('Tab')
    const outline = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null
      return el ? getComputedStyle(el).outlineStyle : 'none'
    })
    expect(outline).not.toBe('none')
  }
  await shot(page, '10-about')
})
