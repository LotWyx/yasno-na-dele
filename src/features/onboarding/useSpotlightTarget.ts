import { useEffect, useState } from 'react'

/** Сколько ждать появления элемента: страницы разделов грузятся лениво. */
export const TARGET_TIMEOUT_MS = 5000

export type TargetState =
  | { status: 'idle' }
  /** У этапа нет отдельного элемента — карточка по центру. */
  | { status: 'none' }
  | { status: 'searching' }
  | { status: 'found'; element: HTMLElement }
  /** Элемент так и не появился — карточка предлагает повторить, пропустить этап или закончить. */
  | { status: 'missing' }

export type TargetSelector = string | ReadonlyArray<string>

/** Первый видимый элемент по селекторам (в порядке предпочтения), кроме самого знакомства. */
export function findVisibleTarget(selector: TargetSelector): HTMLElement | null {
  for (const one of typeof selector === 'string' ? [selector] : selector) {
    let candidates: NodeListOf<HTMLElement>
    try {
      candidates = document.querySelectorAll<HTMLElement>(one)
    } catch {
      continue
    }
    for (const element of candidates) {
      if (element.closest('[data-spotlight]')) continue
      const rect = element.getBoundingClientRect()
      if (rect.width > 0 && rect.height > 0) return element
    }
  }
  return null
}

/**
 * Находит элемент этапа и следит за ним: ждёт появления (без опроса по таймеру — MutationObserver),
 * а если элемент заменили при перерисовке — находит новый. `attempt` перезапускает поиск («Повторить»).
 */
export function useSpotlightTarget(selector: TargetSelector | null, enabled: boolean, attempt: number): TargetState {
  // Массив селекторов создаётся заново при каждой отрисовке — поиск зависит от его содержимого.
  const key = selector === null ? null : JSON.stringify(selector)
  const token = `${key}|${attempt}`
  // Результат поиска помнит, к какому поиску он относится: устаревший не показывается.
  const [result, setResult] = useState<{ token: string; state: TargetState } | null>(null)

  useEffect(() => {
    if (!enabled || key === null) return
    const wanted = JSON.parse(key) as TargetSelector
    const setState = (state: TargetState) => setResult({ token, state })
    let current: HTMLElement | null = null
    let timer: number | undefined
    let frame = 0

    const startTimeout = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        if (!current) setState({ status: 'missing' })
      }, TARGET_TIMEOUT_MS)
    }
    const check = () => {
      frame = 0
      if (current?.isConnected) return
      const found = findVisibleTarget(wanted)
      if (found) {
        current = found
        window.clearTimeout(timer)
        setState({ status: 'found', element: found })
      } else if (current) {
        // Элемент исчез (перерисовка, удаление) — ищем заново.
        current = null
        setState({ status: 'searching' })
        startTimeout()
      }
    }

    startTimeout()
    frame = requestAnimationFrame(check)
    const observer = new MutationObserver(() => {
      if (!frame) frame = requestAnimationFrame(check)
    })
    observer.observe(document.body, { childList: true, subtree: true })
    return () => {
      observer.disconnect()
      window.clearTimeout(timer)
      cancelAnimationFrame(frame)
    }
  }, [key, enabled, token])

  if (!enabled) return { status: 'idle' }
  if (key === null) return { status: 'none' }
  return result?.token === token ? result.state : { status: 'searching' }
}
