import { describe, expect, it } from 'vitest'
import {
  appendStepLines,
  createDraftStep,
  createEmptyDraft,
  insertStepsAt,
  isDraftBlank,
  isOnlyBlankStep,
  moveStep,
  parseStepLines,
  removeStep,
  roomForStepList,
  sameDraftContent,
  updateStepText,
} from './draft'

const steps = ['А', 'Б', 'В'].map((text) => createDraftStep(text))

describe('parseStepLines', () => {
  it('превращает каждую непустую строку в шаг и убирает маркеры списка', () => {
    const text = '1. Возьмите миску.\n\n2) Очистите банан.\n- Нарежьте   банан.\n• Перемешайте.\n   \n'
    expect(parseStepLines(text)).toEqual(['Возьмите миску.', 'Очистите банан.', 'Нарежьте банан.', 'Перемешайте.'])
  })

  it('не трогает числа внутри текста шага', () => {
    expect(parseStepLines('Добавьте 3 ложки йогурта.')).toEqual(['Добавьте 3 ложки йогурта.'])
  })
})

describe('операции над шагами', () => {
  it('перемещает шаг и сохраняет его идентификатор', () => {
    const moved = moveStep(steps, steps[0]!.stepId, 2)
    expect(moved.map((s) => s.text)).toEqual(['Б', 'В', 'А'])
    expect(moved[2]!.stepId).toBe(steps[0]!.stepId)
    expect(steps.map((s) => s.text)).toEqual(['А', 'Б', 'В'])
  })

  it('не выходит за границы списка', () => {
    expect(moveStep(steps, steps[0]!.stepId, -1)).toBe(steps)
    expect(moveStep(steps, steps[2]!.stepId, 1)).toBe(steps)
  })

  it('вставляет, изменяет и удаляет шаги', () => {
    const extra = createDraftStep('Г')
    const inserted = insertStepsAt(steps, 1, [extra])
    expect(inserted.map((s) => s.text)).toEqual(['А', 'Г', 'Б', 'В'])
    expect(updateStepText(inserted, extra.stepId, 'Д')[1]!.text).toBe('Д')
    expect(removeStep(inserted, extra.stepId)).toHaveLength(3)
  })

  it('новые шаги получают уникальные идентификаторы', () => {
    expect(new Set(steps.map((s) => s.stepId)).size).toBe(3)
  })

  it('распознаёт пустой черновик', () => {
    const draft = createEmptyDraft(crypto.randomUUID(), new Date().toISOString())
    expect(isDraftBlank(draft)).toBe(true)
    expect(isDraftBlank({ ...draft, title: ' Суп ' })).toBe(false)
  })
})

describe('вставка списка шагов (S1-06)', () => {
  const lines = (n: number) => Array.from({ length: n }, (_, i) => `Шаг ${i + 1}`)
  const MAX = 30

  it.each([
    [29, true],
    [30, true],
    [31, false],
  ])('пустая заготовка + %i строк: вставка %s', (count, allowed) => {
    const blank = [createDraftStep('')]
    expect(roomForStepList(blank, MAX)).toBe(30)
    const result = appendStepLines(blank, lines(count), MAX)
    if (allowed) {
      expect(result).toHaveLength(count)
      expect(result?.[0]?.text).toBe('Шаг 1')
    } else {
      expect(result).toBeNull()
    }
  })

  it.each([
    [29, true],
    [30, false],
  ])('один заполненный шаг + %i строк: вставка %s', (count, allowed) => {
    const filled = [createDraftStep('Возьмите миску.')]
    // Заполненный шаг не заменяется, поэтому места на один меньше.
    expect(roomForStepList(filled, MAX)).toBe(29)
    const result = appendStepLines(filled, lines(count), MAX)
    if (allowed) expect(result?.map((s) => s.text).slice(0, 2)).toEqual(['Возьмите миску.', 'Шаг 1'])
    else expect(result).toBeNull()
  })

  it('пустой шаг среди нескольких не заменяется', () => {
    const steps = [createDraftStep('Возьмите миску.'), createDraftStep('')]
    expect(isOnlyBlankStep(steps)).toBe(false)
    expect(appendStepLines(steps, ['Новый'], MAX)?.map((s) => s.text)).toEqual(['Возьмите миску.', '', 'Новый'])
  })

  it('сравнивает содержимое черновиков без служебных полей', () => {
    const a = [createDraftStep('Раз'), createDraftStep('Два')]
    const base = { title: 'Т', description: '', steps: a }
    expect(sameDraftContent(base, { ...base, steps: a.map((s) => ({ ...s })) })).toBe(true)
    expect(sameDraftContent(base, { ...base, title: 'Т2' })).toBe(false)
    expect(sameDraftContent(base, { ...base, steps: [...a].reverse() })).toBe(false)
  })
})
