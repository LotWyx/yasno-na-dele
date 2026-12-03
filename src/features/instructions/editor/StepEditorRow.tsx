import type { ClipboardEvent, KeyboardEvent } from 'react'
import { AutoTextArea } from '../../../components/ui/Field'
import { IconButton } from '../../../components/ui/Button'
import { cx } from '../../../components/ui/cx'
import { IconArrowDown, IconArrowUp, IconTrash } from '../../../components/ui/icons'
import { parseStepLines } from '../../../domain/draft'
import { LIMITS, type DraftStep } from '../../../domain/types'
import { ChangeTag } from '../StepList'

export type StepRowHandlers = {
  onChange: (stepId: string, text: string) => void
  /** Enter: текст после курсора уходит в новый шаг ниже. */
  onSplit: (stepId: string, before: string, after: string) => void
  /** Вставка нескольких строк: каждая строка — отдельный шаг. */
  onPasteLines: (stepId: string, before: string, lines: string[], after: string) => void
  onRemoveEmpty: (stepId: string) => void
  onMove: (stepId: string, delta: -1 | 1, from: 'button' | 'keyboard') => void
  onRemove: (stepId: string) => void
}

type StepEditorRowProps = {
  step: DraftStep
  index: number
  total: number
  /** Текст в базовой версии, если формулировка изменена. */
  previousText?: string
  isNew: boolean
  baseNumber: number | null
  error?: string
  handlers: StepRowHandlers
  register: (stepId: string, part: 'text' | 'up' | 'down', node: HTMLElement | null) => void
}

export function StepEditorRow({
  step,
  index,
  total,
  previousText,
  isNew,
  baseNumber,
  error,
  handlers,
  register,
}: StepEditorRowProps) {
  const number = index + 1
  const errorId = `step-error-${step.stepId}`
  const length = step.text.trim().length
  const tooLong = length > LIMITS.stepTextMax

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    const target = event.currentTarget
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      handlers.onSplit(step.stepId, target.value.slice(0, target.selectionStart), target.value.slice(target.selectionEnd))
    } else if (event.key === 'Backspace' && target.value === '' && total > 1) {
      event.preventDefault()
      handlers.onRemoveEmpty(step.stepId)
    } else if (event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      event.preventDefault()
      handlers.onMove(step.stepId, event.key === 'ArrowUp' ? -1 : 1, 'keyboard')
    }
  }

  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const lines = parseStepLines(event.clipboardData.getData('text'))
    if (lines.length < 2) return
    event.preventDefault()
    const target = event.currentTarget
    handlers.onPasteLines(
      step.stepId,
      target.value.slice(0, target.selectionStart),
      lines,
      target.value.slice(target.selectionEnd),
    )
  }

  return (
    <li className="grid grid-cols-[2rem_minmax(0,1fr)] gap-x-3 pb-3 sm:grid-cols-[2rem_minmax(0,1fr)_auto] sm:gap-y-1 sm:pb-4">
      <span
        aria-hidden="true"
        className={cx(
          'mt-1.5 flex size-8 items-center justify-center rounded-full border-2 border-dashed bg-paper text-sm font-semibold tabular-nums',
          isNew || previousText !== undefined ? 'border-brand text-brand' : 'border-line-strong text-ink-soft',
        )}
      >
        {number}
      </span>

      <div className="grid min-w-0 gap-1.5">
        <AutoTextArea
          value={step.text}
          aria-label={`Шаг ${number} из ${total}`}
          aria-describedby={error || tooLong ? errorId : undefined}
          invalid={Boolean(error) || tooLong}
          placeholder={index === 0 ? 'Например: Поставьте пустую миску на стол.' : 'Что нужно сделать дальше?'}
          textareaRef={(node) => register(step.stepId, 'text', node)}
          onChange={(e) => handlers.onChange(step.stepId, e.target.value)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          className="text-[1.0625rem]"
        />
        {(error || tooLong) && (
          <p id={errorId} className="text-sm font-medium text-red-ink">
            {error ?? `Шаг длиннее ${LIMITS.stepTextMax} символов (${length}). Разделите его на два шага.`}
          </p>
        )}
        {isNew && baseNumber !== null && <ChangeTag>Новый шаг</ChangeTag>}
        {previousText !== undefined && (
          <p className="text-sm text-ink-muted">
            <ChangeTag>Изменён</ChangeTag>{' '}
            <span className="font-medium text-ink-soft">В версии {baseNumber}:</span> {previousText}
          </p>
        )}
      </div>

      <div className="col-start-2 -mr-2 flex justify-end sm:col-start-3 sm:row-start-1 sm:mr-0 sm:gap-0.5 sm:self-start">
        <IconButton
          label={`Переместить шаг ${number} выше`}
          disabled={index === 0}
          onClick={() => handlers.onMove(step.stepId, -1, 'button')}
          ref={(node: HTMLButtonElement | null) => register(step.stepId, 'up', node)}
        >
          <IconArrowUp size={18} />
        </IconButton>
        <IconButton
          label={`Переместить шаг ${number} ниже`}
          disabled={index === total - 1}
          onClick={() => handlers.onMove(step.stepId, 1, 'button')}
          ref={(node: HTMLButtonElement | null) => register(step.stepId, 'down', node)}
        >
          <IconArrowDown size={18} />
        </IconButton>
        <IconButton label={`Удалить шаг ${number}`} tone="danger" onClick={() => handlers.onRemove(step.stepId)}>
          <IconTrash size={18} />
        </IconButton>
      </div>
    </li>
  )
}
