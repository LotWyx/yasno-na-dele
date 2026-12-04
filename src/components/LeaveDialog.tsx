import { useEffect, useRef } from 'react'
import { leaveWithoutSaving, retrySaveAndLeave, stayOnPage, useLeaveState } from '../app/leaveGuard'
import { Button } from './ui/Button'

/**
 * Предупреждение перед уходом с экрана с несохранёнными данными.
 * Фокус — на «Остаться»: случайный Enter не приводит к потере текста.
 */
export function LeaveDialog() {
  const state = useLeaveState()
  const ref = useRef<HTMLDialogElement>(null)
  const stayRef = useRef<HTMLButtonElement>(null)
  const open = state.status === 'blocked'
  const busy = state.status === 'saving'

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open && !dialog.open) {
      dialog.showModal()
      stayRef.current?.focus()
    }
    if (state.status === 'idle' && dialog.open) dialog.close()
  }, [open, state.status])

  return (
    <dialog
      ref={ref}
      aria-labelledby="leave-title"
      aria-describedby="leave-description"
      onCancel={(event) => {
        event.preventDefault()
        if (!busy) stayOnPage()
      }}
      className="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-[var(--radius-surface)] border border-line bg-paper p-0 text-ink shadow-[var(--shadow-float)] backdrop:bg-ink/40 open:motion-safe:animate-[pop-in_180ms_var(--ease-out)]"
    >
      <div className="grid gap-3 p-5 sm:p-6">
        <h2 id="leave-title" className="text-lg font-semibold">
          Правки не сохранены
        </h2>
        <div id="leave-description" className="grid gap-3 text-ink-soft wrap-anywhere">
          <p>{state.status === 'blocked' ? state.description : 'Сохраняем…'}</p>
          {state.status === 'blocked' && state.retryFailed && (
            <p className="font-medium text-red-ink" role="alert">
              Сохранить снова не получилось.
            </p>
          )}
        </div>
        <div className="mt-3 flex flex-col-reverse gap-2 sm:flex-row sm:flex-wrap sm:justify-end">
          <Button variant="danger" onClick={leaveWithoutSaving} disabled={busy}>
            Уйти без сохранения
          </Button>
          {state.status === 'blocked' && state.canRetry && (
            <Button onClick={() => void retrySaveAndLeave()} disabled={busy}>
              Повторить сохранение
            </Button>
          )}
          <Button ref={stayRef} variant="primary" onClick={stayOnPage} disabled={busy}>
            Остаться
          </Button>
        </div>
      </div>
    </dialog>
  )
}
