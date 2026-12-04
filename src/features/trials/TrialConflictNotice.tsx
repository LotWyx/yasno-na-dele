import { useState } from 'react'
import { Button, ButtonLink } from '../../components/ui/Button'
import { Callout } from '../../components/ui/Callout'
import { TrialConflictError } from '../../db/trials'
import type { TrialConflict } from './useTrialSession'

/**
 * Испытание изменили в другой вкладке. Автосохранение остановлено, пока наставник
 * не выберет, какие отметки оставить: ничего не перезаписывается молча.
 */
export function TrialConflictNotice({
  conflict,
  exitHref,
  onTakeTheirs,
  onKeepMine,
}: {
  conflict: TrialConflict
  exitHref: string
  onTakeTheirs: () => Promise<void>
  onKeepMine: () => Promise<void>
}) {
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<'changed-again' | 'failed' | null>(null)

  const run = async (action: () => Promise<void>) => {
    setBusy(true)
    setFailure(null)
    try {
      await action()
    } catch (error) {
      setFailure(error instanceof TrialConflictError ? 'changed-again' : 'failed')
    } finally {
      setBusy(false)
    }
  }

  const copy = {
    changed: {
      title: 'Отметки изменили в другой вкладке',
      body: 'Здесь есть отметки, которые ещё не сохранены. Чтобы не стереть чужие, сохранение приостановлено. Выберите, какие отметки оставить.',
    },
    finished: {
      title: 'Испытание завершили в другой вкладке',
      body: 'Последние отметки этой вкладки не сохранены. Завершённое испытание больше не меняется — откройте его итоги.',
    },
    gone: {
      title: 'Испытание удалили в другой вкладке',
      body: 'Отметки этой вкладки не сохранены. Можно вернуться к инструкции и начать новое испытание.',
    },
    corrupt: {
      title: 'Запись испытания в браузере повреждена',
      body: 'Её изменили в обход приложения, и она больше не согласуется с версией инструкции. Чтобы не исказить наблюдения, новые отметки в неё не записываются. Отметки на экране не потеряны, запись не удалена.',
    },
  }[conflict.reason]

  return (
    <Callout
      tone={conflict.reason === 'corrupt' ? 'danger' : 'warning'}
      role="alert"
      id="trial-conflict"
      title={copy.title}
      actions={
        <>
          {conflict.reason === 'changed' && (
            <>
              <Button disabled={busy} onClick={() => void run(onKeepMine)}>
                Оставить отметки этой вкладки
              </Button>
              <Button variant="quiet" disabled={busy} onClick={() => void run(onTakeTheirs)}>
                Загрузить отметки из другой вкладки
              </Button>
            </>
          )}
          {conflict.reason === 'finished' && (
            <Button disabled={busy} onClick={() => void run(onTakeTheirs)}>
              Открыть итоги
            </Button>
          )}
          {(conflict.reason === 'gone' || conflict.reason === 'corrupt') && <ButtonLink href={exitHref}>К инструкции</ButtonLink>}
        </>
      }
    >
      <p>{copy.body}</p>
      {failure === 'changed-again' && (
        <p className="font-medium">
          Пока вы выбирали, данные в другой вкладке снова изменились. Выберите действие ещё раз — отметки на экране не
          потеряны.
        </p>
      )}
      {failure === 'failed' && (
        <p className="font-medium text-red-ink">
          Браузер не дал записать данные. Отметки остаются на экране — попробуйте ещё раз.
        </p>
      )}
    </Callout>
  )
}
