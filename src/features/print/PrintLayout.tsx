import type { ReactNode } from 'react'
import { BackLink } from '../../components/layout/Page'
import { Button } from '../../components/ui/Button'

/**
 * Экран печати: слева настройки (на бумагу не попадают), справа — лист в том виде, в каком он
 * будет напечатан. Печать — стандартное окно браузера; PDF сохраняет сам браузер.
 */
export function PrintLayout({
  back,
  title,
  lead,
  controls,
  printDisabled,
  children,
}: {
  back: { href: string; label: string }
  title: string
  lead: string
  controls?: ReactNode
  printDisabled?: boolean
  children: ReactNode
}) {
  return (
    <div className="mx-auto w-full max-w-[76rem] px-4 pt-5 pb-14 sm:px-6 md:pt-8 lg:px-10 print:max-w-none print:p-0">
      <div className="grid gap-6 lg:grid-cols-[18rem_minmax(0,1fr)] lg:items-start lg:gap-8 print:block">
        <div className="no-print grid gap-5 lg:sticky lg:top-6">
          <div className="grid gap-2">
            <BackLink href={back.href} label={back.label} />
            <h1 id="page-title" tabIndex={-1} className="text-2xl font-semibold tracking-[-0.03em] outline-none">
              {title}
            </h1>
            <p className="text-ink-soft">{lead}</p>
          </div>
          <div className="surface grid gap-4 p-4 sm:p-5" data-print-controls>
            {controls}
            <Button variant="primary" size="lg" onClick={() => window.print()} disabled={printDisabled}>
              Распечатать
            </Button>
            <p className="text-sm text-ink-muted">
              Откроется окно печати браузера. Чтобы получить PDF, выберите в нём «Сохранить как PDF» — файл создаёт сам
              браузер. Печать ничего не меняет в данных.
            </p>
          </div>
        </div>
        <div className="min-w-0">{children}</div>
      </div>
    </div>
  )
}

/** Группа переключателей настройки печати: подписи крупные, зоны нажатия не меньше 44 px. */
export function PrintOption({
  type,
  name,
  checked,
  onChange,
  children,
  hint,
}: {
  type: 'radio' | 'checkbox'
  name: string
  checked: boolean
  onChange: (checked: boolean) => void
  children: ReactNode
  hint?: string
}) {
  return (
    <label className="flex min-h-11 cursor-pointer items-start gap-3 py-1.5">
      <input
        type={type}
        name={name}
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="mt-0.5 size-5 shrink-0 accent-brand"
      />
      <span className="grid gap-0.5">
        <span className="font-medium text-ink">{children}</span>
        {hint && <span className="text-sm text-ink-muted">{hint}</span>}
      </span>
    </label>
  )
}
