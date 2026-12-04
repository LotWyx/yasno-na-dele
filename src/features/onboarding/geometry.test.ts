import { describe, expect, it } from 'vitest'
import { clipHole, EDGE, GAP, holeRect, overlapArea, placeCard, scrollDelta, SPOTLIGHT_PADDING, type Rect } from './geometry'

const desktop = { width: 1440, height: 900 }
const phone = { width: 375, height: 812 }
const card = { width: 340, height: 220 }
const phoneCard = { width: 375 - 2 * EDGE, height: 300 }
const cardRect = (pos: { top: number; left: number }, size = card): Rect => ({ ...pos, ...size })
const inside = (r: Rect, v: { width: number; height: number }) =>
  r.top >= 0 && r.left >= 0 && r.top + r.height <= v.height && r.left + r.width <= v.width

describe('расположение карточки на широком экране', () => {
  it('справа от элемента, если там есть место, и по высоте — напротив элемента', () => {
    const target = { top: 300, left: 200, width: 600, height: 80 }
    const pos = placeCard(target, card, desktop)
    expect(pos.placement).toBe('right')
    expect(pos.left).toBe(200 + 600 + SPOTLIGHT_PADDING + GAP)
    expect(pos.overlaps).toBe(false)
    expect(inside(cardRect(pos), desktop)).toBe(true)
  })

  it('слева, если справа нет места; снизу, если по горизонтали не помещается; сверху — если и снизу нет', () => {
    expect(placeCard({ top: 300, left: 900, width: 480, height: 80 }, card, desktop).placement).toBe('left')
    const wide = { top: 200, left: 40, width: 1360, height: 160 }
    const below = placeCard(wide, card, desktop)
    expect(below.placement).toBe('bottom')
    expect(below.top).toBe(200 + 160 + SPOTLIGHT_PADDING + GAP)
    expect(placeCard({ ...wide, top: 560 }, card, desktop).placement).toBe('top')
  })

  it('огромный элемент: угол экрана с наименьшим перекрытием, карточка внутри экрана', () => {
    const huge = { top: 20, left: 20, width: 1400, height: 860 }
    const pos = placeCard(huge, card, desktop)
    expect(pos.placement).toBe('fallback')
    expect(inside(cardRect(pos), desktop)).toBe(true)
  })

  it('без элемента — по центру', () => {
    const pos = placeCard(null, card, desktop)
    expect(pos.placement).toBe('center')
    expect(pos.left).toBe((1440 - 340) / 2)
  })
})

describe('расположение карточки на телефоне', () => {
  it('у нижнего края, с учётом безопасной области; если элемент внизу — у верхнего', () => {
    const top = placeCard({ top: 120, left: 16, width: 343, height: 90 }, phoneCard, { ...phone, insetBottom: 34 })
    expect(top.placement).toBe('sheet-bottom')
    expect(top.top + phoneCard.height).toBe(812 - 34 - EDGE)
    const low = placeCard({ top: 640, left: 16, width: 343, height: 90 }, phoneCard, phone)
    expect(low.placement).toBe('sheet-top')
    expect(low.overlaps).toBe(false)
  })

  it('элемент выше свободной части: отверстие обрезается по краю карточки, а не прячется под ней', () => {
    const tall = { top: 40, left: 16, width: 343, height: 700 }
    const pos = placeCard(tall, phoneCard, phone)
    expect(pos.overlaps).toBe(true)
    const clipped = clipHole(holeRect(tall), cardRect(pos, phoneCard))
    expect(overlapArea(clipped, cardRect(pos, phoneCard))).toBe(0)
    expect(clipped.height).toBeGreaterThan(200)
  })
})

describe('прокрутка к элементу', () => {
  it('не прокручивает, если элемент виден и карточка его не закрывает', () => {
    expect(scrollDelta({ top: 300, left: 200, width: 600, height: 80 }, card, desktop)).toBeNull()
  })

  it('элемент ниже экрана — к середине; на телефоне — к середине области над карточкой', () => {
    const delta = scrollDelta({ top: 1500, left: 200, width: 600, height: 80 }, card, desktop)!
    expect(1500 - delta + 40).toBeCloseTo(450, 0)
    const phoneDelta = scrollDelta({ top: 1500, left: 16, width: 343, height: 80 }, phoneCard, phone)!
    const topAfter = 1500 - phoneDelta
    expect(topAfter + 80 + SPOTLIGHT_PADDING).toBeLessThanOrEqual(812 - EDGE - phoneCard.height - GAP)
    expect(topAfter).toBeGreaterThan(EDGE)
  })

  it('элемент выше свободной области — верхним краем к началу области', () => {
    const delta = scrollDelta({ top: 900, left: 16, width: 343, height: 1200 }, phoneCard, phone)!
    expect(900 - delta).toBe(EDGE + SPOTLIGHT_PADDING)
  })
})
