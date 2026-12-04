import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  isLeaveBlocked,
  leaveWithoutSaving,
  requestLeave,
  retrySaveAndLeave,
  setLeaveGuard,
  stayOnPage,
  type LeaveGuard,
} from './leaveGuard'
import { committedHash, navigate } from './router'

function makeGuard(options: { saves: boolean[] }) {
  let dirty = true
  const attempts = [...options.saves]
  const guard: LeaveGuard = {
    isBlocking: () => dirty,
    trySave: vi.fn(async () => {
      const ok = attempts.shift() ?? false
      if (ok) dirty = false
      return ok
    }),
    canRetry: () => true,
    discard: vi.fn(() => {
      dirty = false
    }),
    describe: () => 'Правки не сохранены.',
  }
  return guard
}

let release: (() => void) | null = null
afterEach(() => {
  release?.()
  release = null
})

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('защита от ухода с несохранёнными данными (R1-01)', () => {
  it('без охранника уход разрешён сразу', async () => {
    expect(isLeaveBlocked()).toBe(false)
    await expect(requestLeave()).resolves.toBe(true)
  })

  it('если сохранить удалось, уход разрешается без вопросов', async () => {
    const guard = makeGuard({ saves: [true] })
    release = setLeaveGuard(guard)
    await expect(requestLeave()).resolves.toBe(true)
    expect(guard.trySave).toHaveBeenCalledTimes(1)
  })

  it('если сохранить не удалось, ждёт решения: «Остаться» отменяет уход', async () => {
    const guard = makeGuard({ saves: [false] })
    release = setLeaveGuard(guard)
    const answer = requestLeave()
    await tick()
    stayOnPage()
    await expect(answer).resolves.toBe(false)
    expect(isLeaveBlocked()).toBe(true)
    expect(guard.discard).not.toHaveBeenCalled()
  })

  it('«Повторить сохранение» разрешает уход после успешной записи', async () => {
    const guard = makeGuard({ saves: [false, true] })
    release = setLeaveGuard(guard)
    const answer = requestLeave()
    await tick()
    await retrySaveAndLeave()
    await expect(answer).resolves.toBe(true)
  })

  it('«Уйти без сохранения» — только по явному выбору', async () => {
    const guard = makeGuard({ saves: [false] })
    release = setLeaveGuard(guard)
    const answer = requestLeave()
    await tick()
    leaveWithoutSaving()
    await expect(answer).resolves.toBe(true)
    expect(guard.discard).toHaveBeenCalledTimes(1)
  })

  it('роутер не меняет маршрут, пока пользователь не разрешил уход', async () => {
    navigate('#/about')
    await tick()
    expect(committedHash()).toBe('#/about')

    release = setLeaveGuard(makeGuard({ saves: [false] }))
    navigate('#/')
    await tick()
    await tick()
    expect(committedHash()).toBe('#/about')
    expect(window.location.hash).toBe('#/about')

    leaveWithoutSaving()
    await tick()
    expect(committedHash()).toBe('#/')
    expect(window.location.hash).toBe('#/')
  })
})
