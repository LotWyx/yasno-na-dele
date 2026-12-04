import { describe, expect, it } from 'vitest'
import { compareVersions } from './compare'
import { createDraftStep, draftFromVersion } from './draft'
import { buildVersion } from './publish'
import type { Outcome, TrialSession } from './trial'
import type { Draft, InstructionVersion } from './types'

const now = '2026-12-01T10:00:00.000Z'
const instructionId = crypto.randomUUID()

function v1(): InstructionVersion {
  const draft: Draft = {
    instructionId,
    title: 'Тест',
    description: '',
    steps: ['Первый.', 'Второй.', 'Третий.', 'Четвёртый.'].map((t) => createDraftStep(t)),
    baseVersionId: null,
    revision: 0,
    updatedAt: now,
  }
  return buildVersion(draft, null, 0, now)
}

function trial(version: InstructionVersion, outcomes: Array<Outcome | null>): TrialSession {
  return {
    id: crypto.randomUUID(),
    instructionId,
    instructionVersionId: version.id,
    versionNumber: version.number,
    origin: 'user',
    status: 'finished',
    currentStepId: null,
    observations: outcomes.flatMap((outcome, i) =>
      outcome ? [{ id: crypto.randomUUID(), stepId: version.steps[i]!.stepId, outcome, reasons: [], note: '', updatedAt: now }] : [],
    ),
    startedAt: now,
    finishedAt: now,
    updatedAt: now,
    revision: 1,
  }
}

describe('сравнение версий', () => {
  const first = v1()
  const draft = draftFromVersion(first, now)
  // Шаг 2 переписан, шаг 3 удалён, добавлен новый в конец, шаг 1 и 4 без изменений.
  draft.steps = [
    draft.steps[0]!,
    { ...draft.steps[1]!, text: 'Второй, уточнённый.' },
    draft.steps[3]!,
    createDraftStep('Пятый.'),
  ]
  const second = buildVersion(draft, first, 1, now)

  it('сопоставляет шаги по stepId и различает виды изменений', () => {
    const result = compareVersions(first, second, [])
    expect(result.rows.map((r) => r.change)).toEqual(['unchanged', 'reworded', 'removed', 'unchanged', 'added'])
    expect(result.rows[2]!.fromText).toBe('Третий.')
    expect(result.rows[1]!.fromText).toBe('Второй.')
  })

  it('мало испытаний — «недостаточно данных», добавленный и удалённый шаг — «несопоставимо»', () => {
    const sessions = [
      trial(first, ['prompted', 'assisted', 'independent', 'independent']),
      trial(first, ['independent', 'assisted', 'independent', 'independent']),
      trial(second, ['independent', 'independent', 'independent', 'independent']),
    ]
    const result = compareVersions(first, second, sessions)
    expect(result.trials).toEqual({ from: 2, to: 1 })
    expect(result.enoughTrials).toBe(false)
    expect(result.rows[1]).toMatchObject({ from: { tested: 2, difficulty: 2 }, to: { tested: 1, difficulty: 0 }, verdict: { kind: 'insufficient' } })
    expect(result.rows[2]!.verdict.kind).toBe('incomparable')
    expect(result.rows[4]!.verdict.kind).toBe('incomparable')
  })

  it('«не проверялось» и незавершённые испытания не считаются проверкой шага', () => {
    const running = { ...trial(second, ['assisted', null, null, null]), status: 'in_progress' as const, finishedAt: null }
    const sessions = [
      ...[0, 1, 2].map(() => trial(first, ['not_tested', 'assisted', null, null])),
      ...[0, 1, 2].map(() => trial(second, ['independent', 'independent', null, null])),
      running,
    ]
    const result = compareVersions(first, second, sessions)
    expect(result.rows[0]).toMatchObject({ from: { tested: 0, notTested: 3 }, verdict: { kind: 'insufficient' } })
    expect(result.rows[1]).toMatchObject({ from: { tested: 3, difficulty: 3 }, to: { tested: 3, difficulty: 0 }, verdict: { kind: 'fewer' } })
    expect(result.trials.to).toBe(3)
  })

  it('показывает абсолютные числа по всем пяти исходам и испытания без отметки', () => {
    const sessions = [
      trial(first, ['independent', 'prompted', null, null]),
      trial(first, ['not_tested', 'assisted', null, null]),
      trial(first, ['independent', 'not_completed', null, null]),
      trial(first, [null, 'independent', null, null]),
    ]
    const row = compareVersions(first, second, sessions).rows[1]!
    expect(row.from).toMatchObject({
      trials: 4,
      tested: 4,
      unmarked: 0,
      outcomes: { independent: 1, prompted: 1, assisted: 1, not_completed: 1, not_tested: 0 },
    })
    expect(compareVersions(first, second, sessions).rows[0]!.from).toMatchObject({
      trials: 4,
      tested: 2,
      notTested: 1,
      unmarked: 1,
      outcomes: { independent: 2, not_tested: 1 },
    })
  })
})
