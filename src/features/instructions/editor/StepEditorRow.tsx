import type { ClipboardEvent, KeyboardEvent, ReactNode } from 'react'
import { AutoTextArea } from '../../../components/ui/Field'
import { IconButton } from '../../../components/ui/Button'
import { cx } from '../../../components/ui/cx'
import { IconArrowDown, IconArrowUp, IconTrash } from '../../../components/ui/icons'
import { parseStepLines } from '../../../domain/draft'
import type { DraftStepImage, ImageChange } from '../../../domain/media'
import { IMAGE_CHANGE_LABEL } from '../../../domain/media'
import { LIMITS, type DraftStep } from '../../../domain/types'
import { ChangeTag } from '../StepList'
import { StepImageEditor } from './StepImageEditor'

export type StepRowHandlers = {
  onChange: (stepId: string, text: string) => void
  /** Enter: текст после курсора уходит в новый шаг ниже. */
  onSplit: (stepId: string, before: string, after: string) => void
  /** Вставка нескольких строк: каждая строка — отдельный шаг. */
  onPasteLines: (stepId: string, before: string, lines: string[], after: string) => void
  onRemoveEmpty: (stepId: string) => void
  onMove: (stepId: string, delta: -1 | 1, from: 'button' | 'keyboard') => void
  onRemove: (stepId: string) => void
  /** Изображение шага: поставить, заменить или убрать (undefined). */
  onImage: (stepId: string, image: DraftStepImage | undefined) => void
  onImageAlt: (stepId: string, alt: string) => void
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
  /** Ошибка описания изображения (при публикации). */
  imageError?: string
  /** Как изменилось изображение относительно базовой версии. */
  imageChanged?: ImageChange
  handlers: StepRowHandlers
  register: (stepId: string, part: 'text' | 'up' | 'down' | 'alt', node: HTMLElement | null) => void
  /** Подсказки по формулировкам этого действия — сразу под полем. */
  hints?: ReactNode
}

export function StepEditorRow({
  step,
  index,
  total,
  previousText,
  isNew,
  baseNumber,
  error,
  imageError,
  imageChanged,
  handlers,
  register,
  hints,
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

  const changed = isNew || previousText !== undefined || imageChanged !== undefined
  /* Кнопки порядка и удаления не шумят: при точном указателе (мышь) они проявляются при наведении
     или фокусе внутри строки; на сенсорных экранах видны всегда. */
  const quietActions = '[@media(hover:hover)_and_(pointer:fine)]:opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'

  return (
    <li className="group grid grid-cols-[2.25rem_minmax(0,1fr)] gap-x-2 rounded-[var(--radius-lg)] px-2 py-1.5 transition-colors hover:bg-canvas sm:grid-cols-[2.5rem_minmax(0,1fr)_auto] sm:gap-x-3 sm:px-3">
      <span aria-hidden="true" className="margin-number mt-2.5 justify-self-center" data-mark={changed}>
        {number}
      </span>

      <div className="grid min-w-0 gap-1.5">
        <AutoTextArea
          value={step.text}
          aria-label={`Действие ${number} из ${total}`}
          aria-describedby={error || tooLong ? errorId : undefined}
          invalid={Boolean(error) || tooLong}
          placeholder={index === 0 ? 'Например: Поставьте пустую миску на стол.' : 'Что нужно сделать дальше?'}
          textareaRef={(node) => register(step.stepId, 'text', node)}
          onChange={(e) => handlers.onChange(step.stepId, e.target.value)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          className="text-[1.0625rem] leading-snug"
        />
        {(error || tooLong) && (
          <p id={errorId} className="text-sm font-medium text-red-ink">
            {error ?? `Действие длиннее ${LIMITS.stepTextMax} символов (${length}). Разделите его на два действия.`}
          </p>
        )}
        {hints}
        {isNew && baseNumber !== null && <ChangeTag>Новое действие</ChangeTag>}
        {previousText !== undefined && (
          <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm text-ink-muted">
            <ChangeTag>Изменено</ChangeTag>
            <span className="min-w-0 wrap-anywhere">
              <span className="font-semibold text-ink-soft">В версии {baseNumber}:</span> {previousText}
            </span>
          </p>
        )}
        {imageChanged && <ChangeTag>{IMAGE_CHANGE_LABEL[imageChanged]}</ChangeTag>}
        <StepImageEditor
          stepId={step.stepId}
          number={number}
          image={step.image}
          altError={imageError}
          onImage={(image) => handlers.onImage(step.stepId, image)}
          onAlt={(alt) => handlers.onImageAlt(step.stepId, alt)}
          registerAlt={(node) => register(step.stepId, 'alt', node)}
        />
      </div>

      <div
        className={cx(
          'col-start-2 -mr-1.5 flex justify-end transition-opacity duration-150 sm:col-start-3 sm:row-start-1 sm:mr-0 sm:self-start',
          quietActions,
        )}
      >
        <IconButton
          label={`Переместить действие ${number} выше`}
          disabled={index === 0}
          onClick={() => handlers.onMove(step.stepId, -1, 'button')}
          ref={(node: HTMLButtonElement | null) => register(step.stepId, 'up', node)}
        >
          <IconArrowUp size={18} />
        </IconButton>
        <IconButton
          label={`Переместить действие ${number} ниже`}
          disabled={index === total - 1}
          onClick={() => handlers.onMove(step.stepId, 1, 'button')}
          ref={(node: HTMLButtonElement | null) => register(step.stepId, 'down', node)}
        >
          <IconArrowDown size={18} />
        </IconButton>
        <IconButton label={`Удалить действие ${number}`} tone="danger" onClick={() => handlers.onRemove(step.stepId)}>
          <IconTrash size={18} />
        </IconButton>
      </div>
    </li>
  )
}
