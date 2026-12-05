import { expect, type Page } from '@playwright/test'

/** Помощники для spotlight-знакомства: этапы, цели и геометрия подсветки. */

export const TOUR_TOTAL = 7

export const tourDialog = (page: Page) => page.locator('dialog[data-spotlight]')
/** Карточка, положение которой уже рассчитано (видима). */
export const tourCard = (page: Page) => page.locator('dialog[data-spotlight] [data-tour-card][aria-busy="false"]')
export const nextButton = (page: Page) => tourCard(page).getByRole('button', { name: 'Далее' })
export const pausedNotice = (page: Page) => page.getByRole('region', { name: 'Знакомство на паузе' })

export async function expectStage(page: Page, n: number) {
  await expect(tourDialog(page)).toHaveAttribute('data-tour-step', String(n), { timeout: 10_000 })
  await expect(tourCard(page).getByText(`Этап ${n} из ${TOUR_TOTAL}`)).toBeVisible({ timeout: 10_000 })
}

export async function startTour(page: Page) {
  await page.goto('/')
  await page.getByRole('button', { name: 'Пройти знакомство' }).first().click()
  await expectStage(page, 1)
}

/**
 * Какой элемент примера должен быть подсвечен на каждом этапе — по устойчивым атрибутам data-tour
 * и номеру шага 3 (а не по классам оформления).
 */
export const STAGE_TARGETS: Record<number, string> = {
  1: '[data-tour="version-step"][data-step-number="3"]',
  2: '[data-tour="trial-observation"][data-step-number="3"]',
  3: '[data-tour="issue-card"][data-version-number="1"][data-step-number="3"] [data-tour="issue-evidence"]',
  4: '[data-tour="issue-card"][data-version-number="1"][data-step-number="3"] [data-tour="issue-task"]',
  5: '[data-tour="version-step"][data-step-number="3"]',
  6: '[data-tour="comparison-step"][data-step-number="3"]',
  7: 'main [data-tour="create-instruction"]',
}

type Box = { top: number; left: number; right: number; bottom: number; width: number; height: number }
export type SpotlightGeometry = {
  hole: Box | null
  card: Box
  target: Box | null
  viewport: { width: number; height: number }
  overflow: number
  /** Самый верхний элемент в центре карточки — сама карточка (её ничто не перекрывает). */
  cardOnTop: boolean
}

export function spotlightGeometry(page: Page, selector: string | null): Promise<SpotlightGeometry> {
  return page.evaluate((sel) => {
    const box = (el: Element | null) => {
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { top: r.top, left: r.left, right: r.right, bottom: r.bottom, width: r.width, height: r.height }
    }
    const target = sel
      ? [...document.querySelectorAll(sel)].find((el) => {
          const r = el.getBoundingClientRect()
          return r.width > 0 && r.height > 0
        }) ?? null
      : null
    const cardElement = document.querySelector('[data-tour-card]')!
    const card = box(cardElement)!
    const center = document.elementFromPoint(card.left + card.width / 2, card.top + card.height / 2)
    return {
      hole: box(document.querySelector('[data-spotlight-hole]')),
      card,
      target: box(target),
      viewport: { width: document.documentElement.clientWidth, height: window.innerHeight },
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      cardOnTop: center !== null && cardElement.contains(center),
    }
  }, selector)
}

const overlap = (a: Box, b: Box) =>
  Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) *
  Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top))

/**
 * Подсветка именно на этом элементе: отверстие обрамляет элемент (не больше него с отступом),
 * охватывает его по ширине и видимую часть по высоте; карточка не закрывает отверстие и вся в экране.
 */
export async function expectSpotlightOn(page: Page, selector: string, label = selector) {
  // Положение устанавливается после прокрутки, а на той же странице отверстие плавно переезжает —
  // ждём, пока оно встанет на элемент (по горизонтали оно всегда охватывает элемент целиком).
  await expect
    .poll(
      async () => {
        const g = await spotlightGeometry(page, selector)
        return g.hole !== null && g.target !== null && Math.abs(g.hole.left - (g.target.left - 8)) <= 1.5
      },
      { message: `${label}: отверстие на элементе`, timeout: 8000 },
    )
    .toBe(true)
  const g = await spotlightGeometry(page, selector)
  const hole = g.hole!
  const target = g.target!
  const slack = 12
  expect(hole.left, `${label}: левый край`).toBeGreaterThanOrEqual(target.left - slack)
  expect(hole.right, `${label}: правый край`).toBeLessThanOrEqual(target.right + slack)
  expect(hole.left, `${label}: охват слева`).toBeLessThanOrEqual(target.left)
  expect(hole.right, `${label}: охват справа`).toBeGreaterThanOrEqual(target.right)
  expect(hole.top, `${label}: верх`).toBeGreaterThanOrEqual(target.top - slack)
  expect(hole.bottom, `${label}: низ`).toBeLessThanOrEqual(target.bottom + slack)
  // Целиком или (если элемент выше свободной части экрана) хотя бы заметная его часть.
  expect(hole.height, `${label}: видимая часть`).toBeGreaterThanOrEqual(Math.min(target.height, 100))
  expect(overlap(hole, g.card), `${label}: карточка не закрывает отверстие`).toBe(0)
  expectCardInViewport(g, label)
  return g
}

export function expectCardInViewport(g: SpotlightGeometry, label: string) {
  expect(g.card.left, `${label}: карточка слева в экране`).toBeGreaterThanOrEqual(0)
  expect(g.card.top, `${label}: карточка сверху в экране`).toBeGreaterThanOrEqual(0)
  expect(g.card.right, `${label}: карточка справа в экране`).toBeLessThanOrEqual(g.viewport.width + 0.5)
  expect(g.card.bottom, `${label}: карточка снизу в экране`).toBeLessThanOrEqual(g.viewport.height + 0.5)
  expect(g.overflow, `${label}: нет горизонтальной прокрутки`).toBeLessThanOrEqual(0)
  expect(g.cardOnTop, `${label}: карточку ничто не перекрывает`).toBe(true)
}

export async function instructionCount(page: Page) {
  return page.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const open = indexedDB.open('yasno-na-dele')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const request = open.result.transaction('instructions').objectStore('instructions').count()
          request.onsuccess = () => {
            resolve(request.result)
            open.result.close()
          }
        }
      }),
  )
}
