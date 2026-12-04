/**
 * Геометрия spotlight-обучения: чистые функции без DOM — их проверяют модульные тесты.
 * Все координаты — в пикселях viewport (как у getBoundingClientRect).
 */

export type Rect = { top: number; left: number; width: number; height: number }
export type Viewport = {
  width: number
  height: number
  /** Безопасные поля: вырезы экрана, закреплённые панели. */
  insetTop?: number
  insetBottom?: number
}
/** Размер карточки. Ширину задаёт CSS (на телефоне — во весь экран с полями), здесь она уже измерена. */
export type Size = { width: number; height: number }
export type Placement = 'right' | 'left' | 'bottom' | 'top' | 'sheet-bottom' | 'sheet-top' | 'center' | 'fallback'
export type CardPosition = { top: number; left: number; placement: Placement; overlaps: boolean }

/** Ширина, начиная с которой карточка стоит рядом с элементом; уже — у края экрана. */
export const SIDE_PLACEMENT_MIN_WIDTH = 640
/** Отступ отверстия вокруг элемента. */
export const SPOTLIGHT_PADDING = 8
/** Расстояние от отверстия до карточки. */
export const GAP = 14
/** Поле между карточкой и краем экрана. */
export const EDGE = 12

const right = (r: Rect) => r.left + r.width
const bottom = (r: Rect) => r.top + r.height
const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), Math.max(min, max))

/** Отверстие: элемент с отступом вокруг. */
export function holeRect(target: Rect, padding = SPOTLIGHT_PADDING): Rect {
  return {
    top: target.top - padding,
    left: target.left - padding,
    width: target.width + padding * 2,
    height: target.height + padding * 2,
  }
}

export function overlapArea(a: Rect, b: Rect): number {
  const w = Math.min(right(a), right(b)) - Math.max(a.left, b.left)
  const h = Math.min(bottom(a), bottom(b)) - Math.max(a.top, b.top)
  return w > 0 && h > 0 ? w * h : 0
}

const isNarrow = (viewport: Viewport) => viewport.width < SIDE_PLACEMENT_MIN_WIDTH

function bounds(card: Size, viewport: Viewport) {
  const minTop = EDGE + (viewport.insetTop ?? 0)
  const maxTop = viewport.height - (viewport.insetBottom ?? 0) - EDGE - card.height
  return { minTop, maxTop }
}

/**
 * Где поставить карточку, чтобы она была рядом с элементом и не закрывала его.
 * Широкий экран: справа → слева → снизу → сверху → угол экрана с наименьшим перекрытием.
 * Узкий экран: у нижнего края, а если элемент внизу — у верхнего.
 * Без элемента — по центру.
 */
