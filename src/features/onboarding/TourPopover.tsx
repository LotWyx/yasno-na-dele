import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type Ref, type RefObject } from 'react'
import { cx } from '../../components/ui/cx'

/**
 * Карточка знакомства: прогресс, заголовок, короткое пояснение, действия. Только вид —
 * положение, фокус и переходы задаёт SpotlightTour. На телефоне — во всю ширину с полями
 * и не выше ~45 % экрана; длинный текст прокручивается внутри.
 */
export function TourPopover({
  cardRef,
  titleId,
  bodyId,
  progress,
  title,
  children,
  notice,
  actions,
  headerAction,
  visible,
  style,
}: {
  cardRef: Ref<HTMLElement>
  titleId: string
  bodyId: string
  progress?: { index: number; total: number }
  title: string
  children: ReactNode
  notice?: ReactNode
  actions: ReactNode
  headerAction?: ReactNode
  visible: boolean
  style?: CSSProperties
}) {
  const bodyRef = useRef<HTMLDivElement>(null)
  const scrollable = useOverflow(bodyRef)

  return (
    <section
      ref={cardRef}
      data-tour-card
      aria-busy={!visible}
      style={style}
      className={cx(
        // Высота: до 45 % экрана; при крупном тексте — до 62 %, чтобы пояснение оставалось видно.
        'absolute top-0 left-0 flex w-[calc(100%-24px)] max-h-[max(45%,min(62%,20rem))] flex-col gap-3 overflow-y-auto overscroll-contain rounded-[14px] border border-line bg-paper p-4',
        'shadow-[0_1px_2px_rgb(16_24_39/0.1),0_18px_44px_-16px_rgb(16_24_39/0.45)]',
        'sm:w-[min(21.25rem,calc(100%-24px))] sm:max-h-[calc(100%-24px)] sm:p-5',
        '*:shrink-0',
        // Появляется плавно, а исчезает сразу: при переходе к другому элементу карточку не видно в пути.
        visible ? 'opacity-100 transition-opacity duration-150 motion-reduce:transition-none' : 'pointer-events-none opacity-0',
      )}
    >
      {(progress || headerAction) && (
        <div className="-mb-1 flex min-h-11 flex-wrap items-center gap-x-2.5 gap-y-1 sm:-mt-1.5">
          {progress && (
            <>
              <p className="text-[0.8125rem] font-semibold text-brand-strong tabular-nums">
                Этап {progress.index + 1} из {progress.total}
              </p>
              <span aria-hidden="true" className="flex gap-[3px]">
                {Array.from({ length: progress.total }, (_, i) => (
                  <span key={i} className={cx('h-1 w-2 rounded-full', i <= progress.index ? 'bg-brand' : 'bg-line-control')} />
                ))}
              </span>
            </>
          )}
          {headerAction && <div className="-mr-2 ml-auto">{headerAction}</div>}
        </div>
      )}
      <h2 id={titleId} className="text-lg leading-snug font-semibold tracking-[-0.01em] text-ink sm:text-[1.1875rem]">
        {title}
      </h2>
      <div
        ref={bodyRef}
        id={bodyId}
        tabIndex={scrollable ? 0 : undefined}
        className="-mx-1 grid min-h-[3.5em] shrink! gap-2 overflow-y-auto px-1 text-[0.9375rem] leading-relaxed text-ink-soft"
      >
        {children}
      </div>
      {notice}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">{actions}</div>
    </section>
  )
}

/** Текст не помещается и прокручивается — тогда область доступна с клавиатуры. */
function useOverflow(ref: RefObject<HTMLElement | null>) {
  const [overflowing, setOverflowing] = useState(false)
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const check = () => setOverflowing(element.scrollHeight > element.clientHeight + 1)
    check()
    const observer = new ResizeObserver(check)
    observer.observe(element)
    for (const child of element.children) observer.observe(child)
    return () => observer.disconnect()
  })
  return overflowing
}
