import { useEffect, useId, useRef, useState } from 'react'
import { StepImage } from '../media/StepImage'
import { cx } from '../../components/ui/cx'
import { AutoTextArea } from '../../components/ui/Field'
import { IconArrowDown, IconCheck, IconNote } from '../../components/ui/icons'
import {
  isDifficulty,
  observationFor,
  OUTCOMES,
  outcomeLabel,
  outcomeTone,
  IMAGE_REASONS,
  reasonsFor,
  TRIAL_LIMITS,
  type Outcome,
  type Reason,
  type TrialSession,
} from '../../domain/trial'
import type { Step } from '../../domain/types'
import { OutcomeIcon } from './outcomes'

type Props = {
  session: TrialSession
  step: Step
  steps: ReadonlyArray<Step>
  index: number
  total: number
  disabled: boolean
  onOutcome: (outcome: Outcome) => void
  onToggleReason: (reason: Reason) => void
  onNote: (note: string) => void
}

/**
 * Один шаг испытания. Результат фиксируется одним нажатием и сразу сохраняется;
 * переход к следующему шагу — только по кнопке «Дальше», никаких автоматических переходов.
 * Смартфон: шаг сверху, варианты под ним. Десктоп: шаг и ход испытания слева, выбор справа —
 * взгляд на текст и рука на вариантах не мешают друг другу.
 */
