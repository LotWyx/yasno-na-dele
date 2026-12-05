import { useId, useState } from 'react'
import { Button } from '../../../components/ui/Button'
import { parseStepLines } from '../../../domain/draft'
import { LIMITS } from '../../../domain/types'
import { countSteps } from '../format'

/** Быстрый ввод: вставить готовый текст, где каждая непустая строка станет шагом. */
export function BulkAddSteps({
  room,
  replacesBlank,
  onAdd,
  onClose,
}: {
  /** Сколько шагов ещё помещается (с учётом заменяемого пустого шага). */
  room: number
  /** Вставленный список заменит единственный пустой шаг. */
  replacesBlank: boolean
  onAdd: (lines: string[]) => void
  onClose: () => void
}) {
  const [text, setText] = useState('')
  const id = useId()
  const lines = parseStepLines(text)
  const overflow = lines.length > room

  return (
    <div className="grid gap-3 rounded-[var(--radius-lg)] border border-line bg-canvas p-4">
      <label htmlFor={id} className="font-semibold">
        Вставьте список действий
      </label>
      <textarea
        id={id}
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={6}
        autoFocus
        aria-describedby={`${id}-hint`}
        placeholder={'Возьмите миску.\nОчистите банан.\nПоложите банан в миску.'}
        className="w-full rounded-md border border-line-strong bg-paper px-3.5 py-2.5 hover:border-ink focus-visible:border-brand focus-visible:outline-2 focus-visible:outline-offset-0"
      />
      <p id={`${id}-hint`} className="text-sm text-ink-muted">
        Каждая непустая строка станет отдельным действием. Номера «1.», «2)» и маркеры «–», «•» уберутся сами.
        {replacesBlank && ' Пустое первое действие заменится списком.'}
      </p>
      {overflow && (
        <p className="text-sm font-medium text-red-ink" role="alert">
          В инструкции может быть не больше {LIMITS.stepsMax} действий. В списке {lines.length}, сейчас можно добавить
          ещё {room}.
        </p>
      )}
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button
          variant="primary"
          disabled={lines.length === 0 || overflow}
          onClick={() => {
            onAdd(lines)
            setText('')
          }}
        >
          {lines.length > 0
            ? `Добавить ${countSteps(lines.length)}`
            : 'Добавить действия'}
        </Button>
        <Button variant="quiet" onClick={onClose}>
          Отмена
        </Button>
      </div>
    </div>
  )
}
