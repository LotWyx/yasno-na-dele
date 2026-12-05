import { mkdir } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { checkConsole } from './helpers'
import {
  expectCardInViewport,
  expectSpotlightOn,
  expectStage,
  nextButton,
  spotlightGeometry,
  STAGE_TARGETS,
  startTour,
  TOUR_TOTAL,
  tourCard,
  tourDialog,
} from './tourHelpers'

/**
 * Spotlight-знакомство: геометрия подсветки и карточки на целевых размерах экрана, слежение за
 * прокруткой и изменением размеров, отсутствующий элемент, доступность. Автотесты не заменяют
 * проверку с экранным диктором и на реальных телефонах.
 */
checkConsole()

const desktopOnly = () => test.skip(test.info().project.name !== 'desktop', 'размер экрана задаётся внутри теста')

const VIEWPORTS = [
  { width: 320, height: 700 },
  { width: 375, height: 812 },
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1440, height: 900 },
] as const

for (const viewport of VIEWPORTS) {
  test(`${viewport.width}×${viewport.height}: на каждом этапе подсвечен нужный элемент, карточка рядом и не закрывает его`, async ({ page }) => {
    desktopOnly()
    test.setTimeout(60_000)
    await page.setViewportSize(viewport)
    await startTour(page)
    for (let n = 1; n <= TOUR_TOTAL; n++) {
      if (n > 1) {
        await nextButton(page).click()
        await expectStage(page, n)
      }
      const g = await expectSpotlightOn(page, STAGE_TARGETS[n]!, `${viewport.width}: этап ${n}`)
      if (viewport.width < 640) {
        // Телефон: карточка во всю ширину с полями, у верхнего или нижнего края, не выше ~45 % экрана.
        expect(g.card.width).toBeGreaterThanOrEqual(viewport.width - 24 - 1)
        const atEdge = g.card.top <= 13 || g.viewport.height - g.card.bottom <= 13
        expect(atEdge, `этап ${n}: у края экрана`).toBe(true)
        expect(g.card.height / g.viewport.height, `этап ${n}: высота карточки`).toBeLessThanOrEqual(0.46)
      } else {
        // Широкий экран: компактная карточка 300–360 px, рядом с элементом.
        expect(g.card.width).toBeGreaterThanOrEqual(300)
        expect(g.card.width).toBeLessThanOrEqual(360)
        const gapX = Math.max(g.card.left - g.hole!.right, g.hole!.left - g.card.right, 0)
        const gapY = Math.max(g.card.top - g.hole!.bottom, g.hole!.top - g.card.bottom, 0)
        expect(Math.min(gapX + gapY, 200), `этап ${n}: карточка рядом с подсветкой`).toBeLessThanOrEqual(40)
      }
    }
  })
}

/**
 * Запись каждого кадра: где карточка и видна ли она. Видимая карточка бывает только в двух местах —
 * там, где стояла на прежнем этапе, или там, где встанет на новом; ни в углу, ни «в пути».
 */
async function recordCardFrames(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __frames: Array<{ x: number; y: number; opacity: number; step: string | null }>; __recording: boolean }
    w.__frames = []
    w.__recording = true
    const tick = () => {
      if (!w.__recording) return
      const card = document.querySelector('[data-tour-card]')
      if (card) {
        const r = card.getBoundingClientRect()
        w.__frames.push({
          x: Math.round(r.left),
          y: Math.round(r.top),
          opacity: Number(getComputedStyle(card).opacity),
          step: document.querySelector('dialog[data-spotlight]')?.getAttribute('data-tour-step') ?? null,
        })
      }
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
  return async () =>
    page.evaluate(() => {
      const w = window as unknown as { __frames: Array<{ x: number; y: number; opacity: number; step: string | null }>; __recording: boolean }
      w.__recording = false
      return w.__frames
    })
}

