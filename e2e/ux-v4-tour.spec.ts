import { expect, test } from '@playwright/test'
import { checkConsole, openTab } from './helpers'
import {
  expectSpotlightOn,
  expectStage,
  instructionCount,
  nextButton,
  pausedNotice,
  STAGE_TARGETS,
  startTour,
  tourCard,
  tourDialog,
} from './tourHelpers'

/**
 * Этап 4: новый пользователь и интерактивное знакомство на вымышленном примере (spotlight).
 * Проверяется то, что видит человек: этапы на настоящих экранах, подсветка нужного элемента,
 * переходы, перезагрузка, уход на другой экран, удалённый пример, отсутствие дублей.
 */
checkConsole()

test('пустая библиотека объясняет продукт; пример не загружается сам', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Проверяйте инструкции на деле')
  await expect(page.getByRole('button', { name: 'Создать инструкцию' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Пройти знакомство' })).toBeVisible()
  await expect(page.getByText('3 минуты, на вымышленном примере')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Загрузить файл' }).first()).toBeVisible()
  await expect(tourDialog(page)).toHaveCount(0)
  await page.reload()
  expect(await instructionCount(page)).toBe(0)
})

test('знакомство проходит все 7 этапов по настоящим экранам примера и подсвечивает нужные элементы', async ({ page }) => {
  await startTour(page)
  // 1. Версия 1, шаг 3.
  await expect(page).toHaveURL(/#\/instructions\/[0-9a-f-]+\/v\/1$/)
  await expect(tourDialog(page)).toHaveAccessibleName('Почему это действие непонятно?')
  await expect(tourCard(page)).toContainText('Разделите банан на небольшие кусочки')
  await expectSpotlightOn(page, STAGE_TARGETS[1]!, 'этап 1')

  // 2. Итоги испытания версии 1: наблюдение по шагу 3, только для чтения.
  await nextButton(page).click()
  await expectStage(page, 2)
  await expect(page).toHaveURL(/#\/trials\//)
  await expectSpotlightOn(page, STAGE_TARGETS[2]!, 'этап 2')
  // Фокус остаётся в карточке — он не перехватывается заголовком новой страницы.
  await expect(nextButton(page)).toBeFocused()

  // 3–4. Замечания: сводка шага 3 версии 1 и задача редактору.
  await nextButton(page).click()
  await expectStage(page, 3)
  await expect(page).toHaveURL(/\/issues$/)
  await expect(tourCard(page)).toContainText('3 из 3')
  await expect(tourCard(page)).toContainText('не оценка людей')
  await expectSpotlightOn(page, STAGE_TARGETS[3]!, 'этап 3')
  await nextButton(page).click()
  await expectStage(page, 4)
  await expectSpotlightOn(page, STAGE_TARGETS[4]!, 'этап 4')

  // 5. Версия 2: уточнённая формулировка.
  await nextButton(page).click()
  await expectStage(page, 5)
  await expect(page).toHaveURL(/\/v\/2$/)
  await expect(tourCard(page)).toContainText('Нарежьте банан кружочками толщиной примерно 1 сантиметр')
  await expect(tourCard(page)).toContainText('добавлено изображение')
  await expectSpotlightOn(page, STAGE_TARGETS[5]!, 'этап 5')

  // 6. Сравнение с живыми числами и оговоркой.
  await nextButton(page).click()
  await expectStage(page, 6)
  await expect(page).toHaveURL(/\/compare\/1\/2$/)
  await expect(tourCard(page)).toContainText('3 из 3')
  await expect(tourCard(page)).toContainText('0 из 3')
  await expect(tourCard(page)).toContainText('вымышленные')
  await expect(tourCard(page)).toContainText('это наблюдения, а не доказательство')
  // Этап объясняет, что изменилось и что осталось прежним.
  await expect(tourCard(page)).toContainText('В версии 1 формулировка была менее конкретной')
  await expect(tourCard(page)).toContainText('Версия 1 и её наблюдения остались прежними')
  await expectSpotlightOn(page, STAGE_TARGETS[6]!, 'этап 6')

  // 7. Финал: кнопка создания инструкции; ничего не создаётся само.
  await nextButton(page).click()
  await expectStage(page, 7)
  await expect(page).toHaveURL(/#\/$/)
  await expect(nextButton(page)).toHaveCount(0)
  await expect(tourCard(page).getByRole('button', { name: 'Пропустить' })).toHaveCount(0)
  await expectSpotlightOn(page, STAGE_TARGETS[7]!, 'этап 7')
  await tourCard(page).getByRole('button', { name: 'Завершить' }).click()
  await expect(tourDialog(page)).toHaveCount(0)
  expect(await instructionCount(page)).toBe(1)
  // Фокус — на кнопке, о которой рассказывал последний этап.
  await expect(page.locator(':focus')).toHaveAttribute('data-tour', 'create-instruction')
})

test('«Назад», перезагрузка посреди знакомства и уход на другой экран — пауза без принудительного возврата', async ({ page }) => {
  await startTour(page)
  await nextButton(page).click()
  await expectStage(page, 2)
  await nextButton(page).click()
  await expectStage(page, 3)
  await tourCard(page).getByRole('button', { name: 'Назад' }).click()
  await expectStage(page, 2)
  await expect(page).toHaveURL(/#\/trials\//)

  await page.reload()
  await expectStage(page, 2)
  await expect(tourDialog(page)).toHaveAccessibleName('Как наставник отмечает затруднение')
  await expectSpotlightOn(page, STAGE_TARGETS[2]!, 'после перезагрузки')

  // Ушли на другой экран сами — затемнение снято, знакомство ждёт и не тянет обратно.
  await page.goto('/#/about')
  await expect(pausedNotice(page)).toBeVisible()
  await expect(pausedNotice(page)).toContainText('этап 2 из 7')
  await expect(tourDialog(page)).toHaveCount(0)
  await page.waitForTimeout(500)
  await expect(page).toHaveURL(/#\/about$/)
  await expect(page.getByRole('link', { name: 'Инструкции' }).first()).toBeEnabled()
  await pausedNotice(page).getByRole('button', { name: 'Продолжить' }).click()
  await expect(page).toHaveURL(/#\/trials\//)
  await expectStage(page, 2)
  await expect(pausedNotice(page)).toHaveCount(0)

  // «Назад» браузера — тоже уход: пауза, а не скачок обратно.
  await page.goBack()
  await expect(pausedNotice(page)).toBeVisible()
  await pausedNotice(page).getByRole('button', { name: 'Закончить' }).click()
  await expect(pausedNotice(page)).toHaveCount(0)
  await page.reload()
  await expect(pausedNotice(page)).toHaveCount(0)
  await expect(tourDialog(page)).toHaveCount(0)
})

test('«Пропустить» закрывает знакомство насовсем; повторный запуск не создаёт дублей', async ({ page }) => {
  await startTour(page)
  await tourCard(page).getByRole('button', { name: 'Пропустить' }).click()
  await expect(tourDialog(page)).toHaveCount(0)
  await expect(page.getByText('Знакомство закрыто')).toBeVisible()
  await page.reload()
  await expect(tourDialog(page)).toHaveCount(0)
  expect(await instructionCount(page)).toBe(1)

  await page.goto('/')
  await page.getByRole('button', { name: 'Пройти знакомство ещё раз' }).click()
  await expectStage(page, 1)
  expect(await instructionCount(page)).toBe(1)
  await tourCard(page).getByRole('button', { name: 'Пропустить' }).click()
  await page.goto('/#/about')
  await page.getByRole('button', { name: /Пройти знакомство/ }).click()
  await expectStage(page, 1)
  expect(await instructionCount(page)).toBe(1)
})

test('пример удалён в другой вкладке: знакомство объясняет и предлагает загрузить заново, свои данные не трогает', async ({
  page,
  context,
}) => {
  // Своя инструкция — она должна уцелеть.
  await page.goto('/')
  await page.getByRole('button', { name: 'Создать инструкцию' }).click()
  await page.getByRole('textbox', { name: /^Действие 1 из/ }).fill('Свой шаг.')
  await expect(page.getByText(/Сохранено в/).filter({ visible: true })).toBeVisible()
  await startTour(page)
  expect(await instructionCount(page)).toBe(2)

  const other = await openTab(context)
  await other.goto('/')
  // Во второй вкладке знакомство на паузе (другой экран) — библиотека доступна.
  await expect(pausedNotice(other)).toBeVisible()
  await other.getByRole('button', { name: 'Удалить пример' }).click()
  await other.getByRole('dialog').getByRole('button', { name: /Удалить/ }).click()
  await expect(other.getByText('Пример удалён')).toBeVisible()

  await expect(tourDialog(page)).toHaveAccessibleName('Пример не найден', { timeout: 10_000 })
  await expect(tourDialog(page)).toContainText('Ваши инструкции не затронуты')
  expect(await instructionCount(page)).toBe(1)
  await tourDialog(page).getByRole('button', { name: 'Загрузить пример заново' }).click()
  await expectStage(page, 1)
  await expectSpotlightOn(page, STAGE_TARGETS[1]!, 'после повторной загрузки')
  expect(await instructionCount(page)).toBe(2)
  await other.close()
})

test('клавиатура: фокус в карточке, Tab по кругу, Escape закрывает, фон недоступен', async ({ page }) => {
  await startTour(page)
  await expect(nextButton(page)).toBeFocused()
  await nextButton(page).click()
  await expectStage(page, 2)
  const order: string[] = []
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press('Tab')
    order.push(await page.evaluate(() => (document.activeElement?.closest('dialog[data-spotlight]') ? document.activeElement.textContent!.trim() : 'вне карточки')))
  }
  expect(order).not.toContain('вне карточки')
  // Все кнопки карточки достижимы (длинное пояснение на узком экране — ещё одна остановка для прокрутки).
  for (const name of ['Пропустить', 'Назад', 'Далее']) expect(order).toContain(name)
  const back: string[] = []
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press('Shift+Tab')
    back.push(await page.evaluate(() => (document.activeElement?.closest('dialog[data-spotlight]') ? 'в карточке' : 'вне карточки')))
  }
  expect(back).not.toContain('вне карточки')

  // Кнопки страницы под затемнением недоступны: ни программный фокус, ни нажатие.
  await page.evaluate(() => document.querySelector<HTMLElement>('main a[href], main button')?.focus())
  expect(await page.evaluate(() => !!document.activeElement?.closest('dialog[data-spotlight]'))).toBe(true)
  const url = page.url()
  const viewport = page.viewportSize()!
  await page.mouse.click(8, viewport.height / 2)
  await page.mouse.click(viewport.width - 8, 8)
  await expect(tourDialog(page)).toBeVisible()
  expect(page.url()).toBe(url)

  // Кнопки карточки — не меньше 44 px.
  for (const button of await tourCard(page).getByRole('button').all()) {
    expect((await button.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
  }

  await page.keyboard.press('Escape')
  await expect(tourDialog(page)).toHaveCount(0)
  await expect(page.getByText('Знакомство закрыто')).toBeVisible()
  // Фокус вернулся на страницу (кнопка запуска осталась на другом экране — на заголовок).
  await expect(page.locator('#page-title')).toBeFocused()
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('yasno-na-dele:tour')!).status)).toBe('done')
})

test('знакомство при reduced-motion и увеличенном тексте', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await page.addStyleTag({ content: 'html { font-size: 200% !important }' })
  await page.getByRole('button', { name: 'Пройти знакомство' }).click()
  await expectStage(page, 1)
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow).toBeLessThanOrEqual(0)
  await expect(nextButton(page)).toBeInViewport()
  // Без анимации: отверстие не «едет», слой появляется сразу.
  const motion = await page.evaluate(() => ({
    dialog: getComputedStyle(document.querySelector('dialog[data-spotlight]')!).animationName,
    hole: getComputedStyle(document.querySelector('[data-spotlight-hole]')!).transitionDuration,
  }))
  expect(motion.dialog).toBe('none')
  // Общее правило reduced-motion в приложении сводит длительность к 0,01 мс.
  expect(Number.parseFloat(motion.hole)).toBeLessThan(0.01)
  await nextButton(page).click()
  await expectStage(page, 2)
  await expect(nextButton(page)).toBeInViewport()
})

test('в примере не осталось испытаний: знакомство сразу объясняет это и восстанавливает пример только по нажатию', async ({ page }) => {
  // Своя инструкция — должна уцелеть.
  await page.goto('/')
  await page.getByRole('button', { name: 'Создать инструкцию' }).click()
  await page.getByRole('textbox', { name: /^Действие 1 из/ }).fill('Свой шаг.')
  await expect(page.getByText(/Сохранено в/).filter({ visible: true })).toBeVisible()
  await page.goto('/')
  await page.getByRole('button', { name: 'Пройти знакомство на примере' }).click()
  await expectStage(page, 1)
  await tourCard(page).getByRole('button', { name: 'Пропустить' }).click()

  // Испытания примера удалены (так бывает после ручной уборки или у примера из старой версии приложения).
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('yasno-na-dele')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const tx = open.result.transaction('sessions', 'readwrite')
          tx.objectStore('sessions').clear()
          tx.oncomplete = () => {
            open.result.close()
            resolve()
          }
        }
      }),
  )
  // Запись мимо приложения — перечитываем данные перезагрузкой.
  await page.goto('/')
  await page.reload()
  await page.getByRole('button', { name: 'Пройти знакомство ещё раз' }).click()
  // Сразу, без ожидания отсутствующих элементов на экранах замечаний.
  await expect(tourDialog(page)).toHaveAccessibleName('В примере не хватает испытаний', { timeout: 3000 })
  await expect(tourDialog(page)).toContainText('Ваши инструкции не затронуты')
  expect(await instructionCount(page)).toBe(2)

  await tourDialog(page).getByRole('button', { name: 'Восстановить пример' }).click()
  await expectStage(page, 1)
  await expectSpotlightOn(page, STAGE_TARGETS[1]!, 'после восстановления')
  expect(await instructionCount(page)).toBe(2)
  for (let n = 2; n <= 4; n++) {
    await nextButton(page).click()
    await expectStage(page, n)
    await expectSpotlightOn(page, STAGE_TARGETS[n]!, `этап ${n} после восстановления`)
  }
  await expect(tourCard(page).getByRole('status')).toHaveCount(0)
  await tourCard(page).getByRole('button', { name: 'Пропустить' }).click()
  await page.goto('/')
  await expect(page.getByText('Первое действие: «Свой шаг.»')).toBeVisible()
})
