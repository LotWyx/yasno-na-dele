import Dexie, { type EntityTable } from 'dexie'
import type { Issue } from '../domain/issues'
import type { MediaAsset } from '../domain/media'
import type { TrialSession } from '../domain/trial'
import type { Draft, Instruction, InstructionVersion } from '../domain/types'

export class ImmutableVersionError extends Error {
  constructor() {
    super('Опубликованная версия неизменяема. Создайте новую версию.')
    this.name = 'ImmutableVersionError'
  }
}

export class ImmutableMediaError extends Error {
  constructor() {
    super('Сохранённое изображение не изменяется. Добавьте новое.')
    this.name = 'ImmutableMediaError'
  }
}

/**
 * Локальная база в IndexedDB.
 * Схема 1 — инструкции, версии, черновики.
 * Схема 2 — испытания (наблюдения хранятся внутри испытания: одна запись — одна атомарная единица).
 * Схема 3 — задачи редактору по шагам. Только новая таблица: прежние записи не переписываются.
 *   Одна задача на шаг опубликованной версии (уникальный индекс [instructionVersionId+stepId]).
 * Схема 4 — изображения шагов (media). Только новая таблица: прежние записи не переписываются,
 *   у старых версий изображений нет. Одно содержимое — одна запись (уникальный индекс contentHash).
 */
export class YasnoDatabase extends Dexie {
  instructions!: EntityTable<Instruction, 'id'>
  versions!: EntityTable<InstructionVersion, 'id'>
  drafts!: EntityTable<Draft, 'instructionId'>
  sessions!: EntityTable<TrialSession, 'id'>
  issues!: EntityTable<Issue, 'id'>
  media!: EntityTable<MediaAsset, 'id'>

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
    this.version(4).stores({
      media: 'id, &contentHash, createdAt',
    })
    // Хеш больше не уникален: изображение из файла сохраняет свой id (на него ссылаются версии),
    // даже если на устройстве уже есть такая же картинка под другим id. Записи не меняются.
    this.version(5).stores({
      media: 'id, contentHash, createdAt',
    })

    // Опубликованные версии нельзя изменить через приложение: любая попытка — ошибка.
    this.versions.hook('updating', () => {
      throw new ImmutableVersionError()
    })
    // Изображение, на которое ссылается версия, тоже неизменяемо: замена — это новая запись.
    this.media.hook('updating', () => {
      throw new ImmutableMediaError()
    })
  }
}

export const db = new YasnoDatabase()
