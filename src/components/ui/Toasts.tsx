import { useToasts } from '../../stores/toastStore'
import { cx } from './cx'
import { IconAlert, IconCheck, IconClose, IconInfo } from './icons'

/** Короткие сообщения о результате действия. Озвучиваются через aria-live. */
export function Toasts() {
  const { toasts, dismiss } = useToasts()
  return (
    <div
      role="status"
      aria-live="polite"
      className="no-print pointer-events-none fixed inset-x-3 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-50 flex flex-col items-center gap-2 md:inset-x-auto md:right-6 md:bottom-6 md:items-end"
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          className={cx(
            'pointer-events-auto flex w-full max-w-md items-center gap-3 rounded-md border py-2 pr-2 pl-3.5 text-sm shadow-[0_10px_30px_-10px_rgb(19_42_34/0.35)] motion-safe:animate-[toast-in_180ms_ease-out]',
            t.tone === 'error' ? 'border-red-line bg-red-tint text-red-ink' : 'border-ink bg-ink text-white',
          )}
        >
          <span className="shrink-0">
            {t.tone === 'error' ? <IconAlert size={18} /> : t.tone === 'success' ? <IconCheck size={18} /> : <IconInfo size={18} />}
          </span>
          <p className="flex-1 py-1.5">{t.message}</p>
          {t.action && (
            <button
              type="button"
              className="min-h-11 rounded-sm px-3 font-semibold underline-offset-4 hover:underline"
              onClick={() => {
                t.action?.run()
                dismiss(t.id)
              }}
            >
              {t.action.label}
            </button>
          )}
          <button
            type="button"
            aria-label="Закрыть сообщение"
            className="inline-flex size-11 shrink-0 items-center justify-center rounded-sm opacity-80 hover:opacity-100"
            onClick={() => dismiss(t.id)}
          >
            <IconClose size={16} />
          </button>
        </div>
      ))}
    </div>
  )
}
