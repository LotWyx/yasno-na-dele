import { describe, expect, it } from 'vitest'
import { parseRoute, paths } from './router'

const id = '1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed'

describe('parseRoute', () => {
  it('разбирает основные адреса', () => {
    expect(parseRoute('')).toEqual({ name: 'library' })
    expect(parseRoute(paths.about())).toEqual({ name: 'about' })
    expect(parseRoute(paths.instruction(id))).toEqual({ name: 'instruction', id })
    expect(parseRoute(paths.instruction(id, 2))).toEqual({ name: 'instruction', id, version: 2 })
    expect(parseRoute(paths.editor(id))).toEqual({ name: 'editor', id })
  })

  it('разбирает адреса третьего этапа', () => {
    const step = '2c9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed'
    expect(parseRoute(paths.editor(id, step))).toEqual({ name: 'editor', id, stepId: step })
    expect(parseRoute(paths.issues(id))).toEqual({ name: 'issues', id })
    expect(parseRoute(paths.trials(id))).toEqual({ name: 'trials', id })
    expect(parseRoute(`#/instructions/${id}/trials/extra`)).toEqual({ name: 'not-found' })
    expect(parseRoute(paths.exportData(id))).toEqual({ name: 'export', id })
    expect(parseRoute(paths.compare(id))).toEqual({ name: 'compare', id })
    expect(parseRoute(paths.compare(id, 1, 2))).toEqual({ name: 'compare', id, from: 1, to: 2 })
    expect(parseRoute(paths.importData())).toEqual({ name: 'import' })
    expect(parseRoute(`#/instructions/${id}/edit/not-a-step`)).toEqual({ name: 'not-found' })
  })

  it('возвращает not-found для неизвестных адресов', () => {
    expect(parseRoute('#/instructions/abc')).toEqual({ name: 'not-found' })
    expect(parseRoute('#/settings')).toEqual({ name: 'not-found' })
  })
})
