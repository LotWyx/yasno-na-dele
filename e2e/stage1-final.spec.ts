import { expect, test, type Page } from '@playwright/test'
import {
  breakDraftWrites,
  checkConsole,
  horizontalOverflow,
  loadDemo,
  openTab,
  publishButton,
  readStoredDraft,
  repairDraftWrites,
  saved,
  saveFailed,
  stepFields,
} from './helpers'

/**
 * Регрессионные сценарии к повторному аудиту (reports/stage-1-recheck.md, R1-01 — R1-04).
 */
checkConsole()

const leaveDialog = (page: Page) => page.getByRole('dialog', { name: 'Правки не сохранены' })
const conflictAlert = (page: Page, text: string | RegExp) => page.getByRole('alert').filter({ hasText: text })

/** Сдвиг часов вкладки на два часа вперёд — как будто редактор простоял без ввода. */
const TWO_HOURS_LATER = () => {
  const realNow = Date.now
  Date.now = () => realNow() + 2 * 60 * 60 * 1000
}
/** Браузер без Web Locks API. */
const WITHOUT_WEB_LOCKS = () => {
  Object.defineProperty(navigator, 'locks', { value: undefined, configurable: true })
}

async function openEditorWithFailedSave(page: Page, title: string) {
  const id = await loadDemo(page)
  await page.goto(`/#/instructions/${id}/edit`)
  await page.getByLabel('Название').fill('Сохранённое')
  await expect(saved(page)).toBeVisible()
  await breakDraftWrites(page)
  await page.getByLabel('Название').fill(title)
  await expect(saveFailed(page)).toBeVisible()
  return id
}

