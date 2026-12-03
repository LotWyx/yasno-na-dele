import { isVersionIntact } from '../domain/checksum'
import { createEmptyDraft, draftFromVersion, isDraftBlank, normalizeText } from '../domain/draft'
import { createId, nowIso } from '../domain/ids'
import { buildVersion, deepFreeze } from '../domain/publish'
import {
  draftSchema,
  instructionSchema,
  instructionVersionSchema,
  LIMITS,
  type Draft,
  type Instruction,
  type InstructionVersion,
  type Origin,
} from '../domain/types'
import type { YasnoDatabase } from './database'

export type LibrarySnapshot = {
  instructions: Instruction[]
  /** Версии, отсортированные по инструкции и номеру. Заморожены. */
  versions: ReadonlyArray<Readonly<InstructionVersion>>
  drafts: Draft[]
  /** id версий, у которых контрольная сумма не совпала с содержимым. */
  tamperedVersionIds: Set<string>
  /** Записи, которые не прошли проверку схемы и не показаны. */
  invalidRecords: number
}

export class StaleDraftError extends Error {
  constructor() {
    super('После начала этого черновика уже опубликована другая версия. Обновите страницу.')
    this.name = 'StaleDraftError'
  }
}

export class NotFoundError extends Error {
  constructor(what: string) {
    super(`${what} не найдена.`)
    this.name = 'NotFoundError'
  }
}

export async function loadLibrary(db: YasnoDatabase): Promise<LibrarySnapshot> {
  const [rawInstructions, rawVersions, rawDrafts] = await Promise.all([
    db.instructions.toArray(),
    db.versions.toArray(),
    db.drafts.toArray(),
  ])
  let invalidRecords = 0
  const keepValid = <T>(items: unknown[], parse: (value: unknown) => { success: boolean; data?: T }) =>
    items.flatMap((item) => {
      const result = parse(item)
      if (result.success && result.data !== undefined) return [result.data]
      invalidRecords += 1
      return []
    })

  const instructions = keepValid(rawInstructions, (v) => instructionSchema.safeParse(v))
  const versions = keepValid(rawVersions, (v) => instructionVersionSchema.safeParse(v))
    .sort((a, b) => a.instructionId.localeCompare(b.instructionId) || a.number - b.number)
    .map((version) => deepFreeze(version))
  const drafts = keepValid(rawDrafts, (v) => draftSchema.safeParse(v))

  const tamperedVersionIds = new Set(versions.filter((v) => !isVersionIntact(v)).map((v) => v.id))
  return { instructions, versions, drafts, tamperedVersionIds, invalidRecords }
}

async function versionsOf(db: YasnoDatabase, instructionId: string): Promise<InstructionVersion[]> {
  const list = await db.versions.where('instructionId').equals(instructionId).toArray()
  return list.sort((a, b) => a.number - b.number)
}

export async function createInstruction(
  db: YasnoDatabase,
  origin: Origin = 'user',
): Promise<{ instruction: Instruction; draft: Draft }> {
  const now = nowIso()
  const instruction: Instruction = {
    id: createId(),
    title: '',
    description: '',
    origin,
    createdAt: now,
    updatedAt: now,
  }
  const draft = createEmptyDraft(instruction.id, now)
  await db.transaction('rw', db.instructions, db.drafts, async () => {
    await db.instructions.add(instruction)
    await db.drafts.add(draft)
  })
  return { instruction, draft }
}

/** Сохраняет черновик и синхронизирует рабочее название инструкции. */
export async function saveDraft(db: YasnoDatabase, draft: Draft): Promise<Draft> {
  const stored = draftSchema.parse({ ...draft, updatedAt: nowIso() })
  await db.transaction('rw', db.instructions, db.drafts, db.versions, async () => {
    const instruction = await db.instructions.get(stored.instructionId)
    if (!instruction) throw new NotFoundError('Инструкция')
    const latest = (await versionsOf(db, stored.instructionId)).at(-1)
    await db.drafts.put(stored)
    await db.instructions.put({
      ...instruction,
      title: normalizeText(stored.title).slice(0, LIMITS.titleMax) || latest?.title || '',
      description: normalizeText(stored.description).slice(0, LIMITS.descriptionMax),
      updatedAt: stored.updatedAt,
    })
  })
  return stored
}

