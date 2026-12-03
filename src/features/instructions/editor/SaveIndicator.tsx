import { cx } from '../../../components/ui/cx'
import { IconAlert, IconCheck } from '../../../components/ui/icons'
import { formatTime } from '../format'
import type { SaveState } from './useDraftEditor'

/** Статус автосохранения. Озвучивается, но не перебивает: aria-live="polite". */
export function SaveIndicator({ state, onRetry }: { state: SaveState; onRetry: () => void }) {
  return (
    <div aria-live="polite" className={cx('flex min-h-11 items-center gap-1.5 text-sm', state.status === 'error' ? 'text-red-ink' : 'text-ink-muted')}>
      {state.status === 'saved' && (
        <>
          <IconCheck size={16} className="text-brand" />
          <span>Сохранено{state.at ? ` в ${formatTime(state.at)}` : ''}</span>
        </>
      )}
      {state.status === 'pending' && <span>Сохраняем…</span>}
      {state.status === 'error' && (
        <>
          <IconAlert size={16} />
          <span>{state.message}</span>
          <button type="button" onClick={onRetry} className="min-h-11 px-2 font-semibold underline underline-offset-4">
            Повторить
          </button>
        </>
      )}
    </div>
  )
}
