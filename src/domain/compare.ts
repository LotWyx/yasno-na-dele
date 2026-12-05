import { normalizeText } from './draft'
import { imageChange, type ImageChange, type StepImage } from './media'
import { isDifficulty, type Outcome, type TrialSession } from './trial'
import type { InstructionVersion } from './types'

/**
 * Сравнение двух версий по шагам. Шаги сопоставляются только по `stepId`, не по позиции.
 * Числа — абсолютные, без процентов: выборки маленькие, и доля от двух-трёх испытаний вводит в заблуждение.
 * Вывод о направлении делается только при достаточном числе проверок шага в обеих версиях
 * и только описательно: «в этих испытаниях затруднений меньше», без утверждений об эффективности.
 */

/** Обязательная оговорка PRD к любому сравнению версий. */
export const COMPARE_CAVEAT = 'Результаты могут зависеть от участников, условий и повторного знакомства с задачей.'

/** Сколько раз шаг должен быть проверен в каждой версии, чтобы показывать направление. */
export const COMPARE_MIN_TESTED = 3

export type StepChange = 'unchanged' | 'reworded' | 'added' | 'removed'

export type StepStats = {
  /** Завершённые испытания этой версии. */
  trials: number
  /** Испытания, где шаг отмечен результатом выполнения (без «не проверялось»). */
  tested: number
  difficulty: number
  independent: number
  notTested: number
  /** Абсолютные числа по каждому из пяти исходов. */
  outcomes: Record<Outcome, number>
  /** Завершённые испытания, где шаг остался без отметки. */
  unmarked: number
}

export type CompareRow = {
  stepId: string
  change: StepChange
  /** Позиции в версиях (с нуля); null — шага нет в версии. */
  fromIndex: number | null
  toIndex: number | null
  fromText: string | null
  toText: string | null
  /** Изображения шага в версиях «было» и «стало» (null — нет изображения или нет шага). */
  fromImage: StepImage | null
  toImage: StepImage | null
  /** Изменение изображения у шага, который есть в обеих версиях. Текст сравнивается отдельно (change). */
  imageChange: ImageChange | null
  from: StepStats | null
  to: StepStats | null
  verdict:
    | { kind: 'incomparable' }
    | { kind: 'insufficient' }
    | { kind: 'fewer' | 'more' | 'same' }
}

export type VersionComparison = {
  from: InstructionVersion
  to: InstructionVersion
  trials: { from: number; to: number }
  rows: CompareRow[]
  /** Хватает ли испытаний хотя бы для части шагов. */
  enoughTrials: boolean
}

function statsFor(version: InstructionVersion, stepId: string, sessions: ReadonlyArray<TrialSession>): StepStats {
  const stats: StepStats = {
    trials: 0,
    tested: 0,
    difficulty: 0,
    independent: 0,
    notTested: 0,
    outcomes: { independent: 0, prompted: 0, assisted: 0, not_completed: 0, not_tested: 0 },
    unmarked: 0,
  }
  for (const session of sessions) {
    if (session.instructionVersionId !== version.id) continue
    stats.trials += 1
    const o = session.observations.find((x) => x.stepId === stepId)
    if (!o) {
      stats.unmarked += 1
      continue
    }
    stats.outcomes[o.outcome] += 1
    if (o.outcome === 'not_tested') {
      stats.notTested += 1
      continue
    }
    stats.tested += 1
    if (isDifficulty(o.outcome)) stats.difficulty += 1
    if (o.outcome === 'independent') stats.independent += 1
  }
  return stats
}

/**
 * `sessions` — только завершённые и целые испытания (повреждённые исключаются заранее).
 * Порядок строк — как в версии «стало», удалённые шаги — на месте, где они были в «было».
 */
export function compareVersions(
  from: InstructionVersion,
  to: InstructionVersion,
  sessions: ReadonlyArray<TrialSession>,
): VersionComparison {
  const finished = sessions.filter((s) => s.status === 'finished')
  const fromById = new Map(from.steps.map((s, i) => [s.stepId, { text: s.text, index: i, image: s.image ?? null }]))
  const toIds = new Set(to.steps.map((s) => s.stepId))

  const rows: CompareRow[] = to.steps.map((step, toIndex) => {
    const before = fromById.get(step.stepId)
    const change: StepChange = !before ? 'added' : normalizeText(before.text) === normalizeText(step.text) ? 'unchanged' : 'reworded'
    return {
      stepId: step.stepId,
      change,
      fromIndex: before?.index ?? null,
      toIndex,
      fromText: before?.text ?? null,
      toText: step.text,
      fromImage: before?.image ?? null,
      toImage: step.image ?? null,
      imageChange: before ? imageChange(before.image, step.image) : null,
      from: before ? statsFor(from, step.stepId, finished) : null,
      to: statsFor(to, step.stepId, finished),
      verdict: { kind: 'incomparable' },
    }
  })
  // Удалённые шаги вставляются после ближайшего предшествующего шага, который остался.
  from.steps.forEach((step, index) => {
    if (toIds.has(step.stepId)) return
    const row: CompareRow = {
      stepId: step.stepId,
      change: 'removed',
      fromIndex: index,
      toIndex: null,
      fromText: step.text,
      toText: null,
      fromImage: step.image ?? null,
      toImage: null,
      imageChange: null,
      from: statsFor(from, step.stepId, finished),
      to: null,
      verdict: { kind: 'incomparable' },
    }
    const previousKept = from.steps.slice(0, index).reverse().find((s) => toIds.has(s.stepId))
    const at = previousKept ? rows.findIndex((r) => r.stepId === previousKept.stepId) + 1 : 0
    // После уже вставленных удалённых шагов, чтобы сохранить их порядок.
    let position = at
    while (rows[position]?.change === 'removed') position += 1
    rows.splice(position, 0, row)
  })

  for (const row of rows) {
    if (!row.from || !row.to) continue
    if (row.from.tested < COMPARE_MIN_TESTED || row.to.tested < COMPARE_MIN_TESTED) {
      row.verdict = { kind: 'insufficient' }
      continue
    }
    // Сравниваются доли, но показываются только абсолютные числа.
    const a = row.from.difficulty * row.to.tested
    const b = row.to.difficulty * row.from.tested
    row.verdict = { kind: a > b ? 'fewer' : a < b ? 'more' : 'same' }
  }

  const trials = {
    from: finished.filter((s) => s.instructionVersionId === from.id).length,
    to: finished.filter((s) => s.instructionVersionId === to.id).length,
  }
  return { from, to, trials, rows, enoughTrials: trials.from >= COMPARE_MIN_TESTED && trials.to >= COMPARE_MIN_TESTED }
}