test.describe('R1-01: внутренняя навигация не теряет несохранённые правки', () => {
  test('ссылка внутри приложения: предупреждение, «Остаться», повтор сохранения', async ({ page }) => {
    const id = await openEditorWithFailedSave(page, 'Несохранённое важное')

    await page.getByRole('link', { name: 'К инструкции' }).click()
    const dialog = leaveDialog(page)
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText('не удалось сохранить')
    await expect(dialog.getByRole('button', { name: 'Остаться' })).toBeFocused()
    // Редактор не размонтирован, адрес прежний.
    expect(page.url()).toContain(`/instructions/${id}/edit`)

    await dialog.getByRole('button', { name: 'Остаться' }).click()
    await expect(dialog).toBeHidden()
    await expect(page.getByLabel('Название')).toHaveValue('Несохранённое важное')
    // Статус не притворяется сохранённым.
    await expect(saved(page)).toHaveCount(0)

    // Хранилище снова работает: повтор записывает текст, после этого уход проходит без вопросов.
    await repairDraftWrites(page)
    await page.getByRole('button', { name: 'Повторить сохранение' }).click()
    await expect(saved(page)).toBeVisible()
    await page.getByRole('link', { name: 'К инструкции' }).click()
    await expect(page.getByRole('heading', { level: 2, name: 'Версия 2' })).toBeVisible()
    await page.getByRole('link', { name: 'Продолжить черновик версии 3' }).click()
    await expect(page.getByLabel('Название')).toHaveValue('Несохранённое важное')
  })

  test('кнопка «Назад» браузера: «Повторить сохранение» в предупреждении сохраняет и уходит', async ({ page }) => {
    await openEditorWithFailedSave(page, 'Текст перед «Назад»')

    await page.goBack()
    const dialog = leaveDialog(page)
    await expect(dialog).toBeVisible()
    await expect(page.getByLabel('Название')).toHaveValue('Текст перед «Назад»')

    // Повтор при всё ещё сломанной записи не уводит со страницы.
    await dialog.getByRole('button', { name: 'Повторить сохранение' }).click()
    await expect(dialog.getByText('Сохранить снова не получилось.')).toBeVisible()
    await expect(page.getByLabel('Название')).toHaveValue('Текст перед «Назад»')

    await repairDraftWrites(page)
    await dialog.getByRole('button', { name: 'Повторить сохранение' }).click()
    await expect(dialog).toBeHidden()
    await expect(page.getByRole('heading', { level: 2, name: 'Версия 2' })).toBeVisible()
    await page.getByRole('link', { name: 'Продолжить черновик версии 3' }).click()
    await expect(page.getByLabel('Название')).toHaveValue('Текст перед «Назад»')
  })

  test('уход без сохранения — только по явному выбору', async ({ page }) => {
    await openEditorWithFailedSave(page, 'Не нужное')
    await page.getByRole('link', { name: 'К инструкции' }).click()
    await leaveDialog(page).getByRole('button', { name: 'Уйти без сохранения' }).click()
    await expect(page.getByRole('heading', { level: 2, name: 'Версия 2' })).toBeVisible()
    await repairDraftWrites(page)
    await page.getByRole('link', { name: 'Продолжить черновик версии 3' }).click()
    await expect(page.getByLabel('Название')).toHaveValue('Сохранённое')
  })

  test('быстрый уход сразу после ввода сохраняет текст без предупреждения', async ({ page }) => {
    const id = await loadDemo(page)
    await page.goto(`/#/instructions/${id}/edit`)
    await page.getByLabel('Название').fill('Набрано и сразу ушли')
    // Задержка автосохранения ещё не прошла.
    await page.getByRole('link', { name: 'К инструкции' }).click()
    await expect(page.getByRole('heading', { level: 2, name: 'Версия 2' })).toBeVisible()
    await expect(leaveDialog(page)).toBeHidden()
    expect((await readStoredDraft(page, id))?.title).toBe('Набрано и сразу ушли')
  })

  test('«Новая инструкция» при несохранённых правках сначала спрашивает', async ({ page }) => {
    test.skip(test.info().project.name !== 'desktop', 'на смартфоне в редакторе нет кнопки «Новая»')
    await openEditorWithFailedSave(page, 'Не потерять')
    await page.getByRole('button', { name: 'Новая инструкция' }).click()
    await leaveDialog(page).getByRole('button', { name: 'Остаться' }).click()
    await expect(page.getByLabel('Название')).toHaveValue('Не потерять')
    await expect(page.getByRole('heading', { level: 1, name: 'Черновик версии 3' })).toBeVisible()
    // Новая запись не создана.
    await repairDraftWrites(page)
    await page.getByRole('button', { name: 'Повторить сохранение' }).click()
    await expect(saved(page)).toBeVisible()
    await page.getByRole('link', { name: 'Инструкции' }).first().click()
    await expect(page.getByRole('link', { name: 'Без названия' })).toHaveCount(0)
  })

  test('при конфликте вкладок уход тоже требует решения, повтор не предлагается', async ({ page, context }) => {
    const id = await loadDemo(page)
    const url = `/#/instructions/${id}/edit`
    await page.goto(url)
    const tabB = await openTab(context)
    await tabB.goto(url)
    await expect(stepFields(tabB)).toHaveCount(5)

    await breakDraftWrites(tabB)
    await tabB.getByLabel('Название').fill('Правка Б')
    await expect(saveFailed(tabB)).toBeVisible()
    await page.getByLabel('Название').fill('Правка А')
    await expect(saved(page)).toBeVisible()
    await expect(conflictAlert(tabB, 'Этот черновик изменили в другой вкладке')).toBeVisible()

    await tabB.getByRole('link', { name: 'К инструкции' }).click()
    const dialog = leaveDialog(tabB)
    await expect(dialog).toContainText('изменили в другой вкладке')
    await expect(dialog.getByRole('button', { name: 'Повторить сохранение' })).toHaveCount(0)
    await dialog.getByRole('button', { name: 'Остаться' }).click()
    await expect(tabB.getByLabel('Название')).toHaveValue('Правка Б')
    await expect(conflictAlert(tabB, 'Этот черновик изменили в другой вкладке')).toBeVisible()
  })
})

