import { cx } from '../../components/ui/cx'
import type { StepDiff } from '../../domain/diff'
import type { Step } from '../../domain/types'

/**
 * Шаги опубликованной версии на «рельсе».
 * Если передан diff, изменённые и новые шаги помечены словами, а не только цветом.
 */
export function StepList({
  steps,
  diff,
  showPrevious,
}: {
  steps: ReadonlyArray<Step>
  diff?: StepDiff
  showPrevious?: boolean
}) {
  return (
    <ol className="step-rail grid [--rail-dot:2rem] [--rail-x:1rem]">
      {steps.map((step, index) => {
        const previous = diff?.changed.get(step.stepId)
        const isNew = diff?.added.has(step.stepId) ?? false
        const marked = previous !== undefined || isNew
        return (
          <li key={step.stepId} className="flex gap-4 pb-5 last:pb-0">
            <span
              aria-hidden="true"
              className={cx(
                'flex size-8 shrink-0 items-center justify-center rounded-full text-sm font-semibold tabular-nums',
                marked ? 'bg-brand text-white' : 'border-2 border-line bg-paper text-ink-soft',
              )}
            >
              {index + 1}
            </span>
            <div className="grid min-w-0 gap-1.5 pt-1">
              <p className="text-lg leading-snug break-words text-ink">
                <span className="sr-only">Шаг {index + 1}. </span>
                {step.text}
              </p>
              {isNew && <ChangeTag>Новый шаг</ChangeTag>}
              {previous !== undefined && (
                <>
                  <ChangeTag>Формулировка изменена</ChangeTag>
                  {showPrevious && (
                    <p className="border-l-2 border-line-strong pl-3 text-sm text-ink-muted">
                      <span className="font-medium text-ink-soft">Было: </span>
                      <del className="decoration-ink-muted/60">{previous}</del>
                    </p>
                  )}
                </>
              )}
            </div>
          </li>
        )
      })}
    </ol>
  )
}

export function ChangeTag({ children, tone = 'brand' }: { children: string; tone?: 'brand' | 'muted' }) {
  return (
    <span
      className={cx(
        'w-fit rounded-sm px-1.5 py-0.5 text-xs font-medium',
        tone === 'brand' ? 'bg-brand-tint text-brand-strong' : 'bg-sunken text-ink-muted',
      )}
    >
      {children}
    </span>
  )
}
