import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { checkConsole, createPublished, loadDemo, runTrial, saved, stepFields } from './helpers'

/**
 * Работа без сети. Сервис-воркер есть только в production-сборке, поэтому набор запускается
 * против `vite preview`: PWA_E2E=1 BASE_URL=http://localhost:5301 npx playwright test e2e/pwa.spec.ts
 * На dev-сервере набор пропускается.
 */

checkConsole()
test.skip(!process.env.PWA_E2E, 'нужна production-сборка: PWA_E2E=1 и BASE_URL на vite preview')
test.skip(({ isMobile }) => isMobile, 'офлайн-сценарий проверяется в настольном профиле')
// Изменение dist/sw.js в тесте обновления не должно пересекаться с другими тестами набора.
test.describe.configure({ mode: 'serial' })

/** Ждёт, пока воркер установлен и управляет страницей — только после этого обещан офлайн. */
async function waitControlled(page: Page) {
  await page.evaluate(() => navigator.serviceWorker.ready)
  if (!(await page.evaluate(() => Boolean(navigator.serviceWorker.controller)))) await page.reload()
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true)
}

async function sessionsCount(page: Page) {
  return page.evaluate(
    () =>
      new Promise<number>((done) => {
        const open = indexedDB.open('yasno-na-dele')
        open.onsuccess = () => {
          const req = open.result.transaction('sessions').objectStore('sessions').count()
          req.onsuccess = () => {
            open.result.close()
            done(req.result)
          }
        }
      }),
  )
}

test('после первой загрузки: офлайн открыть инструкцию, провести и завершить испытание, данные сохраняются', async ({
  page,
  context,
}) => {
  // 1–2. Онлайн: первая загрузка, создание и публикация инструкции.
  const id = await createPublished(page, 'Чай без сети', ['Налейте воду в чайник.', 'Включите чайник.', 'Положите пакетик.'])
  // 3. Приложение сохранено на устройстве.
  await waitControlled(page)
  await page.goto('/#/data')
  await expect(page.locator('[data-offline-status="ready"]')).toContainText('откроется без интернета')

  // 4–5. Сеть пропала, страница перезагружается — приложение открывается из кэша.
  await context.setOffline(true)
  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: 'Данные и резервные копии' })).toBeVisible()
  await expect(page.locator('[data-offline-status]')).toContainText('Сейчас нет подключения к сети')

  // 6. Инструкция открывается без сети (ленивые страницы тоже из кэша).
  await page.goto(`/#/instructions/${id}`)
  await expect(page.getByRole('heading', { level: 1, name: 'Чай без сети' })).toBeVisible()

  // 7–8. Испытание проводится и завершается офлайн.
  await runTrial(page, 1, ['Самостоятельно', 'С помощью', 'Самостоятельно'], { 1: { reasons: ['Не найден предмет'] } })

  // 9. Незавершённое испытание тоже начинается офлайн и переживает перезагрузку.
  await page.goto(`/#/instructions/${id}`)
  await page.getByRole('button', { name: 'Начать испытание версии 1' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Действие 1 из 3' })).toBeVisible()
  await page.locator('label', { has: page.getByRole('radio', { name: 'С подсказкой', exact: true }) }).click()
  await expect(saved(page)).toBeVisible()

  // 10. Перезагрузка без сети: результаты на месте.
  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: 'Действие 1 из 3' })).toBeVisible()
  await expect(page.getByRole('radio', { name: 'С подсказкой', exact: true })).toBeChecked()
  await page.goto(`/#/instructions/${id}/issues`)
  await expect(page.getByText('Затруднение в 1 из 1 испытания, где действие отмечено').first()).toBeVisible()
  expect(await sessionsCount(page)).toBe(2)

  // 11–12. Сеть вернулась — ничего не затёрто и не задублировано.
  await context.setOffline(false)
  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: 'Замечания по действиям' })).toBeVisible()
  expect(await sessionsCount(page)).toBe(2)

  // 13. Внешних запросов приложение не делает.
  const origins = new Set<string>()
  page.on('request', (r) => origins.add(new URL(r.url()).origin))
  await page.goto('/#/data')
  await expect(page.getByRole('heading', { level: 1, name: 'Данные и резервные копии' })).toBeVisible()
  const own = new URL(page.url()).origin
  expect([...origins].filter((o) => o !== own && !o.startsWith('data:') && !o.startsWith('blob:'))).toEqual([])
})

test('без сети: пример с изображением открывается, изображение шага показывается и увеличивается', async ({ page, context }) => {
  await page.goto('/')
  await waitControlled(page)
  // Сеть пропала до загрузки примера: иллюстрация встроена в сборку и берётся из кэша.
  await context.setOffline(true)
  await page.reload()
  const id = await loadDemo(page)
  await page.goto(`/#/instructions/${id}/v/2`)
  const image = page.getByRole('img', { name: /кружочки банана на разделочной доске/ })
  await expect(image).toBeVisible()
  expect(await image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1200)
  await page.getByRole('button', { name: /Увеличить изображение к действию 3/ }).click()
  await expect(page.getByRole('dialog', { name: 'Изображение к действию 3' })).toBeVisible()
  await page.keyboard.press('Escape')
  // Испытание версии 2 без сети: изображение на экране шага.
  await page.goto(`/#/instructions/${id}/v/2`)
  await page.getByRole('button', { name: 'Начать испытание версии 2' }).click()
  for (let i = 0; i < 2; i += 1) await page.getByRole('button', { name: 'Дальше' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Действие 3 из 5' })).toBeVisible()
  await expect(page.getByRole('img', { name: /кружочки банана на разделочной доске/ })).toBeVisible()
  await context.setOffline(false)
})

test('новая версия ждёт «Обновить» и не перезагружает страницу сама; перед обновлением черновик сохраняется', async ({
  page,
}) => {
  const id = await createPublished(page, 'Обновление', ['Первый шаг.', 'Второй шаг.'])
  await waitControlled(page)

  // Новая сборка: меняется содержимое sw.js.
  const swPath = resolve(process.env.PWA_DIST ?? 'dist', 'sw.js')
  const original = await readFile(swPath, 'utf8')
  try {
    await writeFile(swPath, `${original}\n// e2e: новая версия ${Date.now()}\n`)

    await page.goto(`/#/instructions/${id}/edit`)
    await expect(stepFields(page)).toHaveCount(2)
    // Метка в памяти страницы пропадёт только при перезагрузке.
    await page.evaluate(() => ((window as unknown as { __marker: number }).__marker = 1))
    await page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r?.update()))

    const notice = page.locator('[data-app-update]')
    await expect(notice).toContainText('Доступна новая версия приложения')
    // Страница не перезагрузилась сама.
    await page.waitForTimeout(800)
    expect(await page.evaluate(() => (window as unknown as { __marker?: number }).__marker)).toBe(1)

    // Ввод и сразу «Обновить»: черновик сохраняется до перезагрузки.
    await stepFields(page).nth(1).fill('Второй шаг, исправленный перед обновлением.')
    await Promise.all([page.waitForEvent('load'), notice.getByRole('button', { name: 'Обновить' }).click()])
    await expect(stepFields(page).nth(1)).toHaveValue('Второй шаг, исправленный перед обновлением.')
    expect(await page.evaluate(() => (window as unknown as { __marker?: number }).__marker)).toBeUndefined()
    await expect(page.locator('[data-app-update]')).toHaveCount(0)
  } finally {
    await writeFile(swPath, original)
  }
})
