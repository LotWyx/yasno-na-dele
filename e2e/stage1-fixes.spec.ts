import { expect, test } from '@playwright/test'
import {
  breakDraftWrites,
  checkConsole,
  horizontalOverflow,
  loadDemo,
  openTab,
  publishButton,
  repairDraftWrites,
  retryButton,
  saved,
  saveFailed,
  stepFields,
} from './helpers'

/**
 * Регрессионные сценарии к аудиту первого этапа (reports/stage-1-review.md, S1-01 — S1-07).
 * Каждая вкладка проверяется на ошибки консоли и необработанные исключения.
 */
checkConsole()

test('S1-01: отказ IndexedDB перед публикацией не публикует старый текст и не теряет правки', async ({ page }) => {
  const id = await loadDemo(page)
  await page.goto(`/#/instructions/${id}/edit`)
  const title = page.getByLabel('Название')
  await title.fill('Сохранённое название')
  await expect(saved(page)).toBeVisible()

  await breakDraftWrites(page)
  await title.fill('Название в подтверждении')
  await expect(saveFailed(page)).toBeVisible()

  // Публикация: подтверждение показывает текст с экрана, но запись не проходит — публикация отменяется.
  await publishButton(page).click()
  const dialog = page.getByRole('dialog', { name: 'Опубликовать версию 3?' })
  await expect(dialog).toContainText('Название в подтверждении')
  await dialog.getByRole('button', { name: 'Опубликовать версию 3' }).click()
  await expect(page.getByText(/Версия не опубликована: последние правки не сохранились/)).toBeVisible()
  await expect(dialog).toBeHidden()
  await expect(page.getByRole('heading', { level: 1, name: 'Черновик версии 3' })).toBeVisible()
  await expect(title).toHaveValue('Название в подтверждении')
  await expect(page.getByText('Версия 3 опубликована')).toHaveCount(0)

  // Версия 3 не появилась.
  const versionCount = await page.evaluate(
    (instructionId) =>
      new Promise<number>((resolve, reject) => {
        const open = indexedDB.open('yasno-na-dele')
        open.onsuccess = () => {
          const request = open.result
            .transaction('versions')
            .objectStore('versions')
            .index('instructionId')
            .count(instructionId)
          request.onsuccess = () => {
            resolve(request.result)
            open.result.close()
          }
          request.onerror = () => reject(request.error)
        }
        open.onerror = () => reject(open.error)
      }),
    id,
  )
  expect(versionCount).toBe(2)

  // Хранилище снова работает: повтор сохраняет правки, публикация берёт именно их.
  await repairDraftWrites(page)
  await retryButton(page).click()
  await expect(saved(page)).toBeVisible()
  await publishButton(page).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Опубликовать версию 3' }).click()
  await expect(page.getByRole('heading', { level: 2, name: 'Версия 3' })).toBeVisible()
  await expect(page.getByRole('heading', { level: 1, name: 'Название в подтверждении' })).toBeVisible()
})

test('S1-02: правки двух вкладок не перезаписывают друг друга молча', async ({ page, context }) => {
  const id = await loadDemo(page)
  const editorUrl = `/#/instructions/${id}/edit`
  await page.goto(editorUrl)
  const tabB = await openTab(context)
  await tabB.goto(editorUrl)
  await expect(stepFields(tabB)).toHaveCount(5)

  // Сценарий из аудита: вкладка А правит шаг 1, вкладка Б — шаг 2.
  await stepFields(page).nth(0).fill('Правка вкладки А')
  await expect(saved(page)).toBeVisible()
  // Вкладка Б без своих правок сразу показывает текст из А.
  await expect(stepFields(tabB).nth(0)).toHaveValue('Правка вкладки А')
  await stepFields(tabB).nth(1).fill('Правка вкладки Б')
  await expect(saved(tabB)).toBeVisible()
  await expect(stepFields(page).nth(1)).toHaveValue('Правка вкладки Б')

  await page.reload()
  await expect(stepFields(page).nth(0)).toHaveValue('Правка вкладки А')
  await expect(stepFields(page).nth(1)).toHaveValue('Правка вкладки Б')
})

