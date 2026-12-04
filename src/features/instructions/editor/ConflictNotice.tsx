import { useState } from 'react'
import { paths } from '../../../app/router'
import { Button, ButtonLink } from '../../../components/ui/Button'
import { Callout } from '../../../components/ui/Callout'
import { DraftConflictError } from '../../../db/repository'
import type { DraftConflict } from './useDraftEditor'

type Props = {
  conflict: DraftConflict
  instructionId: string
  onTakeTheirs: () => Promise<void>
  onKeepMine: () => Promise<void>
  onReopenWithMine: () => Promise<void>
  onRecreate: () => Promise<void>
}

/**
 * Конфликт правок между вкладками. Автосохранение остановлено, пока пользователь не выберет,
 * чей текст оставить: ничего не перезаписывается молча.
 */
export function ConflictNotice({ conflict, instructionId, onTakeTheirs, onKeepMine, onReopenWithMine, onRecreate }: Props) {
  const [busy, setBusy] = useState(false)
  /**
   * `changed-again` — пока выбирали, данные снова изменились; `failed` — браузер не дал записать.
   * Ошибка записи относится к той причине конфликта, при которой случилась.
   */
  const [failureState, setFailureState] = useState<{ kind: 'changed-again' | 'failed'; reason: string } | null>(null)
  const failure =
    failureState && (failureState.kind === 'changed-again' || failureState.reason === conflict.reason)
      ? failureState.kind
      : null
  const setFailure = (kind: 'changed-again' | 'failed' | null) =>
    setFailureState(kind ? { kind, reason: conflict.reason } : null)

  const run = async (action: () => Promise<void>) => {
    setBusy(true)
    setFailure(null)
    try {
      await action()
    } catch (error) {
      setFailure(error instanceof DraftConflictError ? 'changed-again' : 'failed')
    } finally {
      setBusy(false)
    }
  }

  const copy = {
    changed: {
      title: 'Этот черновик изменили в другой вкладке',
      body: 'Здесь есть правки, которые ещё не сохранены. Чтобы не стереть чужой текст, автосохранение приостановлено. Выберите, какой текст оставить.',
    },
    'draft-gone': {
      title: 'Черновик опубликовали или удалили в другой вкладке',
      body: 'Текст на экране не сохранён. Его можно продолжить как новый черновик от последней опубликованной версии.',
    },
    'instruction-gone': {
      title: 'Инструкцию удалили в другой вкладке',
      body: 'Текст на экране не сохранён. Его можно сохранить как новую инструкцию.',
    },
  }[conflict.reason]

  return (
    <Callout
      tone="warning"
      role="alert"
      id="draft-conflict"
      className="mb-6"
      title={copy.title}
      actions={
        <>
          {conflict.reason === 'changed' && (
            <>
              <Button disabled={busy} onClick={() => void run(onKeepMine)}>
                Сохранить текст этой вкладки
              </Button>
              <Button variant="quiet" disabled={busy} onClick={() => void run(onTakeTheirs)}>
                Загрузить текст из другой вкладки
              </Button>
            </>
          )}
          {conflict.reason === 'draft-gone' && (
            <>
              <Button disabled={busy} onClick={() => void run(onReopenWithMine)}>
                Продолжить с текстом с экрана
              </Button>
              <ButtonLink variant="quiet" href={paths.instruction(instructionId)}>
                Открыть инструкцию
              </ButtonLink>
            </>
          )}
          {conflict.reason === 'instruction-gone' && (
            <>
              <Button disabled={busy} onClick={() => void run(onRecreate)}>
                Сохранить как новую инструкцию
              </Button>
              <ButtonLink variant="quiet" href={paths.library()}>
                К инструкциям
              </ButtonLink>
            </>
          )}
        </>
      }
    >
      <p>{copy.body}</p>
      {conflict.reason === 'changed' && (
        <p>«Загрузить текст из другой вкладки» отбросит несохранённые правки этой вкладки.</p>
      )}
      {failure === 'changed-again' && (
        <p className="font-medium">
          Пока вы выбирали, данные в другой вкладке снова изменились. Предупреждение обновлено — выберите действие ещё
          раз. Текст на экране не потерян.
        </p>
      )}
      {failure === 'failed' && (
        <p className="font-medium text-red-ink">
          Браузер не дал записать данные. Текст на экране остаётся в этой вкладке — попробуйте ещё раз.
        </p>
      )}
    </Callout>
  )
}
