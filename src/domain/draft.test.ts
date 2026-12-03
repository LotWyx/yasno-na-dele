import { describe, expect, it } from 'vitest'
import { createDraftStep, insertStepsAt, isDraftBlank, moveStep, parseStepLines, removeStep, updateStepText, createEmptyDraft } from './draft'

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
