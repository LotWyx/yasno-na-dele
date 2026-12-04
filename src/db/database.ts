import Dexie, { type EntityTable } from 'dexie'
import type { Issue } from '../domain/issues'
import type { TrialSession } from '../domain/trial'
import type { Draft, Instruction, InstructionVersion } from '../domain/types'

export class ImmutableVersionError extends Error {
  constructor() {
    super('Опубликованная версия неизменяема. Создайте новую версию.')
    this.name = 'ImmutableVersionError'
  }
}

/**
 * Локальная база в IndexedDB.
 * Схема 1 — инструкции, версии, черновики.
 * Схема 2 — испытания (наблюдения хранятся внутри испытания: одна запись — одна атомарная единица).
 * Схема 3 — задачи редактору по шагам. Только новая таблица: прежние записи не переписываются.
 *   Одна задача на шаг опубликованной версии (уникальный индекс [instructionVersionId+stepId]).
 */
export class YasnoDatabase extends Dexie {
  instructions!: EntityTable<Instruction, 'id'>
  versions!: EntityTable<InstructionVersion, 'id'>
  drafts!: EntityTable<Draft, 'instructionId'>
  sessions!: EntityTable<TrialSession, 'id'>
  issues!: EntityTable<Issue, 'id'>

  constructor(name = 'yasno-na-dele') {
    super(name)
    this.version(1).stores({
      instructions: 'id, origin, updatedAt',
      versions: 'id, instructionId, &[instructionId+number]',
      drafts: 'instructionId',
    })
    this.version(2).stores({
      sessions: 'id, instructionId, instructionVersionId, status, updatedAt',
    })
    this.version(3).stores({
      issues: 'id, instructionId, &[instructionVersionId+stepId], status, updatedAt',
    })

    // Опубликованные версии нельзя изменить через приложение: любая попытка — ошибка.
    this.versions.hook('updating', () => {
      throw new ImmutableVersionError()
    })
  }
}

export const db = new YasnoDatabase()
