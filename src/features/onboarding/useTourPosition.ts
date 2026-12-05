import { useEffect, useRef, useState, type RefObject } from 'react'
import {
  clipHole,
  holeRect,
  placeCard,
  sameRect,
  scrollDelta,
  SPOTLIGHT_PADDING,
  type CardPosition,
  type Rect,
  type Viewport,
} from './geometry'

export type SpotlightLayout = {
  /** Положение рассчитано на устоявшейся странице — карточку и отверстие можно показывать. */
  ready: boolean
  /** Отверстие в затемнении; null — затемнён весь экран. */
  hole: Rect | null
  radius: number
  card: CardPosition | null
  /** Переход к новому этапу на той же странице: отверстие плавно переезжает (при прокрутке — нет). */
  animate: boolean
}

const NOT_READY: SpotlightLayout = { ready: false, hole: null, radius: 0, card: null, animate: false }

/** Длительность переезда отверстия — `.spotlight-hole[data-animate]` в index.css (280 мс) с запасом. */
const HOLE_MOVE_MS = 300

const rectOf = (element: Element): Rect => {
  const r = element.getBoundingClientRect()
  return { top: r.top, left: r.left, width: r.width, height: r.height }
}

const prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

function radiusOf(element: Element): number {
  const radius = Number.parseFloat(getComputedStyle(element).borderTopLeftRadius) || 0
  return radius > 0 ? radius + SPOTLIGHT_PADDING * 0.75 : 10
}

/** Видимая область слоя знакомства и безопасные поля (вырез экрана, панель жестов). */
function viewportOf(root: HTMLElement, safeArea: HTMLElement | null): Viewport {
  const style = safeArea ? getComputedStyle(safeArea) : null
  return {
    width: root.clientWidth,
    height: root.clientHeight,
    insetTop: style ? Number.parseFloat(style.paddingTop) || 0 : 0,
    insetBottom: style ? Number.parseFloat(style.paddingBottom) || 0 : 0,
  }
}

function sameLayout(a: SpotlightLayout, b: SpotlightLayout) {
  return (
    a.ready === b.ready &&
    a.radius === b.radius &&
    sameRect(a.hole, b.hole) &&
    a.card?.placement === b.card?.placement &&
    Math.abs((a.card?.top ?? 0) - (b.card?.top ?? 0)) < 0.5 &&
    Math.abs((a.card?.left ?? 0) - (b.card?.left ?? 0)) < 0.5
  )
}

type Options = {
  /** Слой знакомства (fixed, во весь экран) — по нему меряется viewport. */
  rootRef: RefObject<HTMLElement | null>
  cardRef: RefObject<HTMLElement | null>
  /** Элемент с отступами env(safe-area-inset-*) — из него читаются безопасные поля. */
  safeAreaRef: RefObject<HTMLElement | null>
  /** Что подсвечивать; null — карточка без отверстия, по центру. */
  element: HTMLElement | null
  /** Цель найдена (или известно, что её нет) — можно рассчитывать. */
  enabled: boolean
  /** Меняется при смене этапа или повторе — положение рассчитывается заново, с прокруткой. */
  stepKey: string
  /** Новый этап на другой странице: прежнее отверстие относится к старой странице и сразу убирается. */
  resetHole: boolean
}

/**
 * Положение отверстия и карточки. При смене этапа: при необходимости прокрутить страницу так,
 * чтобы элемент оказался в удобной области (с учётом места под карточку), дождаться, пока прокрутка
 * и вёрстка устоятся, и только тогда показать — без прыжков с неверных координат.
 * Дальше положение следует за элементом: прокрутка, изменение размеров, перерисовка страницы.
 * Без setInterval: события прокрутки и размеров, ResizeObserver, MutationObserver, requestAnimationFrame.
 */