test('S1-02: настоящий конфликт — выбор за пользователем, чужой текст не затирается', async ({ page, context }) => {
  const id = await loadDemo(page)
  const editorUrl = `/#/instructions/${id}/edit`
  await page.goto(editorUrl)
  const tabB = await openTab(context)
  await tabB.goto(editorUrl)
  await expect(stepFields(tabB)).toHaveCount(5)

  // У вкладки Б есть несохранённая правка (запись временно не проходит).
  await breakDraftWrites(tabB)
  await stepFields(tabB).nth(1).fill('Правка вкладки Б')
  await expect(saveFailed(tabB)).toBeVisible()

  // Тем временем вкладка А сохраняет свою правку.
  await stepFields(page).nth(0).fill('Правка вкладки А')
  await expect(saved(page)).toBeVisible()

  // Вкладка Б видит конфликт, автосохранение остановлено, публикация недоступна.
  await repairDraftWrites(tabB)
  const alert = tabB.getByRole('alert').filter({ hasText: 'Этот черновик изменили в другой вкладке' })
  await expect(alert).toBeVisible()
  await expect(tabB.getByText('Не сохранено: черновик изменён в другой вкладке').filter({ visible: true })).toBeVisible()
  await stepFields(tabB).nth(2).fill('Ещё правка Б')
  await tabB.waitForTimeout(900)
  await page.reload()
  await expect(stepFields(page).nth(0)).toHaveValue('Правка вкладки А')
  await expect(stepFields(page).nth(1)).toHaveValue('Очистите банан от кожуры.')

  // Пользователь Б явно выбирает свой текст.
  await alert.getByRole('button', { name: 'Сохранить текст этой вкладки' }).click()
  await expect(alert).toBeHidden()
  await expect(saved(tabB)).toBeVisible()
  await expect(stepFields(page).nth(1)).toHaveValue('Правка вкладки Б')
  await expect(page.getByText('Черновик обновлён: его изменили в другой вкладке.')).toBeVisible()
})

test('S1-02: загрузка текста из другой вкладки по выбору пользователя', async ({ page, context }) => {
  const id = await loadDemo(page)
  const editorUrl = `/#/instructions/${id}/edit`
  await page.goto(editorUrl)
  const tabB = await openTab(context)
  await tabB.goto(editorUrl)
  await expect(stepFields(tabB)).toHaveCount(5)

  await breakDraftWrites(tabB)
  await tabB.getByLabel('Название').fill('Название Б')
  await expect(saveFailed(tabB)).toBeVisible()
  await page.getByLabel('Название').fill('Название А')
  await expect(saved(page)).toBeVisible()
  await repairDraftWrites(tabB)

  const alert = tabB.getByRole('alert').filter({ hasText: 'Этот черновик изменили в другой вкладке' })
  await alert.getByRole('button', { name: 'Загрузить текст из другой вкладки' }).click()
  await expect(alert).toBeHidden()
  await expect(tabB.getByLabel('Название')).toHaveValue('Название А')
})

test('S1-02: публикация в другой вкладке — правки этой вкладки можно продолжить', async ({ page, context }) => {
  const id = await loadDemo(page)
  const editorUrl = `/#/instructions/${id}/edit`
  await page.goto(editorUrl)
  const tabB = await openTab(context)
  await tabB.goto(editorUrl)
  await expect(stepFields(tabB)).toHaveCount(5)

  await page.getByLabel('Название').fill('Версия 3 из вкладки А')
  await expect(saved(page)).toBeVisible()
  await publishButton(page).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Опубликовать версию 3' }).click()
  await expect(page.getByRole('heading', { level: 2, name: 'Версия 3' })).toBeVisible()

  const alert = tabB.getByRole('alert').filter({ hasText: 'Черновик опубликовали или удалили в другой вкладке' })
  await expect(alert).toBeVisible()
  await alert.getByRole('button', { name: 'Продолжить с текстом с экрана' }).click()
  await expect(alert).toBeHidden()
  await expect(tabB.getByRole('heading', { level: 1, name: 'Черновик версии 4' })).toBeVisible()
})

