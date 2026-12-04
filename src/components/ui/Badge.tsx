import type { ReactNode } from 'react'
import { cx } from './cx'

export type BadgeTone = 'neutral' | 'brand' | 'success' | 'marker' | 'danger' | 'draft'

const tones: Record<BadgeTone, string> = {
  neutral: 'bg-sunken text-ink-soft',
  // Кобальт — правка и действие редактора
  brand: 'bg-brand-tint text-brand-strong',
  // Успех — «прошло без затруднений», «исправлено»
  success: 'bg-success-tint text-success',
  // Янтарь — затруднение
  marker: 'bg-marker-soft text-marker-ink',
  danger: 'bg-red-tint text-red-ink',
  // Черновик — то, что ещё можно менять: пунктирная рамка, без заливки.
  draft: 'border border-dashed border-line-strong text-ink-soft',
}

/**
 * Метка: одна высота, одно скругление (4 px), значок + текст. Только для состояния, не для украшения.
 * Цвет только дополняет смысл — текст метки всегда понятен сам по себе.
 */
export function Badge({
  tone = 'neutral',
  icon,
  children,
  className,
}: {
  tone?: BadgeTone
  icon?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <span
      className={cx(
        'inline-flex min-h-6 w-fit items-center gap-1.5 rounded-[var(--radius-xs)] px-1.5 py-0.5 text-xs font-semibold [&>svg]:shrink-0',
        tones[tone],
        className,
      )}
    >
      {icon}
      {children}
    </span>
  )
}