export function useTourPosition({ rootRef, cardRef, safeAreaRef, element, enabled, stepKey, resetHole }: Options) {
  const [layout, setLayout] = useState<SpotlightLayout>(NOT_READY)
  // Текущее положение — для решения, переезжает ли отверстие (без побочных эффектов в setState).
  const current = useRef(layout)
  useEffect(() => {
    current.current = layout
  }, [layout])
  // Окно изменило размер (поворот, другая ширина): вёрстка перестроена — элемент снова приводится в поле зрения.
  const [viewportKey, setViewportKey] = useState(0)
  const lastStep = useRef<string | null>(null)
  useEffect(() => {
    let timer: number | undefined
    let last = `${window.innerWidth}x${window.innerHeight}`
    const onResize = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        const now = `${window.innerWidth}x${window.innerHeight}`
        if (now !== last) setViewportKey((n) => n + 1)
        last = now
      }, 200)
    }
    window.addEventListener('resize', onResize)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('resize', onResize)
    }
  }, [])

  useEffect(() => {
    // Новый этап: карточка скрыта, пока положение не рассчитано. Отверстие той же страницы остаётся на месте.
    // При смене размера окна карточка не прячется: она просто встанет на новое место.
    const sameStep = lastStep.current === stepKey
    lastStep.current = stepKey
    // Положение карточки сохраняется: скрытая карточка не должна «прыгать» в угол экрана.
    setLayout((prev) =>
      resetHole
        ? { ...NOT_READY, card: prev.card }
        : { ...prev, ready: sameStep && prev.ready, animate: false },
    )
    if (!enabled) return

    let cancelled = false
    let settleFrame = 0
    let trackFrame = 0
    let tracking = false
    const nextFrame = () => new Promise<void>((resolve) => (settleFrame = requestAnimationFrame(() => resolve())))

    const measure = (animate: boolean): SpotlightLayout | null => {
      const root = rootRef.current
      const card = cardRef.current
      if (!root || !card) return null
      const viewport = viewportOf(root, safeAreaRef.current)
      const size = { width: card.offsetWidth, height: card.offsetHeight }
      if (!element) return { ready: true, hole: null, radius: 0, card: placeCard(null, size, viewport), animate: false }
      const target = rectOf(element)
      const position = placeCard(target, size, viewport)
      const hole = position.overlaps
        ? clipHole(holeRect(target), { top: position.top, left: position.left, ...size })
        : holeRect(target)
      return { ready: true, hole, radius: radiusOf(element), card: position, animate }
    }

    const update = () => {
      trackFrame = 0
      if (!tracking) return
      const next = measure(false)
      if (next) setLayout((prev) => (sameLayout(prev, next) ? prev : next))
    }
    const schedule = () => {
      if (!trackFrame) trackFrame = requestAnimationFrame(update)
    }

    const settle = async () => {
      // Два кадра: страница успевает отрисоваться, а переход между экранами — вернуть прокрутку наверх.
      await nextFrame()
      await nextFrame()
      for (let attempt = 0; attempt < 2 && !cancelled && element; attempt++) {
        const root = rootRef.current
        const card = cardRef.current
        if (!root || !card) return
        const viewport = viewportOf(root, safeAreaRef.current)
        const delta = scrollDelta(rectOf(element), { width: card.offsetWidth, height: card.offsetHeight }, viewport)
        if (delta === null) break
        window.scrollBy({ top: delta, behavior: prefersReducedMotion() || attempt > 0 ? 'instant' : 'smooth' })
        // Ждём, пока прокрутка и вёрстка устоятся: три кадра подряд без смещения (не дольше ~2 с).
        let last: Rect | null = null
        for (let i = 0, still = 0; i < 120 && still < 3 && !cancelled; i++) {
          await nextFrame()
          const now = rectOf(element)
          still = sameRect(now, last) ? still + 1 : 0
          last = now
        }
      }
      if (cancelled) return
      const prev = current.current
      const next = measure(prev.hole !== null && !resetHole && !prefersReducedMotion())
      if (next && next.animate && prev.hole && next.hole && !sameRect(prev.hole, next.hole)) {
        // Отверстие плавно переезжает на той же странице. Карточка ждёт, пока оно встанет на место:
        // иначе она уже на новом месте, а подсветка ещё на старом — карточка «оторвана» от элемента.
        setLayout({ ...next, ready: false })
        await new Promise((resolve) => window.setTimeout(resolve, HOLE_MOVE_MS))
        if (cancelled) return
        setLayout({ ...(measure(false) ?? next), animate: true })
      } else if (next) {
        setLayout(next)
      }
      tracking = true
    }
    void settle()

    const resize = new ResizeObserver(schedule)
    if (element) resize.observe(element)
    if (cardRef.current) resize.observe(cardRef.current)
    resize.observe(document.body)
    const mutations = new MutationObserver(schedule)
    mutations.observe(document.body, { childList: true, subtree: true, characterData: true })
    window.addEventListener('scroll', schedule, { capture: true, passive: true })
    window.addEventListener('resize', schedule)
    window.visualViewport?.addEventListener('resize', schedule)

    return () => {
      cancelled = true
      cancelAnimationFrame(settleFrame)
      cancelAnimationFrame(trackFrame)
      resize.disconnect()
      mutations.disconnect()
      window.removeEventListener('scroll', schedule, { capture: true })
      window.removeEventListener('resize', schedule)
      window.visualViewport?.removeEventListener('resize', schedule)
    }
  }, [rootRef, cardRef, safeAreaRef, element, enabled, stepKey, resetHole, viewportKey])

  return layout
}
