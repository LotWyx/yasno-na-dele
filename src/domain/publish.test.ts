import { describe, expect, it } from 'vitest'
import { isVersionIntact } from './checksum'
import { diffContent } from './diff'
import { createDraftStep, draftFromVersion, moveStep } from './draft'
import { buildVersion, PublishValidationError, validateDraftForPublish } from './publish'
import type { Draft } from './types'

const now = '2026-12-03T10:00:00.000Z'

function makeDraft(texts: string[], title = 'Бутерброд'): Draft {
  return {
    instructionId: crypto.randomUUID(),
    title,
    description: '',
    steps: texts.map((text) => createDraftStep(text)),
    baseVersionId: null,
    revision: 0,
    updatedAt: now,
  }
}

describe('validateDraftForPublish', () => {
  it('принимает корректный черновик', () => {
    expect(validateDraftForPublish(makeDraft(['Возьмите хлеб.', 'Намажьте масло.']), null)).toEqual([])
  })

  it('требует название и не меньше двух шагов', () => {
    const codes = validateDraftForPublish(makeDraft(['Один шаг'], '   '), null).map((p) => p.code)
    expect(codes).toEqual(['title-empty', 'too-few-steps'])
  })

  it('указывает на пустой шаг по его идентификатору', () => {
    const draft = makeDraft(['Шаг', '  ', 'Шаг'])
    const [problem] = validateDraftForPublish(draft, null)
    expect(problem?.code).toBe('step-empty')
    expect(problem?.target).toEqual({ kind: 'step', stepId: draft.steps[1]!.stepId })
  })

  it('не публикует копию без изменений', () => {
    const v1 = buildVersion(makeDraft(['А', 'Б']), null, 0, now)
    const codes = validateDraftForPublish(draftFromVersion(v1, now), v1).map((p) => p.code)
    expect(codes).toEqual(['no-changes'])
  })
})

describe('buildVersion', () => {
  it('нормализует текст, нумерует шаги и считает контрольную сумму', () => {
    const version = buildVersion(makeDraft(['  Возьмите   хлеб. ', 'Намажьте масло.']), null, 0, now)
    expect(version.number).toBe(1)
    expect(version.steps.map((s) => [s.order, s.text])).toEqual([[0, 'Возьмите хлеб.'], [1, 'Намажьте масло.']])
    expect(isVersionIntact(version)).toBe(true)
  })

  it('возвращает замороженный объект', () => {
    const version = buildVersion(makeDraft(['А', 'Б']), null, 0, now)
    expect(Object.isFrozen(version)).toBe(true)
    expect(Object.isFrozen(version.steps[0])).toBe(true)
    expect(() => {
      ;(version.steps[0] as { text: string }).text = 'Подмена'
    }).toThrow(TypeError)
  })

  it('контрольная сумма замечает подмену текста', () => {
    const version = buildVersion(makeDraft(['А', 'Б']), null, 0, now)
    const tampered = { ...version, steps: [{ ...version.steps[0]!, text: 'Другое' }, version.steps[1]!] }
    expect(isVersionIntact(tampered)).toBe(false)
  })

  it('бросает ошибку с перечнем проблем', () => {
    expect(() => buildVersion(makeDraft(['А'], ''), null, 0, now)).toThrow(PublishValidationError)
  })

  it('черновик новой версии сохраняет stepId, а v1 не меняется', () => {
    const v1 = buildVersion(makeDraft(['А', 'Б', 'В']), null, 0, now)
    const draft = draftFromVersion(v1, now)
    draft.steps[1] = { ...draft.steps[1]!, text: 'Б уточнённое' }
    const v2 = buildVersion(draft, v1, v1.number, now)
    expect(v2.number).toBe(2)
    expect(v2.steps.map((s) => s.stepId)).toEqual(v1.steps.map((s) => s.stepId))
    expect(v1.steps[1]!.text).toBe('Б')
  })
})

describe('diffContent', () => {
  it('сопоставляет шаги по stepId, а не по позиции', () => {
    const v1 = buildVersion(makeDraft(['А', 'Б', 'В']), null, 0, now)
    const draft = draftFromVersion(v1, now)
    // Удаляем «Б» и вставляем новый шаг на его место.
    const replacement = createDraftStep('Новый')
    draft.steps = [draft.steps[0]!, replacement, draft.steps[2]!]
    const diff = diffContent(v1, draft)
    expect([...diff.added]).toEqual([replacement.stepId])
    expect(diff.changed.size).toBe(0)
    expect(diff.removed.map((r) => r.text)).toEqual(['Б'])
    expect(diff.reordered).toBe(false)
  })

  it('замечает перестановку и правку текста', () => {
    const v1 = buildVersion(makeDraft(['А', 'Б']), null, 0, now)
    const draft = draftFromVersion(v1, now)
    draft.steps = moveStep(draft.steps, draft.steps[0]!.stepId, 1)
    draft.steps[0] = { ...draft.steps[0]!, text: 'Б2' }
    const diff = diffContent(v1, draft)
    expect(diff.reordered).toBe(true)
    expect(diff.changed.get(v1.steps[1]!.stepId)).toBe('Б')
    expect(diff.hasChanges).toBe(true)
  })

  it('пробелы не считаются изменением', () => {
    const v1 = buildVersion(makeDraft(['А б', 'В']), null, 0, now)
    const draft = draftFromVersion(v1, now)
    draft.steps[0] = { ...draft.steps[0]!, text: '  А   б ' }
    expect(diffContent(v1, draft).hasChanges).toBe(false)
  })
})
