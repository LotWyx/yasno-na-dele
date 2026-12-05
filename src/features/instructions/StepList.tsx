import { Badge } from '../../components/ui/Badge'
import type { StepDiff } from '../../domain/diff'
import { IMAGE_CHANGE_LABEL } from '../../domain/media'
import type { Step } from '../../domain/types'
import { StepImage } from '../media/StepImage'

/**
 * Шаги опубликованной версии как документ: номера стоят на оси шагов, текст — крупно.
 * Изменённые и новые шаги отмечены зелёным на оси и словами, а не только цветом.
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
    <ol className="step-rail grid">
      {steps.map((step, index) => {
        const previous = diff?.changed.get(step.stepId)
        const isNew = diff?.added.has(step.stepId) ?? false
        const imageChanged = diff?.imageChanged.get(step.stepId)
        const marked = previous !== undefined || isNew || imageChanged !== undefined
        return (
          <li
            key={step.stepId}
            data-step-number={index + 1}
            data-tour="version-step"
            data-step-id={step.stepId}
            className="grid grid-cols-[2.25rem_minmax(0,1fr)] gap-x-3 py-3.5 first:pt-0 last:pb-0 sm:grid-cols-[2.75rem_minmax(0,1fr)] sm:gap-x-4 sm:py-4"
          >
            <span aria-hidden="true" className="margin-number mt-0.5 sm:mt-1" data-mark={marked ? 'change' : undefined}>
              {index + 1}
            </span>
            <div className="grid min-w-0 gap-2">
              <p className="text-lg leading-snug wrap-anywhere text-ink sm:text-xl sm:leading-snug">
                <span className="sr-only">Действие {index + 1}. </span>
                {step.text}
              </p>
              {step.image && <StepImage image={step.image} stepNumber={index + 1} className="mt-1" />}
              {isNew && <ChangeTag>Новое действие</ChangeTag>}
              {imageChanged && <ChangeTag>{IMAGE_CHANGE_LABEL[imageChanged]}</ChangeTag>}
              {previous !== undefined && (
                <>
                  <ChangeTag>Формулировка изменена</ChangeTag>
                  {showPrevious && (
                    <p className="text-sm text-ink-muted wrap-anywhere">
                      <span className="font-semibold text-ink-soft">Было: </span>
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

export function ChangeTag({ children }: { children: string }) {
  return <Badge tone="brand">{children}</Badge>
}
