import type { SpotlightLayout } from './useTourPosition'

/**
 * Затемнение с «отверстием» над элементом этапа. Отверстие — пустой блок поверх страницы с огромной
 * тенью: тень и есть затемнение, а сам элемент страницы виден сквозь блок в своих настоящих цветах,
 * на своём месте, без копий в DOM. Блок не перехватывает нажатия (их перехватывает модальный слой).
 * Отверстие вне экрана или его нет — затемнён весь экран.
 */
export function SpotlightOverlay({ layout }: { layout: SpotlightLayout }) {
  const { hole } = layout
  const offscreen =
    hole !== null &&
    (hole.top + hole.height < 0 || hole.left + hole.width < 0 || hole.top > window.innerHeight || hole.left > window.innerWidth)
  if (!hole || offscreen) return <div aria-hidden="true" className="spotlight-dim" />
  return (
    <div
      aria-hidden="true"
      data-spotlight-hole
      data-animate={layout.animate || undefined}
      className="spotlight-hole"
      style={{
        transform: `translate(${hole.left}px, ${hole.top}px)`,
        width: hole.width,
        height: hole.height,
        borderRadius: layout.radius,
      }}
    />
  )
}
