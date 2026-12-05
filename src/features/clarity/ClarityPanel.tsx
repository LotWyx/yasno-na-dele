import type { RefObject } from 'react'
import { cx } from '../../components/ui/cx'
import { IconChevronRight, IconSearch } from '../../components/ui/icons'
import { CLARITY_CATEGORY_LABELS, GOOD_INSTRUCTION_CHECKLIST, type ClarityHint } from '../../domain/clarity'
import { claritySummary } from './format'
import type { ClarityState } from './useClarity'

type ClarityPanelProps = {
  clarity: ClarityState
  expanded: boolean
  onExpandedChange: (expanded: boolean) => void
  onGoTo: (hint: ClarityHint, stepNumber: number) => void
  headingRef: RefObject<HTMLHeadingElement | null>
}

/**
 * «Подсказки по формулировкам» в редакторе: компактная сводка со сворачиваемым списком переходов.
 * Подробные подсказки показываются под самими действиями. Ничего не исправляют и не превращаются
 * в замечания испытаний — решение всегда за редактором.
 */
export function ClarityPanel({ clarity, expanded, onExpandedChange, onGoTo, headingRef }: ClarityPanelProps) {
  const { groups, count, hiddenKeys } = clarity
  const toggleLabel = expanded ? 'Свернуть' : count > 0 ? 'Показать все подсказки' : 'Как работает проверка'

  return (
    <section aria-labelledby="clarity-heading" data-clarity-panel className="surface grid gap-2 p-4 sm:p-5">
      <div className="flex items-start gap-3">
        <IconSearch size={20} className="mt-0.5 shrink-0 text-brand-strong" />
        <div className="grid min-w-0 gap-1">
          <h2 id="clarity-heading" ref={headingRef} tabIndex={-1} className="text-lg font-semibold outline-none">
            Подсказки по формулировкам
          </h2>
          <p className="text-sm text-ink-soft" data-clarity-summary>
            {claritySummary(clarity)}
          </p>
        </div>
      </div>

      {hiddenKeys.length > 0 && (
        <p className="flex flex-wrap items-center gap-x-2 text-sm text-ink-muted">
          <span>Скрыто подсказок: {hiddenKeys.length}.</span>
          <button
            type="button"
            onClick={clarity.restoreHidden}
            className="min-h-11 font-semibold text-brand-strong underline underline-offset-2"
          >
            Показать снова
          </button>
        </p>
      )}

      <button
        type="button"
        aria-expanded={expanded}
        aria-controls="clarity-details"
        onClick={() => onExpandedChange(!expanded)}
        className="-mx-2 flex min-h-11 items-center justify-between gap-2 rounded-[var(--radius-md)] px-2 text-left text-sm font-semibold text-brand-strong transition-colors hover:bg-brand-tint"
      >
        <span>{toggleLabel}</span>
        <IconChevronRight size={16} className={cx('shrink-0 transition-transform duration-150', expanded && 'rotate-90')} />
      </button>

      {expanded && (
        <div id="clarity-details" className="grid gap-3">
          {count > 0 && (
            <ol className="grid gap-2" aria-label="Подсказки по действиям">
              {groups.map((group) => {
                const number = group.index + 1
                return (
                  <li key={group.stepId} className="grid border-t border-line pt-2" data-clarity-step={number}>
                    <p className="text-sm font-semibold text-ink">Действие {number}</p>
                    <ul className="grid">
                      {group.hints.map((hint) => (
                        <li key={`${hint.ruleId}-${hint.start}`}>
                          <button
                            type="button"
                            onClick={() => onGoTo(hint, number)}
                            aria-label={`Перейти к действию ${number}: «${hint.quote}»`}
                            className="-mx-2 flex min-h-11 w-[calc(100%+1rem)] flex-wrap items-baseline gap-x-2 rounded-[var(--radius-md)] px-2 py-1.5 text-left text-sm transition-colors hover:bg-brand-tint"
                          >
                            <mark className="clarity-mark wrap-anywhere">{hint.quote}</mark>
                            <span className="text-xs text-ink-muted">{CLARITY_CATEGORY_LABELS[hint.category]}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </li>
                )
              })}
            </ol>
          )}

          <div className="grid gap-1 rounded-[var(--radius-lg)] bg-sunken p-3 text-sm text-ink-soft" data-clarity-about>
            <p className="font-semibold text-ink">Что умеет проверка</p>
            <p>
              Правила ищут в тексте известные слова и конструкции: неопределённые количества и размеры («немного»,
              «небольшие»), расплывчатые способы («аккуратно», «как обычно»), отсылки без контекста («как показано»),
              несколько глаголов-действий или условий в одном действии, длинные действия и слова, которые знают не все.
            </p>
            <p>
              Смысл текста алгоритм не понимает: он может пропустить неясное место и подсказать там, где всё понятно.
              Подсказки не исправляют текст и не мешают публикации.
            </p>
          </div>

          <details className="rounded-[var(--radius-lg)] bg-sunken px-3 text-sm">
            <summary className="flex min-h-11 cursor-pointer items-center font-semibold text-ink-soft">
              Чек-лист хорошей инструкции
            </summary>
            <ul className="grid list-disc gap-1 pb-3 pl-5 text-ink-soft">
              {GOOD_INSTRUCTION_CHECKLIST.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </details>
        </div>
      )}

      <p className="text-xs text-ink-muted">
        Проверка по словарю формулировок идёт прямо в браузере, текст никуда не отправляется.
      </p>
    </section>
  )
}
