/**
 * Ref-колбэк для закреплённой нижней панели: записывает её высоту в CSS-переменную `--bottom-bar`,
 * чтобы уведомления поднимались над панелью и не перекрывали её кнопки.
 */
export function trackBottomBar(node: HTMLElement | null) {
  if (!node) return
  const root = document.documentElement
  const observer = new ResizeObserver(() => {
    if (node.offsetHeight > 0) root.style.setProperty('--bottom-bar', `${node.offsetHeight}px`)
    else root.style.removeProperty('--bottom-bar')
  })
  observer.observe(node)
  return () => {
    observer.disconnect()
    root.style.removeProperty('--bottom-bar')
  }
}

/**
 * Ref-колбэк для закреплённой верхней строки: её высота попадает в `--top-bar`,
 * и браузер не прячет поле в фокусе под строкой при прокрутке.
 */
export function trackTopBar(node: HTMLElement | null) {
  if (!node) return
  const root = document.documentElement
  const observer = new ResizeObserver(() => root.style.setProperty('--top-bar', `${node.offsetHeight}px`))
  observer.observe(node)
  return () => {
    observer.disconnect()
    root.style.removeProperty('--top-bar')
  }
}
