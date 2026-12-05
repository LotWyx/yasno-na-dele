import { observationFor, OUTCOMES, outcomeTone, reasonLabel, summarizeTrial, type TrialSession } from '../../domain/trial'
import type { InstructionVersion } from '../../domain/types'
import { countSteps } from '../instructions/format'
import { OutcomeIcon, OutcomeTag } from './outcomes'

/**
 * Отчёт о завершённом испытании. Порядок — от вывода к подробностям:
 * сводка → шаги, которые стоит уточнить (с причинами и заметками) → все шаги версии.
 * Говорит о тексте инструкции: баллов, процентов и оценок участника нет.
 */
export function TrialResults({ session, version }: { session: TrialSession; version: InstructionVersion }) {
  const summary = summarizeTrial(session, version)
  const difficult = new Set(summary.difficultSteps)
  const counts = OUTCOMES.filter((o) => summary.counts[o.id] > 0)
  // Проверенными считаются шаги с результатом выполнения; «Не проверялось» и пропуски — нет.
  const tested = summary.marked - summary.counts.not_tested
  const verdict = describeOutcome(summary.difficultSteps.length, tested, summary.total)

  return (
    <div className="grid gap-10">
      <section aria-labelledby="summary-heading" className="surface grid gap-5 p-5 sm:p-7">
        <h2 id="summary-heading" className="sr-only">
          Сводка
        </h2>
        <div className="grid gap-2">
          <p className="text-xl font-semibold tracking-[-0.02em] sm:text-2xl">{verdict.headline}</p>
          <p className="max-w-[64ch] text-ink-soft">
            {verdict.detail} Это наблюдения о тексте одной попытки, а не оценка участника.
          </p>
        </div>
        <ul aria-label="Как прошли действия" className="flex flex-wrap gap-x-5 gap-y-2 border-t border-line pt-4 text-sm">
          {counts.map((o) => (
            <li key={o.id} className="flex items-center gap-1.5 text-ink-soft">
              <span className={outcomeTone(o.id) === 'difficulty' ? 'text-marker-ink' : 'text-ink-muted'}>
                <OutcomeIcon outcome={o.id} size={16} />
              </span>
              {o.label}
              <span className="font-semibold text-ink tabular-nums">{summary.counts[o.id]}</span>
            </li>
          ))}
          {summary.unmarked > 0 && (
            <li className="flex items-center gap-1.5 text-ink-soft">
              Без отметки <span className="font-semibold text-ink tabular-nums">{summary.unmarked}</span>
            </li>
          )}
        </ul>
      </section>

      {summary.difficultSteps.length > 0 && (
        <section aria-labelledby="difficult-heading" className="grid gap-3">
          <h2 id="difficult-heading" className="text-lg font-semibold">
            Что уточнить
          </h2>
          <ol className="surface divide-y divide-line">
            {version.steps.map((step, index) => {
              if (!difficult.has(step.stepId)) return null
              const observation = observationFor(session, step.stepId)
              return (
                <li key={step.stepId} data-step-number={index + 1} data-tour="trial-observation" data-step-id={step.stepId} className="grid grid-cols-[2.25rem_minmax(0,1fr)] gap-x-3 px-4 py-4 sm:grid-cols-[2.75rem_minmax(0,1fr)] sm:gap-x-4 sm:px-6 sm:py-5">
                  <span aria-hidden="true" className="margin-number mt-0.5" data-mark="true">
                    {index + 1}
                  </span>
                  <div className="grid min-w-0 gap-2">
                    <p className="text-lg leading-snug wrap-anywhere">
                      <span className="sr-only">Действие {index + 1}. </span>
                      {step.text}
                    </p>
                    <OutcomeTag outcome={observation?.outcome} />
                    {observation && observation.reasons.length > 0 && (
                      <p className="text-sm text-ink-soft">
                        <span className="font-semibold">Что затруднило: </span>
                        {observation.reasons.map(reasonLabel).join(', ')}
                      </p>
                    )}
                    {observation?.note && (
                      <p className="border-l-2 border-marker pl-3 text-sm text-ink-soft wrap-anywhere">{observation.note}</p>
                    )}
                  </div>
                </li>
              )
            })}
          </ol>
        </section>
      )}

      <section aria-labelledby="steps-heading" className="grid gap-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="steps-heading" className="text-lg font-semibold">
            Все действия версии {version.number}
          </h2>
          <span className="text-sm text-ink-muted">{countSteps(summary.total)}</span>
        </div>
        <ol className="surface divide-y divide-line">
          {version.steps.map((step, index) => {
            const observation = observationFor(session, step.stepId)
            const isDifficult = difficult.has(step.stepId)
            return (
              <li
                key={step.stepId}
                className="grid grid-cols-[2.25rem_minmax(0,1fr)] gap-x-3 px-4 py-3.5 sm:grid-cols-[2.75rem_minmax(0,1fr)_auto] sm:items-start sm:gap-x-4 sm:px-6"
              >
                <span aria-hidden="true" className="margin-number" data-mark={isDifficult}>
                  {index + 1}
                </span>
                <div className="grid min-w-0 gap-1.5 pt-0.5">
                  <p className="wrap-anywhere">
                    <span className="sr-only">Действие {index + 1}. </span>
                    {step.text}
                  </p>
                  {/* Заметки к шагам с затруднением показаны выше, здесь — к остальным. */}
                  {!isDifficult && observation?.note && (
                    <p className="text-sm text-ink-muted italic wrap-anywhere">«{observation.note}»</p>
                  )}
                </div>
                <div className="col-start-2 mt-1.5 sm:col-start-3 sm:mt-0">
                  <OutcomeTag outcome={observation?.outcome} />
                </div>
              </li>
            )
          })}
        </ol>
      </section>
    </div>
  )
}

/**
 * Сводка без выводов сверх данных: при отсутствии проверенных шагов — ни слова о качестве текста;
 * без затруднений — только описание того, что отмечено, а не оценка инструкции.
 */
function describeOutcome(difficult: number, tested: number, total: number): { headline: string; detail: string } {
  if (difficult > 0) {
    return {
      headline: `Затруднения в ${difficult} из ${total} действий`,
      detail: 'Перечитайте формулировки этих действий: они могли вызвать затруднение. Одна попытка ещё ничего не доказывает.',
    }
  }
  if (tested === 0) {
    return {
      headline: 'Ни одно действие не проверено',
      detail: 'Результатов выполнения нет, поэтому по этой попытке нельзя судить о тексте инструкции.',
    }
  }
  const one = tested % 10 === 1 && tested % 100 !== 11
  return {
    headline: `Затруднений не отмечено в ${tested} ${one ? 'проверенном действии' : 'проверенных действиях'} из ${total}`,
    detail:
      tested < total
        ? 'Остальные действия не проверялись, о них эта попытка ничего не говорит. Одна попытка не доказывает, что текст понятен всем.'
        : 'Одна попытка не доказывает, что текст понятен всем.',
  }
}
