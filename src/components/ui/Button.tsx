import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ReactNode, Ref } from 'react'
import { buttonClass, type ButtonSize, type ButtonVariant } from './buttonStyles'
import { cx } from './cx'

export type { ButtonSize, ButtonVariant } from './buttonStyles'

type CommonProps = {
  variant?: ButtonVariant
  size?: ButtonSize
  icon?: ReactNode
  iconEnd?: ReactNode
  children: ReactNode
}

export function Button({
  variant = 'secondary',
  size = 'md',
  icon,
  iconEnd,
  className,
  children,
  type = 'button',
  ref,
  ...props
}: CommonProps & ButtonHTMLAttributes<HTMLButtonElement> & { ref?: Ref<HTMLButtonElement> }) {
  return (
    <button ref={ref} type={type} className={buttonClass(variant, size, className)} {...props}>
      {icon}
      <span>{children}</span>
      {iconEnd}
    </button>
  )
}

export function ButtonLink({
  variant = 'secondary',
  size = 'md',
  icon,
  iconEnd,
  className,
  children,
  ...props
}: CommonProps & AnchorHTMLAttributes<HTMLAnchorElement>) {
  return (
    <a className={buttonClass(variant, size, className)} {...props}>
      {icon}
      <span>{children}</span>
      {iconEnd}
    </a>
  )
}

/** Кнопка со значком. Подпись обязательна — для экранных дикторов и подсказки. */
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
        'inline-flex size-11 shrink-0 items-center justify-center rounded-[var(--radius-md)] text-ink-muted transition-colors duration-150',
        'disabled:cursor-not-allowed disabled:opacity-30',
        tone === 'danger'
          ? 'hover:bg-red-tint hover:text-red-ink enabled:active:bg-red-tint'
          : 'hover:bg-sunken hover:text-ink enabled:active:bg-brand-tint',
        className,
      )}
      {...props}
    >
      {children}
    </button>
  )
}