/** Возвращает существующий черновик или создаёт его из последней версии. */
export async function openDraft(db: YasnoDatabase, instructionId: string): Promise<Draft> {
  return db.transaction('rw', db.instructions, db.drafts, db.versions, async () => {
    const existing = await db.drafts.get(instructionId)
    if (existing) return draftSchema.parse(existing)
    const instruction = await db.instructions.get(instructionId)
    if (!instruction) throw new NotFoundError('Инструкция')
    const latest = (await versionsOf(db, instructionId)).at(-1)
    const draft = latest ? draftFromVersion(latest, nowIso()) : createEmptyDraft(instructionId, nowIso())
    await db.drafts.add(draft)
    return draft
  })
}

/**
 * Публикует черновик как следующую версию. Черновик удаляется,
 * текст версии после этого не меняется.
 */
export async function publishDraft(db: YasnoDatabase, instructionId: string): Promise<InstructionVersion> {
  return db.transaction('rw', db.instructions, db.drafts, db.versions, async () => {
    const draft = await db.drafts.get(instructionId)
    if (!draft) throw new NotFoundError('Черновик')
    const instruction = await db.instructions.get(instructionId)
    if (!instruction) throw new NotFoundError('Инструкция')

    const latest = (await versionsOf(db, instructionId)).at(-1) ?? null
    if (draft.baseVersionId !== (latest?.id ?? null)) throw new StaleDraftError()

    const version = buildVersion(draft, latest, latest?.number ?? 0, nowIso())
    // add(), а не put(): существующую запись перезаписать нельзя.
    await db.versions.add(version)
    await db.drafts.delete(instructionId)
    await db.instructions.put({
      ...instruction,
      title: version.title,
      description: version.description,
      updatedAt: version.createdAt,
    })
    return version
  })
}

/** Удаляет черновик. Если опубликованных версий нет, удаляется и сама инструкция. */
export async function discardDraft(db: YasnoDatabase, instructionId: string): Promise<'draft' | 'instruction'> {
  return db.transaction('rw', db.instructions, db.drafts, db.versions, async () => {
    const latest = (await versionsOf(db, instructionId)).at(-1)
    if (!latest) {
      await db.drafts.delete(instructionId)
      await db.instructions.delete(instructionId)
      return 'instruction'
    }
    await db.drafts.delete(instructionId)
    const instruction = await db.instructions.get(instructionId)
    if (instruction) {
      await db.instructions.put({ ...instruction, title: latest.title, description: latest.description })
    }
    return 'draft'
  })
}

/** Удаляет инструкцию вместе со всеми версиями и черновиком. */
export async function deleteInstruction(db: YasnoDatabase, instructionId: string): Promise<void> {
  await db.transaction('rw', db.instructions, db.drafts, db.versions, async () => {
    await db.versions.where('instructionId').equals(instructionId).delete()
    await db.drafts.delete(instructionId)
    await db.instructions.delete(instructionId)
  })
}

/** Убирает инструкции, которые создали и бросили, не написав ни строки. */
export async function removeAbandonedInstructions(db: YasnoDatabase): Promise<number> {
  return db.transaction('rw', db.instructions, db.drafts, db.versions, async () => {
    let removed = 0
    for (const draft of await db.drafts.toArray()) {
      const hasVersions = (await db.versions.where('instructionId').equals(draft.instructionId).count()) > 0
      if (!hasVersions && isDraftBlank(draft)) {
        await db.drafts.delete(draft.instructionId)
        await db.instructions.delete(draft.instructionId)
        removed += 1
      }
    }
    return removed
  })
}
