import { Badge } from '../../components/ui/Badge'
import { IconAlert, IconCheck, IconInfo, IconPencil } from '../../components/ui/icons'
import type { InstructionSummary } from '../../domain/summary'

/** Состояние инструкции: значок + текст, цвет только дополняет. */
export function StateBadge({ summary }: { summary: InstructionSummary }) {
  if (summary.tampered) {
    return (
      <Badge tone="danger" icon={<IconAlert size={14} />}>
        Запись версии повреждена
      </Badge>
    )
  }
  switch (summary.state) {
    case 'unpublished':
      return (
        <Badge tone="draft" icon={<IconPencil size={14} />}>
          Не опубликована
        </Badge>
      )
    case 'pending-changes':
      return (
        <Badge tone="brand" icon={<IconPencil size={14} />}>
          Есть неопубликованные правки
        </Badge>
      )
    case 'ready':
      return (
        <Badge tone="success" icon={<IconCheck size={14} />}>
          Готова к испытанию
        </Badge>
      )
  }
}

/** Черновик — текст, который ещё можно менять: пунктирная рамка. */
export function DraftBadge({ number }: { number: number }) {
  return (
    <Badge tone="draft" icon={<IconPencil size={13} />}>
      Черновик<span className="sr-only"> версии {number}</span>
    </Badge>
  )
}

/** Демонстрационные данные помечены везде, где они видны. Спокойная метка: пример не важнее работы. */
export function DemoBadge() {
  return (
    <Badge tone="neutral" icon={<IconInfo size={14} />}>
      Вымышленный пример
    </Badge>
  )
}
