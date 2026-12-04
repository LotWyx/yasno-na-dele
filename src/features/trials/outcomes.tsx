import { Badge, type BadgeTone } from '../../components/ui/Badge'
import { IconCheck, IconHand, IconHint, IconSkip, IconStop } from '../../components/ui/icons'
import { outcomeLabel, outcomeTone, type Outcome } from '../../domain/trial'

/** Значок результата: смысл всегда дублируется текстом. */
export function OutcomeIcon({ outcome, size = 22 }: { outcome: Outcome; size?: number }) {
  switch (outcome) {
    case 'independent':
      return <IconCheck size={size} />
    case 'prompted':
      return <IconHint size={size} />
    case 'assisted':
      return <IconHand size={size} />
    case 'not_completed':
      return <IconStop size={size} />
    case 'not_tested':
      return <IconSkip size={size} />
  }
}

const toneOf: Record<ReturnType<typeof outcomeTone>, BadgeTone> = {
  ok: 'success',
  difficulty: 'marker',
  skipped: 'neutral',
  none: 'draft',
}

/** Метка результата для списков проверки и отчёта — та же метка, что и везде в приложении. */
export function OutcomeTag({ outcome }: { outcome: Outcome | undefined }) {
  return (
    <Badge tone={toneOf[outcomeTone(outcome)]} icon={outcome ? <OutcomeIcon outcome={outcome} size={14} /> : undefined}>
      {outcome ? outcomeLabel(outcome) : 'Не отмечено'}
    </Badge>
  )
}
