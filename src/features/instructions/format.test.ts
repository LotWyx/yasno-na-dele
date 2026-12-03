import { describe, expect, it } from 'vitest'
import { countSteps, plural } from './format'

describe('plural', () => {
  it('склоняет по правилам русского языка', () => {
    const forms = ['шаг', 'шага', 'шагов'] as const
    expect([1, 2, 5, 11, 12, 21, 22, 25, 111].map((n) => plural(n, forms))).toEqual([
      'шаг', 'шага', 'шагов', 'шагов', 'шагов', 'шаг', 'шага', 'шагов', 'шагов',
    ])
    expect(countSteps(3)).toBe('3 шага')
  })
})
