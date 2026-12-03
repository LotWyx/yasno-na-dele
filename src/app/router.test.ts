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

  it('возвращает not-found для неизвестных адресов', () => {
    expect(parseRoute('#/instructions/abc')).toEqual({ name: 'not-found' })
    expect(parseRoute('#/settings')).toEqual({ name: 'not-found' })
  })
})