export function TrialStepView({ session, step, steps, index, total, disabled, onOutcome, onToggleReason, onNote }: Props) {
  const observation = observationFor(session, step.stepId)
  const outcome = observation?.outcome
  const groupName = useId()
  const noteId = useId()
  const [noteOpen, setNoteOpen] = useState(false)
  const noteRef = useRef<HTMLTextAreaElement | null>(null)
  const showNote = noteOpen || Boolean(observation?.note)
  const main = OUTCOMES.filter((o) => o.id !== 'not_tested')
  const choiceId = useId()
  const choiceRef = useRef<HTMLFieldSetElement | null>(null)
  const goToChoice = () => {
    const node = choiceRef.current
    if (!node) return
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    node.scrollIntoView({ block: 'start', behavior: reduced ? 'auto' : 'smooth' })
    node.focus({ preventScroll: true })
  }

  useEffect(() => {
    if (noteOpen) noteRef.current?.focus()
  }, [noteOpen])

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1fr)_25rem] lg:items-start lg:gap-10">
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:sticky lg:top-36">
        <article className="surface grid gap-4 p-5 sm:p-7 lg:p-9" aria-labelledby="page-title">
          <h1 id="page-title" tabIndex={-1} className="flex items-baseline gap-2 outline-none">
            <span className="sr-only">Действие </span>
            <span className="text-[3rem] leading-[0.9] font-semibold tracking-[-0.05em] text-brand-strong tabular-nums lg:text-[3.5rem]">
              {index + 1}
            </span>
            <span className="text-base font-semibold text-ink-muted">из {total}</span>
          </h1>
          <p className="text-[1.5rem] leading-[1.3] font-medium tracking-[-0.015em] wrap-anywhere sm:text-[1.75rem] lg:text-[2rem]">
            {step.text}
          </p>
          {/*
            На телефоне изображение отодвигает варианты за край экрана (V5-06): явный переход к выбору.
            Стоит над изображением, чтобы его не закрывала нижняя панель.
          */}
          {step.image && !outcome && (
            <button
              type="button"
              onClick={goToChoice}
              className="-my-1 inline-flex min-h-11 items-center gap-1.5 justify-self-start text-left font-semibold text-brand-strong underline underline-offset-2 lg:hidden"
            >
              <IconArrowDown size={18} className="shrink-0" />
              Выбрать, как прошло действие
            </button>
          )}
          {step.image && <StepImage key={step.stepId} image={step.image} stepNumber={index + 1} size="trial" />}
        </article>
        <StepMap session={session} steps={steps} currentIndex={index} />
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-7">
        {/* min-w-0: fieldset по умолчанию не уже содержимого — при крупном тексте он раздвигал страницу. */}
        <fieldset
          id={choiceId}
          ref={choiceRef}
          tabIndex={-1}
          className="@container grid min-w-0 scroll-mt-4 grid-cols-[minmax(0,1fr)] gap-2 outline-none"
          disabled={disabled}
        >
          <legend className="mb-3 text-lg font-semibold">Как прошло действие?</legend>
          {main.map((option) => (
            <OutcomeOption
              key={option.id}
              name={groupName}
              outcome={option.id}
              label={option.label}
              checked={outcome === option.id}
              onSelect={() => onOutcome(option.id)}
            />
          ))}
          <OutcomeOption
            name={groupName}
            outcome="not_tested"
            label="Не проверялось"
            checked={outcome === 'not_tested'}
            onSelect={() => onOutcome('not_tested')}
            secondary
          />
        </fieldset>

        {isDifficulty(outcome) && (
          <fieldset className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 motion-safe:animate-[rise-in_180ms_var(--ease-out)]" disabled={disabled}>
            <legend className="mb-3 font-semibold">
              Что затруднило? <span className="font-normal text-ink-muted">Необязательно</span>
            </legend>
            <div className="flex flex-wrap gap-2">
              {reasonsFor(Boolean(step.image) || (observation?.reasons.some((r) => IMAGE_REASONS.has(r)) ?? false)).map((reason) => {
                const checked = observation?.reasons.includes(reason.id) ?? false
                return (
                  <label
                    key={reason.id}
                    className={cx(
                      'inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-[var(--radius-sm)] border px-3.5 text-[0.9375rem] font-semibold transition-colors duration-150 select-none',
                      'has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand',
                      checked
                        ? 'border-brand bg-brand-tint text-brand-strong'
                        : 'border-line-control bg-paper text-ink-soft hover:border-line-strong hover:text-ink',
                    )}
                  >
                    <input
                      type="checkbox"
                      className="sr-only"
                      checked={checked}
                      onChange={() => onToggleReason(reason.id)}
                    />
                    {checked && <IconCheck size={16} />}
                    {reason.label}
                  </label>
                )
              })}
            </div>
          </fieldset>
        )}

        {outcome && (
          <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
            {showNote ? (
              <>
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <label htmlFor={noteId} className="font-semibold">
                    Заметка <span className="font-normal text-ink-muted">Необязательно</span>
                  </label>
                  <span className="text-xs text-ink-muted tabular-nums">
                    {observation?.note.length ?? 0} / {TRIAL_LIMITS.noteMax}
                  </span>
                </div>
                <AutoTextArea
                  id={noteId}
                  textareaRef={(node) => {
                    noteRef.current = node
                  }}
                  value={observation?.note ?? ''}
                  maxLength={TRIAL_LIMITS.noteMax}
                  disabled={disabled}
                  aria-describedby={`${noteId}-hint`}
                  placeholder="Что именно было непонятно в тексте?"
                  onChange={(e) => onNote(e.target.value)}
                />
                <p id={`${noteId}-hint`} className="text-sm text-ink-muted">
                  О тексте действия. Без имён, диагнозов и других личных сведений.
                </p>
              </>
            ) : (
              <button
                type="button"
                disabled={disabled}
                onClick={() => setNoteOpen(true)}
                className="-ml-2 inline-flex min-h-11 w-fit items-center gap-2 rounded-[var(--radius-md)] px-2 font-semibold text-brand-strong transition-colors hover:bg-brand-tint"
              >
                <IconNote size={18} />
                Добавить заметку
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

/**
 * Ход испытания на широком экране: все шаги версии и их отметки одним взглядом.
 * Только для обзора — переходы по-прежнему через «Назад», «Дальше» и экран проверки.
 */
function StepMap({ session, steps, currentIndex }: { session: TrialSession; steps: ReadonlyArray<Step>; currentIndex: number }) {
  return (
    <section aria-labelledby="step-map-heading" className="hidden gap-2 lg:grid">
      <h2 id="step-map-heading" className="text-sm font-semibold text-ink-muted">
        Ход испытания
      </h2>
      <ol className="grid gap-0.5">
        {steps.map((s, i) => {
          const observed = observationFor(session, s.stepId)?.outcome
          const current = i === currentIndex
          return (
            <li
              key={s.stepId}
              aria-current={current ? 'step' : undefined}
              className={cx(
                'grid grid-cols-[2rem_minmax(0,1fr)_auto] items-center gap-2 rounded-[var(--radius-md)] px-2 py-1.5 text-sm',
                current ? 'bg-paper text-ink shadow-[0_0_0_1px_var(--color-line)]' : 'text-ink-muted',
              )}
            >
              <span className="margin-number" data-mark={outcomeTone(observed) === 'difficulty'}>
                {i + 1}
              </span>
              <span className={cx('truncate', current && 'font-medium')}>{s.text}</span>
              <span className="flex items-center gap-1 text-xs whitespace-nowrap">
                {observed ? (
                  <>
                    <OutcomeIcon outcome={observed} size={15} />
                    <span className="sr-only">{outcomeLabel(observed)}</span>
                  </>
                ) : (
                  <span className="sr-only">Не отмечено</span>
                )}
              </span>
            </li>
          )
        })}
      </ol>
    </section>
  )
}

function OutcomeOption({
  name,
  outcome,
  label,
  checked,
  onSelect,
  secondary = false,
}: {
  name: string
  outcome: Outcome
  label: string
  checked: boolean
  onSelect: () => void
  secondary?: boolean
}) {
  const tone = outcomeTone(outcome)
  return (
    <label
      className={cx(
        'group flex cursor-pointer items-center gap-3.5 rounded-[var(--radius-lg)] border px-3.5 font-semibold transition-[background-color,border-color,color,transform] duration-150 select-none active:scale-[0.99]',
        'has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand',
        'has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60',
        secondary ? 'mt-1 min-h-12 border-dashed text-base' : 'min-h-15 text-lg',
        !checked &&
          (secondary
            ? 'border-line-strong bg-transparent text-ink-soft hover:bg-paper'
            : 'border-line-control bg-paper text-ink hover:border-line-strong'),
        checked && tone === 'ok' && 'border-brand bg-brand text-white',
        checked && tone === 'difficulty' && 'border-marker-ink/40 bg-marker text-ink',
        checked && tone === 'skipped' && 'border-ink-muted bg-sunken text-ink',
      )}
    >
      <input type="radio" name={name} className="sr-only" checked={checked} onChange={onSelect} />
      <span
        aria-hidden="true"
        className={cx(
          // При очень узкой колонке (крупный текст) значок уступает место подписи.
          'flex shrink-0 items-center justify-center rounded-[var(--radius-md)] @max-[17rem]:hidden',
          secondary ? 'size-8' : 'size-9',
          checked ? (tone === 'ok' ? 'bg-white/15' : 'bg-ink/8') : 'bg-sunken text-ink-soft',
        )}
      >
        <OutcomeIcon outcome={outcome} size={secondary ? 17 : 21} />
      </span>
      <span className="min-w-0 flex-1 py-2 hyphens-auto wrap-break-word">{label}</span>
      {checked && (
        // Выбор уже озвучен состоянием переключателя — подпись «Отмечено» только для глаз.
        <span aria-hidden="true" className="flex items-center gap-1 text-sm font-semibold motion-safe:animate-[pop-in_160ms_var(--ease-out)]">
          <IconCheck size={18} />
          <span className="@max-[20rem]:sr-only">Отмечено</span>
        </span>
      )}
    </label>
  )
}
