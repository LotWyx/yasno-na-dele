import { paths } from '../../app/router'
import type { InstructionSummary } from '../../domain/summary'
import { StateBadge, VersionMark } from './badges'
import { countSteps, formatRelativeDay } from './format'

/** Список инструкций одним блоком с разделителями — без россыпи карточек. */
export function InstructionList({ items, label }: { items: InstructionSummary[]; label: string }) {
  return (
    <ul aria-label={label} className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-paper">
      {items.map((summary) => (
        <InstructionRow key={summary.instruction.id} summary={summary} />
      ))}
    </ul>
  )
}

function InstructionRow({ summary }: { summary: InstructionSummary }) {
  const { instruction, versions, draft, latest } = summary
  const stepCount = draft?.steps.length ?? latest?.steps.length ?? 0
  const href = latest ? paths.instruction(instruction.id) : paths.editor(instruction.id)

  return (
    <li className="group relative grid gap-2 px-4 py-4 transition-colors hover:bg-sunken sm:px-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
        <h3 className="min-w-0 text-lg font-semibold break-words">
          {/* Ссылка растянута на всю строку, но в порядке фокуса она одна. */}
          <a href={href} className="rounded-sm outline-offset-4 after:absolute after:inset-0 after:content-['']">
            {instruction.title || <span className="text-ink-muted italic">Без названия</span>}
          </a>
        </h3>
        <div className="shrink-0">
          <StateBadge summary={summary} />
        </div>
      </div>
      {instruction.description && <p className="line-clamp-2 max-w-[68ch] text-ink-soft">{instruction.description}</p>}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-ink-muted">
        <span className="flex flex-wrap items-center gap-1.5" aria-label="Версии">
          {versions.map((v) => (
            <VersionMark key={v.id} kind="version" number={v.number} />
          ))}
          {draft && summary.state !== 'ready' && <VersionMark kind="draft" number={(latest?.number ?? 0) + 1} />}
        </span>
        <span>{countSteps(stepCount)}</span>
        <span>Изменена {formatRelativeDay(instruction.updatedAt)}</span>
      </div>
    </li>
  )
}
