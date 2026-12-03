import Dexie, { type EntityTable } from 'dexie'
import type { Draft, Instruction, InstructionVersion } from '../domain/types'

export class ImmutableVersionError extends Error {
  constructor() {
    super('Опубликованная версия неизменяема. Создайте новую версию.')
    this.name = 'ImmutableVersionError'
  }
}

/**
 * Локальная база в IndexedDB.
 * Схема 1 — инструкции, версии, черновики. Испытания, наблюдения и задачи
 * редактора будут добавлены отдельными версиями схемы.
 */
export class YasnoDatabase extends Dexie {
  instructions!: EntityTable<Instruction, 'id'>
  versions!: EntityTable<InstructionVersion, 'id'>
  drafts!: EntityTable<Draft, 'instructionId'>

  constructor(name = 'yasno-na-dele') {
    super(name)
    this.version(1).stores({
      instructions: 'id, origin, updatedAt',
      versions: 'id, instructionId, &[instructionId+number]',
      drafts: 'instructionId',
    })

    // Опубликованные версии нельзя изменить через приложение: любая попытка — ошибка.
    this.versions.hook('updating', () => {
      throw new ImmutableVersionError()
    })
  }
}

export const db = new YasnoDatabase()
