import { isVersionIntact, versionAssetIds } from '../domain/checksum'
import { createEmptyDraft, draftFromVersion, isDraftBlank, normalizeText, sameDraftContent } from '../domain/draft'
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
import { issueSchema, type Issue } from '../domain/issues'
import { trialSessionSchema, validateTrialRecord, type TrialSession } from '../domain/trial'
import type { YasnoDatabase } from './database'
import { assertImagesPresent, checkStepImages, MediaUnavailableError } from './media'

export type LibrarySnapshot = {
  instructions: Instruction[]
  /** Версии, отсортированные по инструкции и номеру. Заморожены. */
  versions: ReadonlyArray<Readonly<InstructionVersion>>
  drafts: Draft[]
  /** Испытания, от новых к старым. */
  sessions: TrialSession[]
  /**
   * Испытания, не прошедшие единую проверку целостности (`validateTrialRecord`): их нельзя
   * продолжать и учитывать в замечаниях и сравнении. Записи не удаляются.
   */
  corruptSessionIds: Set<string>
  /** Задачи редактору. */
  issues: Issue[]
  /** id версий, у которых контрольная сумма не совпала с содержимым. */
  tamperedVersionIds: Set<string>
  /**
   * id версий, у которых нет хотя бы одного изображения в этом браузере (например, загружена
   * не вся часть файла). Такая версия не считается готовой: испытание по ней не начинается.
   */
  mediaMissingVersionIds: Set<string>
  /** Записи, которые не прошли проверку схемы и не показаны. */
  invalidRecords: number
}

export class StaleDraftError extends Error {
  constructor() {
    super('После начала этого черновика уже опубликована другая версия. Обновите страницу.')
    this.name = 'StaleDraftError'
  }
}

export type DraftConflictReason =
  /** Черновик сохранили в другой вкладке после того, как здесь начали правки. */
  | 'changed'
  /** Черновика больше нет: его опубликовали или удалили в другой вкладке. */
  | 'draft-gone'
  /** Инструкцию удалили в другой вкладке. */
  | 'instruction-gone'

export class DraftConflictError extends Error {
  readonly reason: DraftConflictReason
  /** Черновик в базе на момент конфликта (для reason = 'changed'). */
  readonly stored: Draft | null

  constructor(reason: DraftConflictReason, stored: Draft | null) {
    super(
      reason === 'changed'
        ? 'Черновик изменён в другой вкладке.'
        : reason === 'draft-gone'
          ? 'Черновик опубликован или удалён в другой вкладке.'
          : 'Инструкция удалена в другой вкладке.',
    )
    this.name = 'DraftConflictError'
    this.reason = reason
    this.stored = stored
  }
}

/** Содержимое для публикации не совпадает с сохранённым черновиком. */
export class DraftNotSavedError extends Error {
  constructor() {
    super('Последние правки не сохранены. Публикация отменена, текст на экране не изменился.')
    this.name = 'DraftNotSavedError'
  }
}

export class NotFoundError extends Error {
  constructor(what: string) {
    super(`${what} не найдена.`)
    this.name = 'NotFoundError'
  }
}

