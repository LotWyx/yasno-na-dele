import { Button } from '../../../components/ui/Button'
import { Callout } from '../../../components/ui/Callout'
import { IconLock } from '../../../components/ui/icons'
import type { StepDiff } from '../../../domain/diff'
import type { PublishProblem } from '../../../domain/publish'
import { describeDiff } from '../describeDiff'

type PublishPanelProps = {
  nextNumber: number
  baseNumber: number | null
  diff: StepDiff | null
  problems: PublishProblem[]
  showProblems: boolean
  publishing: boolean
  onPublish: () => void
  onFocusProblem: (problem: PublishProblem) => void
  onDiscard: () => void
}

export function PublishPanel({
  nextNumber,
  baseNumber,
  diff,
  problems,
  showProblems,
  publishing,
  onPublish,
  onFocusProblem,
  onDiscard,
}: PublishPanelProps) {
  const changes = diff ? describeDiff(diff) : []
  return (
    <section aria-labelledby="publish-heading" className="grid gap-4 lg:surface lg:p-5">
      <div className="grid gap-1">
        <h2 id="publish-heading" className="text-lg font-semibold">
          Публикация версии {nextNumber}
        </h2>
        <p className="text-sm text-ink-soft">
          {baseNumber === null
            ? 'Первая версия. После публикации по ней можно проводить испытания.'
            : changes.length > 0
              ? `По сравнению с версией ${baseNumber}: ${changes.join(', ')}.`
              : `Пока нет отличий от версии ${baseNumber}.`}
        </p>
      </div>

      {showProblems && problems.length > 0 && (
        <Callout tone="danger" title="Перед публикацией исправьте">
          <ul className="grid">
            {problems.map((problem, index) => (
              <li key={`${problem.code}-${index}`}>
                <button
                  type="button"
                  onClick={() => onFocusProblem(problem)}
                  className="min-h-11 py-1 text-left wrap-anywhere underline decoration-red-ink/50 underline-offset-4 hover:decoration-red-ink"
                >
                  {problem.message}
                </button>
              </li>
            ))}
          </ul>
        </Callout>
      )}

      <Button variant="primary" size="lg" icon={<IconLock size={18} />} onClick={onPublish} disabled={publishing}>
        Опубликовать версию {nextNumber}
      </Button>
      <p className="text-sm text-ink-muted">
        Опубликованный текст нельзя изменить. Следующие правки соберутся в новый черновик
        {baseNumber !== null ? `, а версия ${baseNumber} останется как есть` : ''}.
      </p>
      <div className="border-t border-line pt-2">
        <Button variant="danger-quiet" onClick={onDiscard} className="-ml-3">
          {baseNumber === null ? 'Удалить инструкцию' : 'Удалить черновик'}
        </Button>
      </div>
    </section>
  )
}