test('S1-04: вторая вкладка не удаляет пустую инструкцию, открытую в редакторе', async ({ page, context }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Создать инструкцию' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Новая инструкция' })).toBeVisible()
  const editorUrl = new URL(page.url()).hash

  const tabB = await openTab(context)
  await tabB.goto('/')
  await expect(tabB.getByRole('heading', { level: 1 })).toBeVisible()

  await page.getByLabel('Название').fill('Пишу в первой вкладке')
  await expect(saved(page)).toBeVisible()
  await expect(page.getByText(/Не удалось сохранить/)).toHaveCount(0)
  // Библиотека второй вкладки подхватывает изменение без перезагрузки.
  await expect(tabB.getByRole('link', { name: 'Пишу в первой вкладке' })).toBeVisible()

  // Тот же пустой редактор в двух вкладках: уход из одной не удаляет инструкцию у другой.
  await page.goto('/')
  await page.getByRole('button', { name: 'Новая инструкция' }).filter({ visible: true }).first().click()
  await expect(page.getByRole('heading', { level: 1, name: 'Новая инструкция' })).toBeVisible()
  const blankUrl = new URL(page.url()).hash
  expect(blankUrl).not.toBe(editorUrl)
  await tabB.goto(`/${blankUrl}`)
  await expect(tabB.getByRole('heading', { level: 1, name: 'Новая инструкция' })).toBeVisible()
  await page.goto('/')
  await page.waitForTimeout(500)
  await tabB.getByLabel('Название').fill('Вторая вкладка продолжает')
  await expect(saved(tabB)).toBeVisible()
  await expect(tabB.getByText(/Не удалось сохранить|удалили в другой вкладке/)).toHaveCount(0)
})

test('S1-04: брошенная пустая инструкция убирается при уходе из редактора', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Создать инструкцию' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Новая инструкция' })).toBeVisible()
  await page.getByRole('link', { name: 'Инструкции' }).first().click()
  await expect(page.getByRole('heading', { level: 1, name: /Проверяйте инструкции на деле/ })).toBeVisible()
})

test('S1-03: старая версия показывает своё название и описание, а не черновик', async ({ page }) => {
  const id = await loadDemo(page)
  await page.goto(`/#/instructions/${id}/edit`)
  await page.getByLabel('Название').fill('Новое название черновика')
  await page.getByLabel(/Для чего эта инструкция/).fill('Новое описание черновика')
  await expect(saved(page)).toBeVisible()

  for (const version of [1, 2]) {
    await page.goto(`/#/instructions/${id}/v/${version}`)
    await expect(page.getByRole('heading', { level: 2, name: `Версия ${version}` })).toBeVisible()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Фруктовый десерт')
    await expect(page.getByText(/Вымышленный пример для знакомства/)).toBeVisible()
    await expect(page.getByText('Новое описание черновика')).toHaveCount(0)
  }
  // Рабочее название черновика показано отдельно, с подписью.
  await expect(page.getByText(/рабочее название «Новое название черновика»/)).toBeVisible()
})

test('S1-07: несуществующая версия — «Версия не найдена», а не другая версия', async ({ page }) => {
  const id = await loadDemo(page)
  await page.goto(`/#/instructions/${id}/v/999`)
  await expect(page.getByRole('heading', { level: 1, name: 'Версия не найдена' })).toBeVisible()
  await expect(page.getByText('нет версии 999')).toBeVisible()
  await expect(page.getByRole('heading', { level: 2, name: /^Версия \d+$/ })).toHaveCount(0)
  expect(page.url()).toContain('/v/999')
  await page.getByRole('link', { name: 'Версия 1' }).click()
  await expect(page.getByRole('heading', { level: 2, name: 'Версия 1' })).toBeVisible()
})

test('S1-06: список из 30 шагов заменяет пустую заготовку, 31 — нельзя', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Создать инструкцию' }).click()
  await page.getByLabel('Название').fill('Тридцать шагов')
  const lines = (n: number) => Array.from({ length: n }, (_, i) => `Шаг номер ${i + 1}.`).join('\n')

  await page.getByRole('button', { name: 'Вставить списком' }).click()
  const area = page.getByLabel('Вставьте список действий')
  await area.fill(lines(31))
  await expect(page.getByRole('button', { name: 'Добавить 31 действие' })).toBeDisabled()
  await expect(page.getByText(/В списке 31, сейчас можно добавить\s+ещё 30/)).toBeVisible()

  await area.fill(lines(29))
  await expect(page.getByRole('button', { name: 'Добавить 29 действий' })).toBeEnabled()

  await area.fill(lines(30))
  await page.getByRole('button', { name: 'Добавить 30 действий' }).click()
  await expect(stepFields(page)).toHaveCount(30)
  await expect(page.getByText('30 из 30')).toBeVisible()
  await expect(stepFields(page).first()).toHaveValue('Шаг номер 1.')
  await expect(saved(page)).toBeVisible()

  // Тридцать первый не добавляется.
  await page.getByRole('button', { name: 'Добавить действие' }).click()
  await expect(stepFields(page)).toHaveCount(30)
  await expect(page.getByText(/не больше 30 действий/).first()).toBeVisible()
})

