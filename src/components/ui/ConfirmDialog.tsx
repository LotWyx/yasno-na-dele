import { useEffect, useId, useRef, type ReactNode } from 'react'
import { Button, type ButtonVariant } from './Button'

type ConfirmDialogProps = {
  open: boolean
  title: string
  children: ReactNode
  confirmLabel: string
  confirmVariant?: ButtonVariant
  busy?: boolean
  onConfirm: () => void
  onCancel: () => void
}

/**
 * Модальное подтверждение на нативном <dialog>: фокус удерживается внутри,
 * Esc закрывает, после закрытия фокус возвращается на кнопку, открывшую диалог.
 */
export function ConfirmDialog({
  open,
  title,
  children,
  confirmLabel,
  confirmVariant = 'primary',
  busy,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const ref = useRef<HTMLDialogElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const confirmRef = useRef<HTMLButtonElement>(null)
  const titleId = useId()
  const destructive = confirmVariant === 'danger'

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open && !dialog.open) {
      dialog.showModal()
      // Необратимое действие не должно подтверждаться случайным Enter: фокус — на «Отмене».
      ;(destructive ? cancelRef : confirmRef).current?.focus()
    }
    if (!open && dialog.open) dialog.close()
  }, [open, destructive])

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault()
        if (!busy) onCancel()
      }}
      onClick={(event) => {
        // Нажатие на затемнённый фон закрывает диалог.
        if (event.target === ref.current && !busy) onCancel()
      }}
      className="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-[var(--radius-surface)] border border-line bg-paper p-0 text-ink shadow-[var(--shadow-float)] backdrop:bg-ink/40 open:motion-safe:animate-[pop-in_180ms_var(--ease-out)]"
    >
      <div className="grid gap-3 p-5 sm:p-6">
        <h2 id={titleId} className="text-lg font-semibold wrap-anywhere">
          {title}
        </h2>
        <div className="grid gap-3 text-ink-soft wrap-anywhere">{children}</div>
        <div className="mt-3 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button ref={cancelRef} onClick={onCancel} disabled={busy}>
            Отмена
          </Button>
          <Button ref={confirmRef} variant={confirmVariant} onClick={onConfirm} disabled={busy}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </dialog>
  )
}
