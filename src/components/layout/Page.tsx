import type { ReactNode } from 'react'
import { cx } from '../ui/cx'
import { IconChevronLeft } from '../ui/icons'

/** Контейнер страницы с ограниченной шириной строки. */
export function Page({ children, wide }: { children: ReactNode; wide?: boolean }) {
  return (
    <div className={cx('mx-auto w-full px-4 pt-6 pb-10 sm:px-6 md:px-10 md:pt-10', wide ? 'max-w-6xl' : 'max-w-4xl')}>
      {children}
    </div>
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
    <header className="mb-8 grid gap-4">
      {back && (
        <a
          href={back.href}
          className="-ml-2 inline-flex min-h-11 w-fit items-center gap-1 rounded-md px-2 text-sm font-medium text-ink-soft hover:text-brand"
        >
          <IconChevronLeft size={18} />
          {back.label}
        </a>
      )}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="grid min-w-0 gap-2">
          {meta && <div className="flex flex-wrap items-center gap-2">{meta}</div>}
          <h1 id="page-title" tabIndex={-1} className="text-2xl font-semibold break-words outline-none">
            {title}
          </h1>
          {lead && <p className="max-w-[62ch] text-ink-soft">{lead}</p>}
        </div>
        {actions && <div className="flex shrink-0 flex-wrap gap-2">{actions}</div>}
      </div>
    </header>
  )
}
