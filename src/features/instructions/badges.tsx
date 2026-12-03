import { cx } from '../../components/ui/cx'
import { IconAlert, IconCheck, IconLock, IconPencil } from '../../components/ui/icons'
import type { InstructionSummary } from '../../domain/summary'

const tones = {
  ready: 'bg-brand-tint text-brand-strong',
  attention: 'bg-amber-tint text-amber-ink',
  danger: 'bg-red-tint text-red-ink',
} as const

/** Состояние инструкции: значок + текст, цвет только дополняет. */
export function StateBadge({ summary }: { summary: InstructionSummary }) {
  const { tone, icon, label } = describeState(summary)
  return (
    <span className={cx('inline-flex items-center gap-1.5 rounded-full py-1 pr-2.5 pl-2 text-xs font-medium', tones[tone])}>
      {icon}
      {label}
    </span>
  )
}

function describeState(summary: InstructionSummary) {
  if (summary.tampered) {
    return { tone: 'danger' as const, icon: <IconAlert size={14} />, label: 'Запись версии повреждена' }
  }
  switch (summary.state) {
    case 'unpublished':
      return { tone: 'attention' as const, icon: <IconPencil size={14} />, label: 'Не опубликована' }
    case 'pending-changes':
      return { tone: 'attention' as const, icon: <IconPencil size={14} />, label: 'Есть неопубликованные правки' }
    case 'ready':
      return { tone: 'ready' as const, icon: <IconCheck size={14} />, label: 'Готова к испытанию' }
  }
}

/**
 * Метка версии. Сплошная рамка и замок — зафиксированная версия,
 * пунктир — черновик, который ещё можно менять.
 */
export function VersionMark({ kind, number }: { kind: 'version' | 'draft'; number: number }) {
  return kind === 'version' ? (
    <span className="inline-flex items-center gap-1 rounded-sm border border-ink-soft/60 bg-paper px-1.5 py-0.5 text-xs font-semibold text-ink tabular-nums">
      <IconLock size={12} />
      <span>
        <span className="sr-only">Версия </span>v{number}
      </span>
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 rounded-sm border border-dashed border-ink-muted px-1.5 py-0.5 text-xs font-medium text-ink-soft tabular-nums">
      <IconPencil size={12} />
      <span>
        черновик<span className="sr-only"> версии {number}</span>
      </span>
    </span>
  )
}

export function DemoBadge() {
  return (
    <span className="inline-flex items-center rounded-full border border-amber-line bg-amber-tint px-2.5 py-0.5 text-xs font-medium text-amber-ink">
      Вымышленный пример
    </span>
  )
}
