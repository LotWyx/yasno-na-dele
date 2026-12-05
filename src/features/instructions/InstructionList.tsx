import { paths } from '../../app/router'
import { IconChevronRight, IconLock } from '../../components/ui/icons'
import type { InstructionSummary } from '../../domain/summary'
import { StateBadge } from './badges'
import { countSteps, formatRelativeDay } from './format'

/**
 * Реестр инструкций — один лист со строками и общими колонками (на широком экране),
 * а не россыпь карточек. Заголовок колонок — только визуальный: каждая строка подписана сама.
 */
export function InstructionList({
  items,
  label,
  running = new Map(),
}: {
  items: InstructionSummary[]
  label: string
  /** Незавершённые испытания: id инструкции → номер испытываемой версии. */
  running?: ReadonlyMap<string, number>
}) {
  return (
    <div className="surface overflow-hidden">
      <div
        aria-hidden="true"
        className="hidden border-b border-line bg-sunken/60 px-6 py-2 text-xs font-semibold text-ink-muted md:grid md:grid-cols-[minmax(0,1fr)_9.5rem_16rem] md:gap-8"
      >
        <span>Инструкция</span>
        <span>Версия</span>
        <span>Состояние и что дальше</span>
      </div>
      <ul aria-label={label} className="divide-y divide-line">
        {items.map((summary) => (
          <InstructionRow key={summary.instruction.id} summary={summary} runningVersion={running.get(summary.instruction.id)} />
        ))}
      </ul>
    </div>
  )
}

/** Что сделать с инструкцией дальше — отвечает на вопрос «какое следующее действие?». */
function nextActionOf(summary: InstructionSummary, runningVersion: number | undefined): string {
  if (summary.tampered) return 'Проверьте повреждённую версию'
  if (runningVersion !== undefined) return `Продолжите испытание версии ${runningVersion}`
  switch (summary.state) {
    case 'unpublished':
      return 'Допишите и опубликуйте первую версию'
    case 'pending-changes':
      return `Опубликуйте версию ${(summary.latest?.number ?? 0) + 1}`
    case 'ready':
      return `Проведите испытание версии ${summary.latest?.number ?? 1}`
  }
}

/**
 * Строка: слева — что это (название, назначение, сведения мелко), справа — состояние и следующее действие.
 * Вся строка нажимается, но в порядке фокуса ссылка одна — название.
 */
function InstructionRow({ summary, runningVersion }: { summary: InstructionSummary; runningVersion?: number }) {
  const { instruction, draft, latest } = summary
  const stepCount = draft?.steps.length ?? latest?.steps.length ?? 0
  const firstStep = (draft?.steps ?? latest?.steps ?? []).find((step) => step.text.trim() !== '')?.text.trim()
  const href = latest ? paths.instruction(instruction.id) : paths.editor(instruction.id)

  return (
    <li className="group relative grid gap-3 px-4 py-4 transition-colors hover:bg-brand-tint/40 sm:px-6 md:grid-cols-[minmax(0,1fr)_9.5rem_16rem] md:items-start md:gap-8">
      <div className="grid min-w-0 gap-1">
        <h3 className="min-w-0 text-[1.0625rem] font-semibold tracking-[-0.015em] wrap-anywhere">
          <a href={href} className="rounded-sm outline-offset-4 after:absolute after:inset-0 after:content-['']">
            {instruction.title || <span className="text-ink-muted italic">Без названия</span>}
          </a>
        </h3>
        {instruction.description ? (
          <p className="line-clamp-2 max-w-[64ch] text-[0.9375rem] text-ink-soft wrap-anywhere md:line-clamp-1">
            {instruction.description}
          </p>
        ) : (
          // Без названия и описания строки неотличимы — показываем начало первого шага.
          !instruction.title &&
          firstStep && (
            <p className="line-clamp-1 max-w-[64ch] text-[0.9375rem] text-ink-muted wrap-anywhere">
              Первое действие: «{firstStep}»
            </p>
          )
        )}
        <p className="mt-1 text-[0.8125rem] text-ink-muted">Изменена {formatRelativeDay(instruction.updatedAt)}</p>
      </div>
      <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[0.8125rem] text-ink-muted md:grid md:gap-0.5 md:pt-0.5 md:text-sm">
        {latest ? (
          <span className="flex items-center gap-1 font-semibold text-ink-soft">
            <IconLock size={13} />
            Версия {latest.number}
          </span>
        ) : (
          <span className="font-semibold text-ink-soft">Без версий</span>
        )}
        <span>{countSteps(stepCount)}</span>
      </p>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 md:grid md:justify-items-start md:gap-1.5 md:pt-0.5">
        <StateBadge summary={summary} />
        <p className="flex items-center gap-1 text-sm font-semibold text-brand-strong">
          <span className="sr-only">Дальше: </span>
          {nextActionOf(summary, runningVersion)}
          <IconChevronRight size={16} className="shrink-0 transition-transform duration-150 group-hover:translate-x-0.5" />
        </p>
      </div>
    </li>
  )
}