export async function loadLibrary(db: YasnoDatabase): Promise<LibrarySnapshot> {
  const [rawInstructions, rawVersions, rawDrafts, rawSessions, rawIssues, mediaKeys] = await Promise.all([
    db.instructions.toArray(),
    db.versions.toArray(),
    db.drafts.toArray(),
    db.sessions.toArray(),
    db.issues.toArray(),
    // Только ключи: сами изображения в снимок не читаются.
    db.media.toCollection().primaryKeys(),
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
  const sessions = keepValid(rawSessions, (v) => trialSessionSchema.safeParse(v)).sort((a, b) =>
    b.startedAt.localeCompare(a.startedAt),
  )

  const issues = keepValid(rawIssues, (v) => issueSchema.safeParse(v))

  const tamperedVersionIds = new Set(versions.filter((v) => !isVersionIntact(v)).map((v) => v.id))
  const mediaIds = new Set(mediaKeys)
  const mediaMissingVersionIds = new Set(
    versions.filter((v) => versionAssetIds(v).some((assetId) => !mediaIds.has(assetId))).map((v) => v.id),
  )
  // Тот же контракт целостности, что при открытии испытания: списки и замечания не опираются на повреждённое.
  const versionById = new Map(versions.map((v) => [v.id, v]))
  const instructionIds = new Set(instructions.map((i) => i.id))
  const corruptSessionIds = new Set(
    sessions
      .filter((s) => {
        const version = versionById.get(s.instructionVersionId)
        return !version || validateTrialRecord(s, version, instructionIds.has(s.instructionId)).length > 0
      })
      .map((s) => s.id),
  )
  return {
    instructions,
    versions,
    drafts,
    sessions,
    corruptSessionIds,
    issues,
    tamperedVersionIds,
    mediaMissingVersionIds,
    invalidRecords,
  }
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

/**
 * Сохраняет черновик и синхронизирует рабочее название инструкции.
 *
 * Оптимистичная блокировка: `draft.revision` — ревизия, от которой начаты правки.
 * Если в базе уже другая ревизия (черновик сохранила другая вкладка), запись
 * не выполняется и бросается DraftConflictError — чужие правки не затираются.
 * Возвращает сохранённый черновик с новой ревизией.
 */
export async function saveDraft(db: YasnoDatabase, draft: Draft): Promise<Draft> {
  const candidate = draftSchema.parse(draft)
  return db.transaction('rw', db.instructions, db.drafts, db.versions, async () => {
    const instruction = await db.instructions.get(candidate.instructionId)
    if (!instruction) throw new DraftConflictError('instruction-gone', null)
    const raw = await db.drafts.get(candidate.instructionId)
    if (!raw) throw new DraftConflictError('draft-gone', null)
    const existing = draftSchema.parse(raw)
    if (existing.revision !== candidate.revision) throw new DraftConflictError('changed', existing)

    const stored: Draft = { ...candidate, revision: existing.revision + 1, updatedAt: nowIso() }
    const latest = (await versionsOf(db, stored.instructionId)).at(-1)
    await db.drafts.put(stored)
    await db.instructions.put({
      ...instruction,
      title: normalizeText(stored.title).slice(0, LIMITS.titleMax) || latest?.title || '',
      description: normalizeText(stored.description).slice(0, LIMITS.descriptionMax),
      updatedAt: stored.updatedAt,
    })
    return stored
  })
}

type DraftContent = Pick<Draft, 'title' | 'description' | 'steps'>

/**
 * Черновик закрыли в другой вкладке (опубликовали или удалили), а здесь остались правки.
 * Создаёт новый черновик с этим содержимым от последней опубликованной версии.
 */
export async function reopenDraftWith(db: YasnoDatabase, instructionId: string, content: DraftContent): Promise<Draft> {
  return db.transaction('rw', db.instructions, db.drafts, db.versions, async () => {
    const instruction = await db.instructions.get(instructionId)
    if (!instruction) throw new DraftConflictError('instruction-gone', null)
    const raw = await db.drafts.get(instructionId)
    if (raw) throw new DraftConflictError('changed', draftSchema.parse(raw))
    const latest = (await versionsOf(db, instructionId)).at(-1)
    const draft = draftSchema.parse({
      instructionId,
      title: content.title,
      description: content.description,
      steps: content.steps,
      baseVersionId: latest?.id ?? null,
      revision: 0,
      updatedAt: nowIso(),
    })
    await db.drafts.add(draft)
    await db.instructions.put({
      ...instruction,
      title: normalizeText(draft.title).slice(0, LIMITS.titleMax) || latest?.title || '',
      description: normalizeText(draft.description).slice(0, LIMITS.descriptionMax),
      updatedAt: draft.updatedAt,
    })
    return draft
  })
}

/**
 * Инструкцию удалили в другой вкладке: сохраняет оставшиеся на экране правки как новую инструкцию.
 * Инструкция и черновик пишутся одной транзакцией — при отказе не остаётся пустой заготовки.
 */
export async function recreateInstruction(
  db: YasnoDatabase,
  content: DraftContent,
  origin: Origin = 'user',
): Promise<Draft> {
  const now = nowIso()
  const id = createId()
  const draft = draftSchema.parse({
    instructionId: id,
    title: content.title,
    description: content.description,
    steps: content.steps.map((step) => ({ stepId: step.stepId, text: step.text, ...(step.image ? { image: step.image } : {}) })),
    baseVersionId: null,
    revision: 0,
    updatedAt: now,
  })
  const instruction = instructionSchema.parse({
    id,
    title: normalizeText(draft.title).slice(0, LIMITS.titleMax),
    description: normalizeText(draft.description).slice(0, LIMITS.descriptionMax),
    origin,
    createdAt: now,
    updatedAt: now,
  })
  await db.transaction('rw', db.instructions, db.drafts, async () => {
    await db.instructions.add(instruction)
    await db.drafts.add(draft)
  })
  return draft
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
 *
 * `confirmed` — черновик, который пользователь видел в окне подтверждения.
 * Публикация выполняется, только если в базе сохранена ровно эта ревизия
 * с тем же содержимым. Иначе ничего не записывается: версия всегда совпадает
 * с подтверждённым текстом.
 */
export async function publishDraft(db: YasnoDatabase, confirmed: Draft): Promise<InstructionVersion> {
  const instructionId = confirmed.instructionId
  // Изображения проверяются полностью (пересчёт SHA-256) до транзакции: внутри неё сторонние
  // асинхронные вызовы недопустимы. В транзакции — повторная сверка наличия и хеша записей.
  const mediaProblems = await checkStepImages(db, confirmed.steps)
  if (mediaProblems.length > 0) throw new MediaUnavailableError(mediaProblems)
  return db.transaction('rw', [db.instructions, db.drafts, db.versions, db.media], async () => {
    const instruction = await db.instructions.get(instructionId)
    if (!instruction) throw new DraftConflictError('instruction-gone', null)
    const raw = await db.drafts.get(instructionId)
    if (!raw) throw new DraftConflictError('draft-gone', null)
    const draft = draftSchema.parse(raw)
    if (draft.revision !== confirmed.revision) throw new DraftConflictError('changed', draft)
    if (!sameDraftContent(draft, confirmed)) throw new DraftNotSavedError()

    const latest = (await versionsOf(db, instructionId)).at(-1) ?? null
    if (draft.baseVersionId !== (latest?.id ?? null)) throw new StaleDraftError()

    await assertImagesPresent(db, draft.steps)
    const version = buildVersion(draft, latest, latest?.number ?? 0, nowIso())
    // add(), а не put(): существующую запись перезаписать нельзя.
    await db.versions.add(version)
    await db.drafts.delete(instructionId)
    // Изображения не удаляются: фото, убранное из черновика, может понадобиться кнопке «Вернуть»
    // или незавершённой загрузке файла. См. «Автоматической уборки изображений нет» в db/media.ts.
    await db.instructions.put({
      ...instruction,
      title: version.title,
      description: version.description,
      updatedAt: version.createdAt,
    })
    return version
  })
}

export type PublishFailureState =
  /** Черновик в базе — ровно тот, что подтверждали: ничего не потеряно, можно повторить. */
  | { kind: 'draft-kept' }
  /** Черновика нет, а последняя версия новее той, от которой он начат: версия уже опубликована. */
  | { kind: 'published'; number: number }
  /** Проверить не удалось или в базе другое состояние. */
  | { kind: 'unknown' }

/**
 * Что в базе после неудачной публикации. Нужна, чтобы сообщение пользователю говорило правду:
 * «черновик сохранён» — только если это подтверждено чтением из базы. Только чтение.
 */
export async function checkAfterFailedPublish(db: YasnoDatabase, confirmed: Draft): Promise<PublishFailureState> {
  try {
    return await db.transaction('r', db.drafts, db.versions, async () => {
      const raw = await db.drafts.get(confirmed.instructionId)
      if (raw) {
        const parsed = draftSchema.safeParse(raw)
        // Сверяется содержимое, а не номер ревизии: на экране ревизия может отставать от записанной,
        // а «черновик сохранён» означает ровно одно — в базе тот же текст, что на экране.
        return parsed.success && sameDraftContent(parsed.data, confirmed)
          ? { kind: 'draft-kept' as const }
          : { kind: 'unknown' as const }
      }
      const latest = (await versionsOf(db, confirmed.instructionId)).at(-1)
      if (latest && latest.id !== confirmed.baseVersionId) {
        return { kind: 'published' as const, number: latest.number }
      }
      return { kind: 'unknown' as const }
    })
  } catch {
    return { kind: 'unknown' }
  }
}

/**
 * Удаляет черновик. Если опубликованных версий нет, удаляется и сама инструкция.
 * Изображения черновика остаются в браузере: их можно удалить на странице «Данные».
 */
export async function discardDraft(db: YasnoDatabase, instructionId: string): Promise<'draft' | 'instruction'> {
  return db.transaction('rw', [db.instructions, db.drafts, db.versions], async () => {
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

/**
 * Удаляет инструкцию вместе со всеми версиями, черновиком, испытаниями и задачами.
 * Изображения не удаляются автоматически: правки с этими фото могут оставаться на экране в другой
 * вкладке (и сохраниться как новая инструкция). Неиспользуемые изображения удаляются на странице «Данные».
 */
export async function deleteInstruction(db: YasnoDatabase, instructionId: string): Promise<void> {
  await db.transaction('rw', [db.instructions, db.drafts, db.versions, db.sessions, db.issues], async () => {
    await db.issues.where('instructionId').equals(instructionId).delete()
    await db.sessions.where('instructionId').equals(instructionId).delete()
    await db.versions.where('instructionId').equals(instructionId).delete()
    await db.drafts.delete(instructionId)
    await db.instructions.delete(instructionId)
  })
}

/**
 * Удаляет пустую инструкцию, которую пользователь только что покинул, не написав ни строки.
 * Фоновой уборки в приложении нет: функция вызывается только при уходе из редактора этой
 * инструкции. Удаляет, лишь если в одной транзакции подтверждается всё сразу:
 * версий нет, черновик пуст и его ревизия та же, что видел уходящий редактор
 * (значит, в другой вкладке его не меняли). Возвращает `true`, если запись удалена.
 */
export async function removeBlankInstruction(
  db: YasnoDatabase,
  instructionId: string,
  expectedRevision: number,
): Promise<boolean> {
  return db.transaction('rw', db.instructions, db.drafts, db.versions, async () => {
    if ((await db.versions.where('instructionId').equals(instructionId).count()) > 0) return false
    const raw = await db.drafts.get(instructionId)
    if (!raw) return false
    const parsed = draftSchema.safeParse(raw)
    if (!parsed.success) return false
    const draft = parsed.data
    if (draft.revision !== expectedRevision || !isDraftBlank(draft)) return false
    await db.drafts.delete(instructionId)
    await db.instructions.delete(instructionId)
    return true
  })
}
