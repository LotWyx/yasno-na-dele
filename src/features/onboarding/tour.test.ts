import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { YasnoDatabase } from '../../db/database'
import { createInstruction, loadLibrary } from '../../db/repository'
import { loadDemo, removeDemo, restoreDemo } from '../demo/demo'
import { TOUR_STEPS, tourDataOf } from './tourSteps'
import { TOUR_STORAGE_KEY, useTour } from './tourStore'

let db: YasnoDatabase

beforeEach(() => {
  db = new YasnoDatabase(`test-${crypto.randomUUID()}`)
  window.localStorage.clear()
  useTour.setState({ status: 'idle', step: 0, pending: null })
})
afterEach(async () => {
  await db.delete()
})

describe('данные знакомства', () => {
  it('без примера знакомству не на чем строиться', async () => {
    await createInstruction(db)
    expect(tourDataOf(await loadLibrary(db))).toBeNull()
    expect(tourDataOf(null)).toBeNull()
  })

  it('берёт шаг 3 примера и считает затруднения по завершённым испытаниям: 3 из 3 → 0 из 3', async () => {
    await loadDemo(db)
    const data = tourDataOf(await loadLibrary(db))
    expect(data).not.toBeNull()
    expect(data!.instruction.origin).toBe('demo')
    expect(data!.textV1).not.toBe(data!.textV2)
    expect(data!.trialId).not.toBeNull()
    expect(data!.counts).toEqual({ v1: [3, 3], v2: [0, 3] })
  })

  it('пример без испытаний — неполный; восстановление заменяет только пример, свои инструкции на месте', async () => {
    const own = await createInstruction(db)
    const demoId = await loadDemo(db)
    expect(tourDataOf(await loadLibrary(db))!.complete).toBe(true)
    await db.sessions.where('instructionId').equals(demoId).delete()
    const broken = tourDataOf(await loadLibrary(db))!
    expect(broken.complete).toBe(false)
    expect(broken.trialId).toBeNull()
    // Повторная загрузка существующий пример не трогает — поэтому нужен явный «Восстановить пример».
    expect(await loadDemo(db)).toBe(demoId)
    expect(tourDataOf(await loadLibrary(db))!.complete).toBe(false)
    const restoredId = await restoreDemo(db)
    const after = await loadLibrary(db)
    expect(tourDataOf(after)!.complete).toBe(true)
    expect(after.instructions.filter((i) => i.origin === 'demo').map((i) => i.id)).toEqual([restoredId])
    expect(after.instructions.some((i) => i.id === own.instruction.id)).toBe(true)
  })

  it('только читает базу: повторный расчёт не меняет данных; после удаления примера — null', async () => {
    await loadDemo(db)
    const before = await loadLibrary(db)
    tourDataOf(before)
    const after = await loadLibrary(db)
    expect(after.instructions.length).toBe(before.instructions.length)
    expect(after.sessions.length).toBe(before.sessions.length)
    await removeDemo(db)
    expect(tourDataOf(await loadLibrary(db))).toBeNull()
  })

  it('семь этапов; каждый ведёт на экран примера, кроме последнего — библиотеки', async () => {
    await loadDemo(db)
    const data = tourDataOf(await loadLibrary(db))!
    expect(TOUR_STEPS.length).toBe(7)
    TOUR_STEPS.forEach((step, i) => {
      const href = step.href(data)
      expect(href.startsWith('#/')).toBe(true)
      if (i === TOUR_STEPS.length - 1) expect(href).toBe('#/')
      else if (!href.startsWith('#/trials/')) expect(href).toContain(data.instruction.id)
    })
  })

  it('цели этапов — устойчивые атрибуты data-tour и id записей примера, а не классы и не текст', async () => {
    await loadDemo(db)
    const data = tourDataOf(await loadLibrary(db))!
    const targets = TOUR_STEPS.map((step) => {
      const target = step.target(data)
      return target === null || typeof target === 'string' ? target : target.join(' , ')
    })
    expect(targets.every((t) => t !== null)).toBe(true)
    for (const target of targets) {
      expect(target).toMatch(/\[data-tour="[a-z-]+"\]/)
      expect(target).not.toMatch(/(^|\s)\.[a-z]/)
    }
    // Шаг, испытание, замечание и сравнение — по id шага примера; замечание — ещё и по id версии 1.
    for (const i of [0, 1, 2, 4, 5]) expect(targets[i]).toContain(data.stepId)
    expect(targets[2]).toContain(data.v1.id)
    expect(targets[3]).toContain('[data-tour="issue-task"]')
    expect(targets[2]).toContain('[data-tour="issue-evidence"]')
    expect(targets[6]).toContain('[data-tour="create-instruction"]')
  })
})

describe('состояние знакомства', () => {
  it('сохраняется в localStorage и переживает перезагрузку', () => {
    useTour.getState().start()
    useTour.getState().go(3)
    expect(JSON.parse(window.localStorage.getItem(TOUR_STORAGE_KEY)!)).toEqual({ status: 'active', step: 3 })
    // Адрес перехода живёт только в памяти: после перезагрузки экран этапа восстанавливается по номеру этапа.
    useTour.getState().setPending('/issues')
    expect(JSON.parse(window.localStorage.getItem(TOUR_STORAGE_KEY)!)).toEqual({ status: 'active', step: 3 })
    useTour.getState().finish()
    expect(JSON.parse(window.localStorage.getItem(TOUR_STORAGE_KEY)!)).toEqual({ status: 'done', step: 0 })
    expect(useTour.getState().pending).toBeNull()
  })

  it('отрицательный этап не принимается; повторный запуск начинает с первого этапа', () => {
    useTour.getState().start()
    useTour.getState().go(-4)
    expect(useTour.getState().step).toBe(0)
    useTour.getState().go(5)
    useTour.getState().finish()
    useTour.getState().start()
    expect(useTour.getState()).toMatchObject({ status: 'active', step: 0 })
  })

  it('испорченная запись из другой вкладки сбрасывает знакомство, а не ломает приложение', () => {
    window.localStorage.setItem(TOUR_STORAGE_KEY, '{не json')
    window.dispatchEvent(new StorageEvent('storage', { key: TOUR_STORAGE_KEY }))
    expect(useTour.getState()).toMatchObject({ status: 'idle', step: 0 })
    window.localStorage.setItem(TOUR_STORAGE_KEY, JSON.stringify({ status: 'active', step: 2.5 }))
    window.dispatchEvent(new StorageEvent('storage', { key: TOUR_STORAGE_KEY }))
    expect(useTour.getState()).toMatchObject({ status: 'active', step: 0 })
  })
})