test.describe('R1-02: конфликт учитывает новые изменения', () => {
  test('«Загрузить текст из другой вкладки» берёт актуальную ревизию', async ({ page, context }) => {
    const id = await loadDemo(page)
    const url = `/#/instructions/${id}/edit`
    await page.goto(url)
    const tabB = await openTab(context)
    await tabB.goto(url)
    await expect(stepFields(tabB)).toHaveCount(5)

    await breakDraftWrites(tabB)
    await tabB.getByLabel('Название').fill('Локальная правка Б')
    await expect(saveFailed(tabB)).toBeVisible()

    await page.getByLabel('Название').fill('Первый текст А')
    await expect.poll(async () => (await readStoredDraft(page, id))?.title).toBe('Первый текст А')
    const alert = conflictAlert(tabB, 'Этот черновик изменили в другой вкладке')
    await expect(alert).toBeVisible()

    await page.getByLabel('Название').fill('Второй текст А')
    await expect.poll(async () => (await readStoredDraft(page, id))?.title).toBe('Второй текст А')

    await alert.getByRole('button', { name: 'Загрузить текст из другой вкладки' }).click()
    await expect(alert).toBeHidden()
    await expect(tabB.getByLabel('Название')).toHaveValue('Второй текст А')
    await expect(saved(tabB)).toBeVisible()
  })

  test('«Сохранить текст этой вкладки» после повторного изменения не затирает новый текст молча', async ({ page, context }) => {
    const id = await loadDemo(page)
    const url = `/#/instructions/${id}/edit`
    await page.goto(url)
    const tabB = await openTab(context)
    await tabB.goto(url)
    await expect(stepFields(tabB)).toHaveCount(5)

    await breakDraftWrites(tabB)
    await tabB.getByLabel('Название').fill('Текст Б')
    await expect(saveFailed(tabB)).toBeVisible()
    await page.getByLabel('Название').fill('Первый текст А')
    const alert = conflictAlert(tabB, 'Этот черновик изменили в другой вкладке')
    await expect(alert).toBeVisible()
    await page.getByLabel('Название').fill('Второй текст А')
    await expect.poll(async () => (await readStoredDraft(page, id))?.title).toBe('Второй текст А')

    // Предупреждение по-прежнему открыто и уже относится к новой ревизии: явный выбор записывает поверх неё.
    await repairDraftWrites(tabB)
    await alert.getByRole('button', { name: 'Сохранить текст этой вкладки' }).click()
    await expect(alert).toBeHidden()
    await expect(saved(tabB)).toBeVisible()
    await expect.poll(async () => (await readStoredDraft(page, id))?.title).toBe('Текст Б')
  })

  test('черновик опубликовали, затем удалили инструкцию: предложение сохранить как новую', async ({ page, context }) => {
    const id = await loadDemo(page)
    const url = `/#/instructions/${id}/edit`
    await page.goto(url)
    const tabB = await openTab(context)
    await tabB.goto(url)
    await expect(stepFields(tabB)).toHaveCount(5)

    await breakDraftWrites(tabB)
    await stepFields(tabB).nth(0).fill('Текст вкладки Б')
    await expect(saveFailed(tabB)).toBeVisible()

    await page.getByLabel('Название').fill('Версия 3 из А')
    await expect(saved(page)).toBeVisible()
    await publishButton(page).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Опубликовать версию 3' }).click()
    await expect(page.getByRole('heading', { level: 2, name: 'Версия 3' })).toBeVisible()
    await expect(conflictAlert(tabB, 'Черновик опубликовали или удалили в другой вкладке')).toBeVisible()

    await page.getByRole('button', { name: 'Удалить инструкцию' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Удалить навсегда' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Инструкции' })).toBeVisible()

    const gone = conflictAlert(tabB, 'Инструкцию удалили в другой вкладке')
    await expect(gone).toBeVisible()
    await gone.getByRole('button', { name: 'Сохранить как новую инструкцию' }).click()
    await expect(tabB.getByRole('heading', { level: 1, name: 'Новая инструкция' })).toBeVisible()
    await expect(stepFields(tabB).nth(0)).toHaveValue('Текст вкладки Б')
    await expect(tabB.getByText('Текст сохранён как новая инструкция.')).toBeVisible()
  })

  test('если «Продолжить» не удалось из-за удаления, сразу доступен рабочий путь', async ({ page, context }) => {
    const id = await loadDemo(page)
    const url = `/#/instructions/${id}/edit`
    await page.goto(url)
    const tabB = await openTab(context)
    await tabB.goto(url)
    await expect(stepFields(tabB)).toHaveCount(5)

    await page.getByLabel('Название').fill('Версия 3 из А')
    await expect(saved(page)).toBeVisible()
    await publishButton(page).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Опубликовать версию 3' }).click()
    await expect(page.getByRole('heading', { level: 2, name: 'Версия 3' })).toBeVisible()
    const alert = conflictAlert(tabB, 'Черновик опубликовали или удалили в другой вкладке')
    await expect(alert).toBeVisible()

    // Вкладка Б временно не может читать базу и не замечает удаление инструкции.
    await tabB.evaluate(() => {
      const w = window as unknown as { __originalGet?: IDBObjectStore['get'] }
      w.__originalGet = IDBObjectStore.prototype.get
      IDBObjectStore.prototype.get = function () {
        throw new DOMException('Simulated read failure', 'UnknownError')
      }
    })
    await page.getByRole('button', { name: 'Удалить инструкцию' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Удалить навсегда' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Инструкции' })).toBeVisible()
    await tabB.waitForTimeout(400)
    await expect(alert).toBeVisible()
    await tabB.evaluate(() => {
      const w = window as unknown as { __originalGet?: IDBObjectStore['get'] }
      if (w.__originalGet) IDBObjectStore.prototype.get = w.__originalGet
    })

    await alert.getByRole('button', { name: 'Продолжить с текстом с экрана' }).click()
    const gone = conflictAlert(tabB, 'Инструкцию удалили в другой вкладке')
    await expect(gone).toBeVisible()
    await expect(gone.getByText(/данные в другой вкладке снова изменились/)).toBeVisible()
    await gone.getByRole('button', { name: 'Сохранить как новую инструкцию' }).click()
    await expect(tabB.getByRole('heading', { level: 1, name: 'Новая инструкция' })).toBeVisible()
    // Своих правок у вкладки Б не было — она показывала текст, сохранённый вкладкой А перед публикацией.
    await expect(tabB.getByLabel('Название')).toHaveValue('Версия 3 из А')
  })
})

