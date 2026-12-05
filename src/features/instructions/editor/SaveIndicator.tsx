import { cx } from '../../../components/ui/cx'
import { IconAlert, IconCheck, IconSpinner } from '../../../components/ui/icons'
import { formatTime } from '../format'
import type { SaveState } from './useDraftEditor'

/**
 * Статус автосохранения. Озвучивается, но не перебивает: aria-live="polite".
 * `compact` — для узкой нижней панели смартфона: коротко видно, полностью — для экранного диктора.
 */
export function SaveIndicator({
  state,
  onRetry,
  compact = false,
  conflictMessage = 'Не сохранено: черновик изменён в другой вкладке.',
}: {
  state: SaveState
  onRetry: () => void
  compact?: boolean
  conflictMessage?: string
}) {
  const problem =
    state.status === 'error'
      ? state.message
      : state.status === 'conflict'
        ? conflictMessage
        : null

  return (
    <div
      aria-live="polite"
      className={cx(
        // Зона нажатия 44 px нужна только кнопке «Повторить»; спокойный статус занимает одну строку.
        'flex items-center gap-1.5 text-sm',
        state.status === 'error' ? 'min-h-11' : 'min-h-6',
        state.status === 'error' ? 'text-red-ink' : state.status === 'conflict' ? 'text-amber-ink' : 'text-ink-muted',
      )}
    >
      {state.status === 'saved' && (
        <>
          <IconCheck size={16} className="shrink-0 text-brand-strong" />
          <span>Сохранено{state.at ? ` в ${formatTime(state.at)}` : ''}</span>
        </>
      )}
      {state.status === 'pending' && (
        <>
          <IconSpinner size={15} className="shrink-0 motion-safe:animate-spin" />
          <span>Сохраняем…</span>
        </>
      )}
      {problem && (
        <>
          <IconAlert size={16} className="shrink-0" />
          {compact ? (
            <span>
              <span aria-hidden="true">Не сохранено</span>
              <span className="sr-only">{problem}</span>
            </span>
          ) : (
            <span>{problem}</span>
          )}
        </>
      )}
      {state.status === 'error' && (
        <button
          type="button"
          onClick={onRetry}
          className="min-h-11 shrink-0 rounded-[var(--radius-sm)] px-2 font-semibold underline underline-offset-4"
        >
          Повторить
        </button>
      )}
    </div>
  )
}