export function placeCard(target: Rect | null, card: Size, viewport: Viewport): CardPosition {
  const { minTop, maxTop } = bounds(card, viewport)
  const narrow = isNarrow(viewport)
  const centerLeft = (viewport.width - card.width) / 2
  if (!target) {
    const top = narrow ? maxTop : clamp((viewport.height - card.height) / 2, minTop, maxTop)
    return { top, left: centerLeft, placement: 'center', overlaps: false }
  }

  const hole = holeRect(target)
  const box = (top: number, left: number): Rect => ({ top, left, width: card.width, height: card.height })
  const pick = (placement: Placement, rect: Rect): CardPosition => ({
    top: rect.top,
    left: rect.left,
    placement,
    overlaps: overlapArea(rect, hole) > 0,
  })

  if (narrow) {
    const sheetBottom = box(maxTop, centerLeft)
    const sheetTop = box(minTop, centerLeft)
    if (overlapArea(sheetBottom, hole) === 0) return pick('sheet-bottom', sheetBottom)
    if (overlapArea(sheetTop, hole) === 0) return pick('sheet-top', sheetTop)
    // Элемент выше свободной части экрана: где перекрытие меньше, там и карточка.
    return overlapArea(sheetTop, hole) < overlapArea(sheetBottom, hole)
      ? pick('sheet-top', sheetTop)
      : pick('sheet-bottom', sheetBottom)
  }

  // Карточка помещается по высоте экрана (при крупном тексте на низком экране — нет).
  const fitsVertically = maxTop >= minTop
  const verticalCenter = clamp(target.top + target.height / 2 - card.height / 2, minTop, maxTop)
  const horizontalCenter = clamp(target.left + target.width / 2 - card.width / 2, EDGE, viewport.width - EDGE - card.width)
  const candidates: Array<[Placement, Rect, boolean]> = [
    ['right', box(verticalCenter, right(hole) + GAP), right(hole) + GAP + card.width <= viewport.width - EDGE],
    ['left', box(verticalCenter, hole.left - GAP - card.width), hole.left - GAP - card.width >= EDGE],
    ['bottom', box(bottom(hole) + GAP, horizontalCenter), bottom(hole) + GAP <= maxTop],
    ['top', box(hole.top - GAP - card.height, horizontalCenter), hole.top - GAP - card.height >= minTop],
  ]
  if (fitsVertically) {
    for (const [placement, rect, fits] of candidates) if (fits) return pick(placement, rect)
  }
  // Ничего не подошло (огромный элемент, низкий экран, крупный текст): угол экрана с наименьшим перекрытием.
  const corners: Rect[] = [
    box(maxTop, viewport.width - EDGE - card.width),
    box(minTop, viewport.width - EDGE - card.width),
    box(maxTop, EDGE),
    box(minTop, EDGE),
  ]
  const best = corners.reduce((a, b) => (overlapArea(b, hole) < overlapArea(a, hole) ? b : a))
  return pick('fallback', best)
}

/**
 * Если карточка всё же перекрывает отверстие (элемент выше свободной части экрана), отверстие
 * обрезается по краю карточки: видна та часть элемента, что не под карточкой; остальное — прокруткой.
 */
export function clipHole(hole: Rect, card: Rect): Rect {
  if (overlapArea(hole, card) === 0) return hole
  const cardBelow = card.top + card.height / 2 > hole.top + hole.height / 2
  const clipped = cardBelow
    ? { ...hole, height: card.top - GAP / 2 - hole.top }
    : { ...hole, top: bottom(card) + GAP / 2, height: bottom(hole) - (bottom(card) + GAP / 2) }
  return clipped.height >= 32 ? clipped : hole
}

/**
 * На сколько прокрутить страницу, чтобы элемент оказался в удобной области. null — не прокручивать:
 * элемент виден целиком, и карточку можно поставить, не закрыв его.
 * Если карточку некуда поставить сбоку, место под неё оставляется у нижнего края.
 * Элемент выше свободной области прижимается верхним краем к началу области.
 */
export function scrollDelta(target: Rect, card: Size, viewport: Viewport): number | null {
  const hole = holeRect(target)
  const insetTop = viewport.insetTop ?? 0
  const insetBottom = viewport.insetBottom ?? 0
  const visible = hole.top >= insetTop && bottom(hole) <= viewport.height - insetBottom
  const placed = placeCard(target, card, viewport)
  if (visible && !placed.overlaps && placed.placement !== 'fallback') return null
  const sideFits =
    !isNarrow(viewport) &&
    (right(hole) + GAP + card.width <= viewport.width - EDGE || hole.left - GAP - card.width >= EDGE)
  const regionTop = insetTop + EDGE + SPOTLIGHT_PADDING
  const regionBottom =
    viewport.height - insetBottom - EDGE - SPOTLIGHT_PADDING - (sideFits ? 0 : card.height + GAP)
  const free = regionBottom - regionTop
  const desiredTop = target.height <= free ? regionTop + (free - target.height) / 2 : regionTop
  const delta = target.top - desiredTop
  return Math.abs(delta) < 1 ? null : delta
}

export function sameRect(a: Rect | null, b: Rect | null, tolerance = 0.5): boolean {
  if (!a || !b) return a === b
  return (
    Math.abs(a.top - b.top) <= tolerance &&
    Math.abs(a.left - b.left) <= tolerance &&
    Math.abs(a.width - b.width) <= tolerance &&
    Math.abs(a.height - b.height) <= tolerance
  )
}
