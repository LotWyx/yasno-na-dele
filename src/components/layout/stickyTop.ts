/** Отступ закреплённого блока от краёв окна, px (как `top-6`). */
const GAP = 24

/** Вершина закреплённого блока: обычно отступ сверху; если блок выше окна — так, чтобы его низ остался виден. */
export function stickyTopFor(blockHeight: number, viewportHeight: number, gap = GAP): number {
  return Math.min(gap, viewportHeight - blockHeight - gap)
}

/**
 * Ref-колбэк для `position: sticky` без собственной прокрутки: записывает в `--sticky-top`
 * вершину, при которой блок целиком помещается в окне, а если он выше окна — его низ (кнопка)
 * не уходит за край. Прокрутка остаётся одна — у страницы.
 */
export function fitStickyTop(node: HTMLElement | null) {
  if (!node) return
  const update = () => node.style.setProperty('--sticky-top', `${stickyTopFor(node.offsetHeight, window.innerHeight)}px`)
  update()
  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update)
  observer?.observe(node)
  window.addEventListener('resize', update)
  return () => {
    observer?.disconnect()
    window.removeEventListener('resize', update)
  }
}
