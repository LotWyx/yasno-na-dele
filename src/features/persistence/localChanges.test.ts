import { describe, expect, it } from 'vitest'
import { LocalChanges } from './localChanges'

describe('LocalChanges — жизненный цикл локальных правок', () => {
  it('пока запись не подтверждена, правки считаются неподтверждёнными', async () => {
    const changes = new LocalChanges()
    changes.markChanged()
    let release!: () => void
    const write = changes.write(() => new Promise<void>((resolve) => (release = resolve)))
    // Правка отдана в запись, но транзакция ещё идёт.
    expect(changes.dirty).toBe(false)
    expect(changes.writing).toBe(true)
    expect(changes.unconfirmed).toBe(true)
    release()
    await write
    expect(changes.unconfirmed).toBe(false)
  })

  it('ошибка записи возвращает правки в локальные', async () => {
    const changes = new LocalChanges()
    changes.markChanged()
    await expect(changes.write(() => Promise.reject(new Error('отказ')))).rejects.toThrow('отказ')
    expect(changes.dirty).toBe(true)
    expect(changes.writing).toBe(false)
  })

  it('операция без новых правок (завершение) тоже держит уход, но не помечает правки', async () => {
    const changes = new LocalChanges()
    let release!: () => void
    const run = changes.track(() => new Promise<void>((resolve) => (release = resolve)))
    expect(changes.unconfirmed).toBe(true)
    release()
    await run
    expect(changes.unconfirmed).toBe(false)
    await expect(changes.track(() => Promise.reject(new Error('отказ')))).rejects.toThrow()
    expect(changes.dirty).toBe(false)
  })

  it('очередь выполняет задачи по одной и не обрывается на ошибке', async () => {
    const changes = new LocalChanges()
    const order: string[] = []
    const a = changes.enqueue(async () => {
      await new Promise((r) => setTimeout(r, 10))
      order.push('a')
      throw new Error('a')
    })
    const b = changes.enqueue(async () => {
      order.push('b')
    })
    await expect(a).rejects.toThrow('a')
    await b
    await changes.settled()
    expect(order).toEqual(['a', 'b'])
  })
})