test('S1-05: длинные слова без пробелов не раздвигают узкий экран', async ({ page }) => {
  const id = await loadDemo(page)
  const overflow = () => horizontalOverflow(page)

  await page.goto(`/#/instructions/${id}/edit`)
  await page.getByLabel('Название').fill('Н'.repeat(90))
  await page.getByLabel(/Для чего эта инструкция/).fill('Д'.repeat(200))
  await stepFields(page).nth(0).fill('Ш'.repeat(300))
  await expect(saved(page)).toBeVisible()

  for (const width of [320, 360]) {
    await page.setViewportSize({ width, height: 760 })
    await page.goto(`/#/instructions/${id}/edit`)
    await expect(stepFields(page)).toHaveCount(5)
    expect(await overflow(), `редактор, ${width}px`).toBeLessThanOrEqual(0)

    await page.goto(`/#/instructions/${id}`)
    await expect(page.getByText(/рабочее название/)).toBeVisible()
    expect(await overflow(), `страница версии с черновиком, ${width}px`).toBeLessThanOrEqual(0)

    await page.goto('/#/')
    await expect(page.getByRole('link', { name: 'Н'.repeat(90) })).toBeVisible()
    expect(await overflow(), `библиотека, ${width}px`).toBeLessThanOrEqual(0)
  }

  // Опубликованная версия с длинным названием.
  await page.goto(`/#/instructions/${id}/edit`)
  await publishButton(page).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  expect(await overflow(), 'окно подтверждения').toBeLessThanOrEqual(0)
  await dialog.getByRole('button', { name: 'Опубликовать версию 3' }).click()
  await expect(page.getByRole('heading', { level: 2, name: 'Версия 3' })).toBeVisible()
  expect(await overflow(), 'опубликованная версия').toBeLessThanOrEqual(0)
  const heading = await page.getByRole('heading', { level: 1 }).boundingBox()
  expect(heading?.width ?? Infinity).toBeLessThanOrEqual(360)
})

test('диалоги: необратимое удаление начинается с фокуса на «Отмене»', async ({ page }) => {
  await loadDemo(page)
  await page.getByRole('button', { name: 'Удалить инструкцию' }).click()
  const dialog = page.getByRole('dialog', { name: 'Удалить инструкцию?' })
  await expect(dialog.getByRole('button', { name: 'Отмена' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(dialog).toBeHidden()
  await expect(page.getByRole('heading', { level: 1, name: 'Фруктовый десерт' })).toBeVisible()

  // Публикация — обычное действие: фокус на кнопке подтверждения.
  await page.getByRole('link', { name: 'Внести правки' }).click()
  await stepFields(page).nth(0).fill('Поставьте пустую глубокую миску на стол.')
  await publishButton(page).click()
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Опубликовать версию 3' })).toBeFocused()
})

test('зоны нажатия: кнопки и ссылки-кнопки не меньше 44 px', async ({ page }) => {
  await loadDemo(page)
  const tooSmall = () =>
    page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('main button, main [role="button"], nav a, main nav a')]
        .filter((el) => el.offsetParent !== null)
        .map((el) => ({ text: (el.textContent ?? el.getAttribute('aria-label') ?? '').trim(), h: el.getBoundingClientRect().height }))
        .filter((item) => item.h < 44),
    )
  expect(await tooSmall(), 'страница версии').toEqual([])
  // Своя инструкция без версий «требует внимания» — появляется переключатель фильтра.
  // На смартфоне создание — действие библиотеки (в заголовке или в пустом состоянии), на десктопе — ещё и в верхней строке.
  await page.goto('/#/')
  await page.getByRole('button', { name: /^(Новая инструкция|Создать инструкцию)$/ }).filter({ visible: true }).first().click()
  await page.getByLabel('Название').fill('Своя инструкция')
  await expect(saved(page)).toBeVisible()
  await page.goto('/#/')
  await expect(page.getByRole('button', { name: /Требуют внимания/ })).toBeVisible()
  expect(await tooSmall(), 'библиотека').toEqual([])
  await page.getByRole('link', { name: 'Фруктовый десерт' }).click()
  await page.getByRole('link', { name: 'Внести правки' }).click()
  await expect(stepFields(page)).toHaveCount(5)
  expect(await tooSmall(), 'редактор').toEqual([])
})
