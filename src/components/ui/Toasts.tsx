import { useEffect } from 'react'
import { holdToasts, useToasts } from '../../stores/toastStore'
import { cx } from './cx'
import { IconAlert, IconCheck, IconClose, IconInfo } from './icons'

/**
 * Короткие сообщения о результате действия — всегда в потоке страницы, под шапкой, а не поверх неё:
 * плавающий слой закрывал предпросмотр, заметки, кнопки карточек и поля редактора (S3-07).
 * Озвучиваются через aria-live. Исчезают сами; в испытании (`hold`) — только по кнопке «Закрыть»,
 * чтобы содержимое не прыгало под пальцем во время отметок.
 */
export function InlineToasts({ className, hold = false }: { className?: string; hold?: boolean }) {
  const { toasts, dismiss } = useToasts()
  useEffect(() => (hold ? holdToasts() : undefined), [hold])
  return (
    <div role="status" aria-live="polite" className={cx('grid gap-2 empty:hidden', className)}>
      {toasts.map((t) => (
        <div
          key={t.id}
          data-toast
          className={cx(
            'flex items-center gap-3 rounded-[var(--radius-lg)] border py-0.5 pr-0.5 pl-4 text-sm font-medium motion-safe:animate-[rise-in_180ms_var(--ease-out)]',
            t.tone === 'error' ? 'border-red-line bg-red-tint text-red-ink' : 'border-brand-tint-strong bg-brand-tint text-brand-strong',
          )}
        >
          <span className="shrink-0">
            {t.tone === 'error' ? <IconAlert size={18} /> : t.tone === 'success' ? <IconCheck size={18} /> : <IconInfo size={18} />}
          </span>
          <p className="min-w-0 flex-1 py-1.5 wrap-anywhere">{t.message}</p>
          {t.action && (
            <button
              type="button"
              className="min-h-12 shrink-0 rounded-[var(--radius-sm)] px-3 font-semibold underline-offset-4 hover:underline"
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
            className="inline-flex size-12 shrink-0 items-center justify-center rounded-[var(--radius-sm)] opacity-75 hover:opacity-100"
            onClick={() => dismiss(t.id)}
          >
            <IconClose size={16} />
          </button>
        </div>
      ))}
    </div>
  )
}
