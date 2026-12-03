import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ReactNode, Ref } from 'react'
import { cx } from './cx'

export type ButtonVariant = 'primary' | 'secondary' | 'quiet' | 'danger'

const base =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-md px-4 text-base font-medium ' +
  'transition-colors duration-150 select-none ' +
  'disabled:cursor-not-allowed disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:opacity-50'

const variants: Record<ButtonVariant, string> = {
  primary: 'bg-brand text-white hover:bg-brand-strong active:bg-brand-strong shadow-[inset_0_-2px_0_rgb(0_0_0/0.18)]',
  secondary:
    'bg-paper text-ink border border-line-strong hover:border-ink-muted hover:bg-sunken active:bg-brand-tint',
  quiet: 'text-brand hover:bg-brand-tint active:bg-brand-tint-strong px-3',
  danger: 'bg-paper text-red-ink border border-red-line hover:bg-red-tint active:bg-red-tint',
}

type CommonProps = { variant?: ButtonVariant; icon?: ReactNode; children: ReactNode }

export function Button({
  variant = 'secondary',
  icon,
  className,
  children,
  type = 'button',
  ref,
  ...props
}: CommonProps & ButtonHTMLAttributes<HTMLButtonElement> & { ref?: Ref<HTMLButtonElement> }) {
  return (
    <button ref={ref} type={type} className={cx(base, variants[variant], className)} {...props}>
      {icon}
      <span>{children}</span>
    </button>
  )
}

export function ButtonLink({
  variant = 'secondary',
  icon,
  className,
  children,
  ...props
}: CommonProps & AnchorHTMLAttributes<HTMLAnchorElement>) {
  return (
    <a className={cx(base, variants[variant], className)} {...props}>
      {icon}
      <span>{children}</span>
    </a>
  )
}

/** Квадратная кнопка со значком. Подпись обязательна — для экранных дикторов и подсказки. */
export function IconButton({
  label,
  children,
  className,
  tone = 'neutral',
  ref,
  ...props
}: { label: string; children: ReactNode; tone?: 'neutral' | 'danger'; ref?: Ref<HTMLButtonElement> } & Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'aria-label' | 'children'
>) {
  return (
    <button
      ref={ref}
      type="button"
      aria-label={label}
      title={label}
      className={cx(
        'inline-flex size-11 shrink-0 items-center justify-center rounded-md text-ink-muted transition-colors duration-150',
        'disabled:cursor-not-allowed disabled:opacity-35',
        tone === 'danger'
          ? 'hover:bg-red-tint hover:text-red-ink enabled:active:bg-red-tint'
          : 'hover:bg-brand-tint hover:text-brand enabled:active:bg-brand-tint-strong',
        className,
      )}
      {...props}
    >
      {children}
    </button>
  )
}
