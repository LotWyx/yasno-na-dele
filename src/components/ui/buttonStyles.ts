import { cx } from './cx'

export type ButtonVariant = 'primary' | 'secondary' | 'quiet' | 'danger' | 'danger-quiet'
export type ButtonSize = 'md' | 'lg'

/*
 * Кнопки: скругление элемента управления (8 px), без пилюль и без декоративных теней.
 * primary — одно главное действие экрана (кобальт), secondary — нейтральная рамка,
 * quiet (третий уровень) — текст кобальтом, danger — необратимое.
 * Высота: md — 44 px (минимальная зона нажатия), lg — 52 px для главных действий на смартфоне.
 */
const base =
  'inline-flex items-center justify-center gap-2 rounded-[var(--radius-md)] font-semibold ' +
  'transition-[background-color,border-color,color,box-shadow,transform] duration-150 ease-[var(--ease-out)] select-none ' +
  'enabled:active:scale-[0.985] disabled:cursor-not-allowed disabled:opacity-45 ' +
  'aria-disabled:cursor-not-allowed aria-disabled:opacity-45'

const sizes: Record<ButtonSize, string> = {
  md: 'min-h-11 px-4 text-[0.9375rem]',
  lg: 'min-h-13 px-5 text-base',
}

const variants: Record<ButtonVariant, string> = {
  primary:
    'bg-brand text-white hover:bg-brand-strong active:bg-brand-strong',
  secondary:
    'bg-paper text-ink border border-line-control hover:border-line-strong hover:bg-sunken active:bg-brand-tint',
  quiet: 'text-brand hover:bg-brand-tint active:bg-brand-tint-strong px-3',
  danger: 'bg-paper text-red-ink border border-red-line hover:border-red-ink hover:bg-red-tint active:bg-red-tint',
  'danger-quiet': 'text-red-ink hover:bg-red-tint active:bg-red-tint px-3',
}

export function buttonClass(variant: ButtonVariant = 'secondary', size: ButtonSize = 'md', className?: string) {
  return cx(base, sizes[size], variants[variant], className)
}
