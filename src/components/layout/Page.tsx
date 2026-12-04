import type { ReactNode } from 'react'
import { Button } from '../ui/Button'
import { cx } from '../ui/cx'
import { IconChevronLeft } from '../ui/icons'

/**
 * Контейнер страницы. Левый край всегда совпадает с верхней строкой.
 * Обычная страница ограничивает ширину строки для чтения, wide отдаёт всю ширину рабочей области.
 */
export function Page({ children, wide }: { children: ReactNode; wide?: boolean }) {
  return (
    <div className={cx('mx-auto w-full max-w-[76rem] px-4 pt-5 pb-14 sm:px-6 md:pt-8 lg:px-10', !wide && '[&>*]:max-w-[60rem]')}>
      {children}
    </div>
  )
}

/** Ссылка «назад»: всегда над заголовком, в одном и том же месте на всех экранах. */
export function BackLink({ href, label }: { href: string; label: string }) {
  return (
    <a
      href={href}
      className="-ml-2 inline-flex min-h-11 w-fit items-center gap-1 rounded-[var(--radius-md)] pr-3 pl-1.5 text-sm font-semibold text-ink-muted transition-colors hover:bg-sunken hover:text-ink"
    >
      <IconChevronLeft size={18} />
      {label}
    </a>
  )
}

/** Заголовок страницы. h1 получает фокус при переходе — так экранный диктор сообщает о смене страницы. */
export function PageHeader({
  title,
  lead,
  back,
  meta,
  actions,
}: {
  title: ReactNode
  lead?: ReactNode
  back?: { href: string; label: string }
  meta?: ReactNode
  actions?: ReactNode
}) {
  return (
    <header className="mb-7 grid gap-2 sm:mb-9">
      {back && <BackLink href={back.href} label={back.label} />}
      {/* Если места не хватает, действия переходят на следующую строку, а не сжимают заголовок. */}
      <div className="flex flex-col gap-5 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between">
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2.5 sm:flex-[1_1_22rem]">
          {meta && <div className="flex flex-wrap items-center gap-1.5">{meta}</div>}
          <h1
            id="page-title"
            tabIndex={-1}
            className="text-2xl font-semibold tracking-[-0.03em] wrap-anywhere outline-none sm:text-3xl"
          >
            {title}
          </h1>
          {lead && <p className="max-w-[62ch] text-ink-soft wrap-anywhere sm:text-lg">{lead}</p>}
        </div>
        {/* На смартфоне действия — во всю ширину, одно под другим: проще попасть пальцем. */}
        {actions && <div className="flex min-w-0 max-w-full flex-col gap-2 sm:flex-row sm:flex-wrap">{actions}</div>}
      </div>
    </header>
  )
}

/** Раздел страницы с заголовком второго уровня и необязательными действиями справа. */
export function SectionHeading({
  id,
  children,
  aside,
  className,
}: {
  id: string
  children: ReactNode
  aside?: ReactNode
  className?: string
}) {
  return (
    <div className={cx('flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between', className)}>
      <h2 id={id} className="text-lg font-semibold">
        {children}
      </h2>
      {aside}
    </div>
  )
}

/** Необратимое действие внизу страницы: отделено линией и поясняет последствия до нажатия. */
export function DangerZone({ text, label, onClick }: { text: string; label: string; onClick: () => void }) {
  return (
    <div className="mt-12 flex flex-col gap-3 border-t border-line pt-6 sm:flex-row sm:items-center sm:justify-between">
      <p className="text-sm text-ink-muted">{text}</p>
      <Button variant="danger" onClick={onClick} className="self-start sm:self-auto">
        {label}
      </Button>
    </div>
  )
}
