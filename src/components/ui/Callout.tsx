import type { ReactNode } from 'react'
import { cx } from './cx'
import { IconAlert, IconInfo } from './icons'

export type CalloutTone = 'info' | 'warning' | 'danger'

const tones: Record<CalloutTone, string> = {
  info: 'border-line bg-paper text-ink-soft [&_[data-callout-icon]]:text-brand-strong',
  warning: 'border-amber-line bg-amber-tint text-amber-ink',
  danger: 'border-red-line bg-red-tint text-red-ink',
}

/**
 * Сообщение внутри страницы: ошибка сохранения, конфликт вкладок, предупреждение.
 * Один вид для всех — значок, заголовок, пояснение и действия под текстом.
 */
export function Callout({
  tone = 'info',
  title,
  children,
  actions,
  role,
  id,
  className,
  icon,
  ...data
}: {
  tone?: CalloutTone
  title?: ReactNode
  children?: ReactNode
  actions?: ReactNode
  role?: 'alert' | 'status'
  id?: string
  className?: string
  icon?: ReactNode
  /** Метки data-* для тестов и сценариев (например, data-backup-result): передаются как есть. */
  [data: `data-${string}`]: string | boolean | undefined
}) {
  return (
    <div
      {...data}
      role={role}
      id={id}
      tabIndex={id ? -1 : undefined}
      className={cx(
        'grid grid-cols-[1.25rem_minmax(0,1fr)] gap-x-3 gap-y-3 rounded-[var(--radius-lg)] border px-4 py-3.5 outline-none',
        tones[tone],
        className,
      )}
    >
      <span data-callout-icon className="mt-0.5 [&>svg]:size-5">
        {icon ?? (tone === 'info' ? <IconInfo /> : <IconAlert />)}
      </span>
      <div className="grid min-w-0 gap-1 wrap-anywhere">
        {title && <p className="font-semibold">{title}</p>}
        {children && <div className="grid gap-1 text-sm leading-relaxed">{children}</div>}
      </div>
      {actions && <div className="col-start-2 flex flex-col gap-2 sm:flex-row sm:flex-wrap">{actions}</div>}
    </div>
  )
}
