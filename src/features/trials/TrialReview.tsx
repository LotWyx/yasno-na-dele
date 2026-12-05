import { IconChevronRight } from '../../components/ui/icons'
import { observationFor, outcomeTone, reasonLabel, type TrialSession } from '../../domain/trial'
import type { InstructionVersion } from '../../domain/types'
import { OutcomeTag } from './outcomes'

/**
 * Проверка перед завершением: все шаги и их отметки одним списком.
 * Любой шаг можно открыть и исправить — ответ заменится, а не добавится второй.
 */
export function TrialReview({
  session,
  version,
  onOpenStep,
  disabled = false,
}: {
  session: TrialSession
  version: InstructionVersion
  onOpenStep: (stepId: string) => void
  /** Идёт завершение или открыт конфликт — отметки не меняются. */
  disabled?: boolean
}) {
  return (
    <ol aria-label="Действия и отметки" className="surface divide-y divide-line overflow-hidden">
      {version.steps.map((step, index) => {
        const observation = observationFor(session, step.stepId)
        return (
          <li key={step.stepId}>
            {/* Вся строка — кнопка. На узком экране вместо слова «Изменить» — стрелка: место отдано тексту шага. */}
            <button
              type="button"
              onClick={() => onOpenStep(step.stepId)}
              disabled={disabled}
              className="group grid w-full grid-cols-[2rem_minmax(0,1fr)_1.25rem] items-start gap-x-2.5 px-3 py-3.5 text-left transition-colors enabled:hover:bg-canvas disabled:cursor-not-allowed disabled:opacity-60 sm:grid-cols-[2.25rem_minmax(0,1fr)_auto] sm:gap-x-3 sm:px-5 sm:py-4"
            >
              <span aria-hidden="true" className="margin-number" data-mark={outcomeTone(observation?.outcome) === 'difficulty'}>
                {index + 1}
              </span>
              <span className="grid min-w-0 gap-1.5 pt-0.5">
                <span data-step-text className="font-medium wrap-anywhere">
                  <span className="sr-only">Действие {index + 1}. </span>
                  {step.text}
                </span>
                <OutcomeTag outcome={observation?.outcome} />
                {observation && observation.reasons.length > 0 && (
                  <span className="text-sm text-ink-soft">{observation.reasons.map(reasonLabel).join(', ')}</span>
                )}
                {observation?.note && <span className="text-sm text-ink-muted italic wrap-anywhere">«{observation.note}»</span>}
              </span>
              <span className="flex min-h-7 items-center gap-0.5 text-sm font-semibold text-brand-strong">
                <span className="max-sm:sr-only">Изменить</span>
                <IconChevronRight size={18} className="shrink-0 transition-transform group-enabled:group-hover:translate-x-0.5" />
              </span>
            </button>
          </li>
        )
      })}
    </ol>
  )
}
