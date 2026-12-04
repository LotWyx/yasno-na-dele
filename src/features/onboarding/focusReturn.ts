/**
 * Куда вернуть фокус, когда знакомство закончится: на указанный элемент, на кнопку, с которой
 * знакомство начали (если она ещё на экране), иначе — на заголовок страницы. Хранится в памяти:
 * после перезагрузки прежней кнопки уже нет.
 */
let opener: HTMLElement | null = null

export function rememberOpener() {
  opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
}

export function restoreFocus(preferred?: () => HTMLElement | null) {
  const remembered = opener
  opener = null
  // Кадр спустя: слой знакомства уже снят, страница снова доступна.
  requestAnimationFrame(() => {
    const candidates = [preferred?.(), remembered, document.getElementById('page-title'), document.getElementById('main')]
    const target = candidates.find((el): el is HTMLElement => !!el?.isConnected && !el.closest('[inert]'))
    target?.focus()
  })
}
