import { Button } from '../../components/ui/Button'
import { applyUpdate, useOfflineState } from './registration'

/** Работает ли приложение без сети на этом устройстве — честно, без обещаний до первой загрузки. */
export function OfflineStatus() {
  const { support, ready, online } = useOfflineState()
  const text =
    support === 'dev'
      ? 'В режиме разработки работа без интернета выключена.'
      : support === 'no'
        ? 'Этот браузер не сохраняет приложение для работы без интернета: открывайте его при подключении к сети. Данные при этом всё равно хранятся в браузере.'
        : ready
          ? 'Приложение сохранено на этом устройстве и откроется без интернета. Данные хранятся здесь же.'
          : 'Работа без интернета станет доступна после первой полной загрузки приложения на этом устройстве. Пока для открытия нужна сеть.'
  return (
    <p data-offline-status={support === 'yes' ? (ready ? 'ready' : 'pending') : support}>
      {text}
      {!online && <span className="font-semibold text-ink"> Сейчас нет подключения к сети — работа продолжается локально.</span>}
    </p>
  )
}

/** Строка «Доступна новая версия». Перезагрузка — только по нажатию и после сохранения данных. */
export function AppUpdateNotice({ compact = false }: { compact?: boolean }) {
  const { updateWaiting, updating } = useOfflineState()
  if (!updateWaiting) return null
  return (
    <div
      role="status"
      data-app-update
      className={
        compact
          ? 'no-print flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-sm text-ink'
          : 'no-print flex flex-col gap-3 rounded-[var(--radius-lg)] border border-brand-tint-strong bg-brand-tint p-4 sm:flex-row sm:items-center sm:justify-between'
      }
    >
      <p>
        <span className="font-semibold">Доступна новая версия приложения.</span>{' '}
        {!compact && 'Ваши данные не изменятся; несохранённый текст сначала сохранится.'}
      </p>
      <Button variant={compact ? 'secondary' : 'primary'} onClick={() => void applyUpdate()} disabled={updating}>
        {updating ? 'Обновляем…' : 'Обновить'}
      </Button>
    </div>
  )
}