test.describe('R1-03: пустые инструкции не удаляются в фоне', () => {
  test('перезагрузка пустого редактора спустя два часа (Web Locks есть)', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('button', { name: 'Создать инструкцию' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Новая инструкция' })).toBeVisible()
    await page.addInitScript(TWO_HOURS_LATER)
    await page.reload()
    await expect(page.getByRole('heading', { level: 1, name: 'Новая инструкция' })).toBeVisible()
    await expect(page.getByText(/Не удалось открыть черновик|не найдена/)).toHaveCount(0)
    await page.getByLabel('Название').fill('Продолжаю после перерыва')
    await expect(saved(page)).toBeVisible()
  })

  test('без Web Locks: вторая вкладка спустя два часа не удаляет открытый пустой редактор', async ({ page, context }) => {
    await context.addInitScript(WITHOUT_WEB_LOCKS)
    await page.goto('/')
    await page.getByRole('button', { name: 'Создать инструкцию' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Новая инструкция' })).toBeVisible()

    const tabB = await openTab(context)
    await tabB.addInitScript(TWO_HOURS_LATER)
    await tabB.goto('/')
    await expect(tabB.getByRole('link', { name: 'Без названия' })).toBeVisible()
    await tabB.reload()
    await expect(tabB.getByRole('link', { name: 'Без названия' })).toBeVisible()

    await page.getByLabel('Название').fill('Пишу без Web Locks')
    await expect(saved(page)).toBeVisible()
    await expect(page.getByText(/удалили в другой вкладке|Не удалось сохранить/)).toHaveCount(0)
    await expect(tabB.getByRole('link', { name: 'Пишу без Web Locks' })).toBeVisible()
  })

  test('без Web Locks уход из пустого редактора ничего не удаляет', async ({ page, context }) => {
    await context.addInitScript(WITHOUT_WEB_LOCKS)
    await page.goto('/')
    await page.getByRole('button', { name: 'Создать инструкцию' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Новая инструкция' })).toBeVisible()
    await page.getByRole('link', { name: 'Инструкции' }).first().click()
    // Запись остаётся и видна — её можно открыть или удалить самостоятельно.
    await expect(page.getByRole('link', { name: 'Без названия' })).toBeVisible()
  })
})

test.describe('R1-04: ошибка сохранения не растягивает страницу', () => {
  for (const width of [320, 360, 375, 640, 768, 1024, 1440]) {
    test(`ширина ${width} px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      const id = await openEditorWithFailedSave(page, 'Название при сбое')

      expect(await horizontalOverflow(page), 'редактор с ошибкой').toBeLessThanOrEqual(0)
      // Заголовок читается: не сжат в узкий столбец.
      const heading = await page.getByRole('heading', { level: 1, name: 'Черновик версии 3' }).boundingBox()
      expect(heading?.width ?? 0).toBeGreaterThan(150)
      expect(heading?.height ?? Infinity).toBeLessThan(90)
      // Текст ошибки и кнопки повтора видны и не выходят за окно.
      await expect(saveFailed(page)).toBeVisible()
      const retries = page.getByRole('button', { name: /^Повторить/ }).filter({ visible: true })
      expect(await retries.count()).toBeGreaterThan(0)
      for (const box of await retries.evaluateAll((nodes) => nodes.map((n) => n.getBoundingClientRect().toJSON()))) {
        expect((box as DOMRect).right).toBeLessThanOrEqual(width)
        expect((box as DOMRect).left).toBeGreaterThanOrEqual(0)
      }

      // Страница инструкции с длинной кнопкой продолжения черновика.
      await repairDraftWrites(page)
      await page.getByRole('button', { name: 'Повторить сохранение' }).click()
      await expect(saved(page)).toBeVisible()
      await page.goto(`/#/instructions/${id}`)
      await expect(page.getByRole('link', { name: 'Продолжить черновик версии 3' })).toBeVisible()
      expect(await horizontalOverflow(page), 'страница инструкции').toBeLessThanOrEqual(0)
      const title = await page.getByRole('heading', { level: 1 }).boundingBox()
      expect(title?.height ?? Infinity).toBeLessThan(120)
    })
  }
})
