import { useId, useLayoutEffect, useRef, type ReactNode, type Ref, type TextareaHTMLAttributes, type InputHTMLAttributes } from 'react'
import { cx } from './cx'

const control =
  'block w-full rounded-[var(--radius-md)] border bg-paper px-3.5 py-2.5 text-base text-ink placeholder:text-ink-muted ' +
  'transition-[border-color,box-shadow] duration-150 hover:border-ink-muted ' +
  'focus-visible:border-brand focus-visible:shadow-[0_0_0_3px_var(--color-brand-tint-strong)] focus-visible:outline-2 focus-visible:outline-offset-0 ' +
  'disabled:cursor-not-allowed disabled:bg-sunken'

type FieldShellProps = {
  label: string
  hint?: ReactNode
  error?: string
  optional?: boolean
  counter?: { value: number; max: number }
  children: (ids: { inputId: string; describedBy: string | undefined; invalid: boolean }) => ReactNode
}

/** Подпись, подсказка, счётчик и ошибка, связанные с полем через aria-describedby. */
export function FieldShell({ label, hint, error, optional, counter, children }: FieldShellProps) {
  const inputId = useId()
  const hintId = `${inputId}-hint`
  const errorId = `${inputId}-error`
  const describedBy = [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(' ') || undefined
  const over = counter ? counter.value > counter.max : false
  return (
    <div className="grid gap-1.5">
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={inputId} className="font-semibold text-ink">
          {label}
          {optional && <span className="ml-1.5 font-normal text-ink-muted">— необязательно</span>}
        </label>
        {counter && (
          <span className={cx('shrink-0 text-xs whitespace-nowrap tabular-nums', over ? 'font-medium text-red-ink' : 'text-ink-muted')}>
            {counter.value} / {counter.max}
          </span>
        )}
      </div>
      {children({ inputId, describedBy, invalid: Boolean(error) || over })}
      {hint && (
        <p id={hintId} className="text-sm text-ink-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="text-sm font-medium text-red-ink">
          {error}
        </p>
      )}
    </div>
  )
}

export function TextInput({
  invalid,
  className,
  inputRef,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean; inputRef?: Ref<HTMLInputElement> }) {
  return (
    <input
      ref={inputRef}
      aria-invalid={invalid || undefined}
      className={cx(control, 'min-h-11', invalid ? 'border-red-ink' : 'border-line-strong', className)}
      {...props}
    />
  )
}

/** Многострочное поле, которое растёт вместе с текстом. */
export function AutoTextArea({
  invalid,
  className,
  textareaRef,
  value,
  ...props
}: TextareaHTMLAttributes<HTMLTextAreaElement> & {
  invalid?: boolean
  textareaRef?: (node: HTMLTextAreaElement | null) => void
  value: string
}) {
  const local = useRef<HTMLTextAreaElement | null>(null)
  useLayoutEffect(() => {
    const node = local.current
    if (!node) return
    fitHeight(node)
  }, [value])
  // Высота зависит и от ширины: пересчитываем при смене размера окна и после загрузки шрифта.
  useLayoutEffect(() => {
    const node = local.current
    if (!node || typeof ResizeObserver === 'undefined') return
    let width = node.clientWidth
    const observer = new ResizeObserver(() => {
      if (node.clientWidth === width) return
      width = node.clientWidth
      fitHeight(node)
    })
    observer.observe(node)
    void document.fonts?.ready.then(() => fitHeight(node))
    return () => observer.disconnect()
  }, [])
  return (
    <textarea
      ref={(node) => {
        local.current = node
        textareaRef?.(node)
      }}
      rows={1}
      value={value}
      aria-invalid={invalid || undefined}
      className={cx(control, 'min-h-11 resize-none leading-normal', invalid ? 'border-red-ink' : 'border-line-strong', className)}
      {...props}
    />
  )
}

function fitHeight(node: HTMLTextAreaElement) {
  node.style.height = 'auto'
  node.style.height = `${node.scrollHeight + 2}px`
}