for (const viewport of [{ width: 1440, height: 900 }, { width: 375, height: 812 }]) {
  test(`${viewport.width}: при переходе между этапами карточка не мелькает в углу и «в пути»`, async ({ page }) => {
    desktopOnly()
    test.setTimeout(60_000)
    await page.setViewportSize(viewport)
    await startTour(page)
    for (let n = 2; n <= TOUR_TOTAL; n++) {
      await page.waitForTimeout(300)
      const before = await page.locator('[data-tour-card]').boundingBox()
      const stop = await recordCardFrames(page)
      await nextButton(page).click()
      await expectStage(page, n)
      await expectSpotlightOn(page, STAGE_TARGETS[n]!, `этап ${n}`)
      await page.waitForTimeout(250)
      const after = (await page.locator('[data-tour-card]').boundingBox())!
      const frames = await stop()
      const near = (f: { x: number; y: number }, b: { x: number; y: number }) => Math.abs(f.x - b.x) <= 1 && Math.abs(f.y - b.y) <= 1
      const stray = frames.filter((f) => f.opacity > 0.01 && !near(f, before!) && !near(f, after))
      expect(stray, `этап ${n}: видимая карточка вне прежнего и нового места`).toEqual([])
      expect(frames.length, `этап ${n}: кадры записаны`).toBeGreaterThan(3)
    }
  })
}

test('при прокрутке и изменении размера окна подсветка следует за элементом', async ({ page }) => {
  desktopOnly()
  await page.setViewportSize({ width: 1440, height: 900 })
  await startTour(page)
  const before = await expectSpotlightOn(page, STAGE_TARGETS[1]!, 'до прокрутки')
  await page.mouse.wheel(0, 160)
  await expect.poll(async () => Math.round((await spotlightGeometry(page, STAGE_TARGETS[1]!)).hole!.top)).toBeLessThan(
    Math.round(before.hole!.top) - 100,
  )
  // Прокрутили, а элемент по-прежнему обрамлён (отверстие не осталось на старом месте).
  const scrolled = await spotlightGeometry(page, STAGE_TARGETS[1]!)
  expect(Math.abs(scrolled.hole!.top - (scrolled.target!.top - 8))).toBeLessThanOrEqual(1)

  await nextButton(page).click()
  await nextButton(page).click()
  await expectStage(page, 3)
  await expectSpotlightOn(page, STAGE_TARGETS[3]!, '1440')
  for (const size of [{ width: 768, height: 1024 }, { width: 375, height: 812 }, { width: 1200, height: 700 }]) {
    await page.setViewportSize(size)
    await expect
      .poll(async () => {
        const g = await spotlightGeometry(page, STAGE_TARGETS[3]!)
        return g.viewport.width === size.width && g.hole !== null && Math.abs(g.hole.left - (g.target!.left - 8)) <= 1
      })
      .toBe(true)
    await expectSpotlightOn(page, STAGE_TARGETS[3]!, `после изменения размера до ${size.width}`)
  }
})

test('элемент этапа не появился: понятная карточка с «Повторить», можно идти дальше или закончить', async ({ page }) => {
  test.setTimeout(45_000)
  // Имитация: строка сравнения на экране есть, но без метки цели (например, страница не догрузилась).
  await page.addInitScript(() => {
    const strip = () =>
      document.querySelectorAll('[data-tour="comparison-step"]').forEach((el) => el.removeAttribute('data-tour'))
    new MutationObserver(strip).observe(document, { childList: true, subtree: true })
  })
  await startTour(page)
  for (let n = 2; n <= 6; n++) {
    await nextButton(page).click()
    await expectStage(page, n)
  }
  const notice = tourCard(page).getByRole('status')
  await expect(notice).toContainText('Не удалось найти этот элемент', { timeout: 10_000 })
  const g = await spotlightGeometry(page, null)
  expect(g.hole).toBeNull()
  expectCardInViewport(g, 'без цели')
  await expect(tourCard(page)).toContainText('это наблюдения, а не доказательство')
  await notice.getByRole('button', { name: 'Повторить' }).click()
  await expect(notice).toContainText('Не удалось найти этот элемент', { timeout: 10_000 })
  if (process.env.SPOTLIGHT_SHOTS_DIR && test.info().project.name === 'desktop') {
    await page.screenshot({ path: `${process.env.SPOTLIGHT_SHOTS_DIR}/11-desktop-missing-target.png` })
  }
  await nextButton(page).click()
  await expectStage(page, 7)
  await tourCard(page).getByRole('button', { name: 'Завершить' }).click()
  await expect(tourDialog(page)).toHaveCount(0)
})

