import { useEffect, useRef } from 'react'
import { Button } from '../../components/ui/Button'
import { cx } from '../../components/ui/cx'
import { IconChevronRight, IconSearch } from '../../components/ui/icons'
import { CLARITY_CATEGORY_LABELS, type ClarityHint } from '../../domain/clarity'
import { hintsLabel } from './format'

type StepClarityHintsProps = {
  stepId: string
  number: number
  hints: ReadonlyArray<ClarityHint>
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Выделить фрагмент в поле действия (текст не меняется). */
  onSelect: (hint: ClarityHint) => void
  /** «Понятно»: `last` — у действия больше не останется подсказок, фокус вернётся в поле. */
  onDismiss: (hint: ClarityHint, last: boolean) => void
}

const PREVIEW_QUOTES = 2

/**
 * Подсказки по формулировкам прямо под полем действия. Свёрнуты в одну строку с найденными словами;
 * подробности раскрываются по нажатию. Ничего не исправляют — решение за редактором.
 */
export function StepClarityHints({ stepId, number, hints, open, onOpenChange, onSelect, onDismiss }: StepClarityHintsProps) {
  const listId = `step-clarity-${stepId}`
  const dismissButtons = useRef(new Map<string, HTMLButtonElement>())
  const pendingFocus = useRef<string | null>(null)

  // После «Понятно» фокус переходит к следующей подсказке этого действия, а не теряется.
  useEffect(() => {
    const key = pendingFocus.current
    if (key === null) return
    pendingFocus.current = null
    dismissButtons.current.get(key)?.focus()
  })

  if (hints.length === 0) return null

  const quotes = hints.slice(0, PREVIEW_QUOTES).map((hint) => `«${hint.quote}»`)
  const more = hints.length > PREVIEW_QUOTES ? ' …' : ''

  const dismiss = (hint: ClarityHint, at: number) => {
    const following =
      hints.slice(at + 1).find((other) => other.key !== hint.key) ??
      hints.slice(0, at).findLast((other) => other.key !== hint.key)
    pendingFocus.current = following ? itemKey(following) : null
    onDismiss(hint, following === undefined)
  }

  return (
    <div className="grid gap-1.5" data-step-clarity={number}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => onOpenChange(!open)}
        className="-ml-1.5 inline-flex min-h-11 max-w-full items-start gap-1.5 py-2.5 justify-self-start rounded-[var(--radius-md)] px-1.5 text-left text-sm text-brand-strong transition-colors hover:bg-brand-tint"
      >
        <IconSearch size={16} className="mt-0.5 shrink-0" />
        <span className="min-w-0 wrap-anywhere">
          <span className="font-semibold">{hintsLabel(hints.length)}</span>
          <span className="sr-only"> по формулировкам в действии {number}</span>
          <span className="text-ink-soft">: {quotes.join(', ')}{more}</span>
        </span>
        <IconChevronRight
          size={16}
          className={cx('mt-0.5 shrink-0 transition-transform duration-150', open && 'rotate-90')}
        />
      </button>

      {open && (
        <ul
          id={listId}
          aria-label={`Подсказки к действию ${number}`}
          className="grid gap-3 border-l-2 border-dashed border-brand-tint-strong pl-3"
        >
          {hints.map((hint, at) => (
            <li key={itemKey(hint)} className="grid gap-1" data-clarity-hint={hint.ruleId}>
              <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
                <mark className="clarity-mark wrap-anywhere">{hint.quote}</mark>
                <span className="text-xs text-ink-muted">
                  {CLARITY_CATEGORY_LABELS[hint.category]}
                  {hint.strength === 'notice' ? ', на заметку' : ''}
                </span>
              </p>
              <p className="text-sm text-ink-soft">{hint.message}</p>
              {hint.suggestion && <p className="text-sm text-ink-muted">{hint.suggestion}</p>}
              <div className="-ml-3 flex flex-wrap">
                <Button
                  variant="quiet"
                  onClick={() => onSelect(hint)}
                  aria-label={`Выделить в тексте действия ${number}: «${hint.quote}»`}
                >
                  Выделить в тексте
                </Button>
                <Button
                  variant="quiet"
                  ref={(node: HTMLButtonElement | null) => {
                    if (node) dismissButtons.current.set(itemKey(hint), node)
                    else dismissButtons.current.delete(itemKey(hint))
                  }}
                  onClick={() => dismiss(hint, at)}
                  aria-label={`Понятно, скрыть подсказку «${hint.quote}» в действии ${number}`}
                >
                  Понятно
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function itemKey(hint: ClarityHint): string {
  return `${hint.ruleId}:${hint.start}`
}