test('доступность: имя и описание диалога, объявление этапа, контраст текста карточки', async ({ page }) => {
  await startTour(page)
  const dialog = tourDialog(page)
  await expect(dialog).toHaveAccessibleName('Почему это действие непонятно?')
  await expect(dialog).toHaveAccessibleDescription(/звучит просто/)
  await expect(dialog.locator('[aria-live="polite"]')).toHaveText('Этап 1 из 7. Почему это действие непонятно?')
  await nextButton(page).click()
  await expectStage(page, 2)
  await expect(dialog.locator('[aria-live="polite"]')).toHaveText('Этап 2 из 7. Как наставник отмечает затруднение')
  // Подсвеченный элемент — в странице один раз: копий для экранного диктора нет.
  expect(await page.locator(STAGE_TARGETS[2]!).count()).toBe(1)
  expect(await dialog.locator('[data-tour]').count()).toBe(0)

  const ratios = await page.evaluate(() => {
    const rgb = (value: string) => value.match(/[\d.]+/g)!.slice(0, 3).map(Number)
    const lum = ([r, g, b]: number[]) => {
      const c = [r, g, b].map((v) => {
        const s = v! / 255
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
      })
      return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!
    }
    const contrast = (a: number[], b: number[]) => {
      const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p)
      return (x! + 0.05) / (y! + 0.05)
    }
    const card = document.querySelector('[data-tour-card]')!
    const background = rgb(getComputedStyle(card).backgroundColor)
    const pick = (el: Element) => contrast(rgb(getComputedStyle(el).color), background)
    return {
      title: pick(card.querySelector('h2')!),
      body: pick(card.querySelector('[id] > p') ?? card.querySelector('p:last-of-type')!),
      progress: pick(card.querySelector('p')!),
      skip: pick([...card.querySelectorAll('button')].find((b) => b.textContent?.includes('Пропустить'))!),
    }
  })
  for (const [name, ratio] of Object.entries(ratios)) expect(ratio, name).toBeGreaterThanOrEqual(4.5)
})

/**
 * Снимки для отчёта: SPOTLIGHT_SHOTS_DIR=/путь npx playwright test e2e/spotlight-tour.spec.ts --project desktop
 */
test('снимки spotlight-знакомства', async ({ page }) => {
  const dir = process.env.SPOTLIGHT_SHOTS_DIR
  test.skip(!dir || test.info().project.name !== 'desktop', 'снимки не запрошены')
  test.setTimeout(90_000)
  await mkdir(dir!, { recursive: true })
  const shot = async (name: string) => {
    await page.waitForTimeout(350)
    await page.screenshot({ path: `${dir}/${name}.png` })
  }
  const walk = async (n: number) => {
    await nextButton(page).click()
    await expectStage(page, n)
    await expectSpotlightOn(page, STAGE_TARGETS[n]!)
  }

  await page.setViewportSize({ width: 1440, height: 900 })
  await startTour(page)
  await expectSpotlightOn(page, STAGE_TARGETS[1]!)
  await shot('01-desktop-1-original-step')
  const names = ['', '', '02-desktop-2-trial-observation', '03-desktop-3-issue-card', '04-desktop-4-issue-task', '05-desktop-5-updated-step', '06-desktop-6-comparison', '07-desktop-7-finish']
  for (let n = 2; n <= 7; n++) {
    await walk(n)
    await shot(names[n]!)
  }
  await tourCard(page).getByRole('button', { name: 'Завершить' }).click()

  await mobileShots(page, shot)

  // Крупный текст (200 %) на телефоне.
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('/')
  await page.addStyleTag({ content: 'html { font-size: 200% !important }' })
  await page.getByRole('button', { name: /Пройти знакомство/ }).first().click()
  await expectStage(page, 1)
  await expectSpotlightOn(page, STAGE_TARGETS[1]!)
  await shot('12-mobile-375-text-200')
  await tourCard(page).getByRole('button', { name: 'Пропустить' }).click()
})

async function mobileShots(page: Page, shot: (name: string) => Promise<void>) {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('/')
  await page.getByRole('button', { name: /Пройти знакомство/ }).first().click()
  await expectStage(page, 1)
  await expectSpotlightOn(page, STAGE_TARGETS[1]!)
  await shot('08-mobile-375-1-original-step')
  for (let n = 2; n <= 6; n++) {
    await nextButton(page).click()
    await expectStage(page, n)
    await expectSpotlightOn(page, STAGE_TARGETS[n]!)
    if (n === 3) await shot('09-mobile-375-3-issue-card')
    if (n === 6) await shot('10-mobile-375-6-comparison')
  }
  await tourCard(page).getByRole('button', { name: 'Пропустить' }).click()
  await expect(tourDialog(page)).toHaveCount(0)
}
