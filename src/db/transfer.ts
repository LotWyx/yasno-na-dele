import { nowIso } from '../domain/ids'
import { issueSchema, type Issue } from '../domain/issues'
import { isDifficulty, trialSessionSchema, validateTrialRecord, type TrialSession } from '../domain/trial'
import {
  buildBundle,
  packBundle,
  sameRecord,
  type TransferFile,
  TransferFileError,
  type TransferBundle,
  type TransferKind,
} from '../domain/transfer'
import { draftSchema, instructionSchema, instructionVersionSchema, type Draft, type InstructionVersion } from '../domain/types'
import type { YasnoDatabase } from './database'
import { NotFoundError } from './repository'

/**
 * Перенос данных одной инструкции между устройствами.
 *
 * Импорт только добавляет записи: ничего не перезаписывает и не удаляет. Совпадающая запись
 * пропускается (повторный импорт не создаёт дублей). Запись с тем же идентификатором, но другим
 * содержимым — конфликт: импорт целиком не выполняется. Идентификаторы не переназначаются,
 * поэтому ссылки испытаний и задач на версии и шаги остаются теми же, что в исходной базе.
 */

export async function exportInstruction(
  db: YasnoDatabase,
  instructionId: string,
  kind: TransferKind,
  includeDraft: boolean,
): Promise<{ bundle: TransferBundle; skipped: { running: number; corrupt: number } }> {
  return db.transaction('r', [db.instructions, db.versions, db.drafts, db.sessions, db.issues], async () => {
    const instruction = await db.instructions.get(instructionId)
    if (!instruction) throw new NotFoundError('Инструкция')
    const versions = (await db.versions.where('instructionId').equals(instructionId).toArray()).map((v) =>
      instructionVersionSchema.parse(v),
    )
    if (versions.length === 0) throw new TransferFileError('У инструкции нет опубликованных версий — переносить нечего.')
    const draftRaw = await db.drafts.get(instructionId)
    const rawSessions = await db.sessions.where('instructionId').equals(instructionId).toArray()
    const issues = (await db.issues.where('instructionId').equals(instructionId).toArray()).map((i) => issueSchema.parse(i))

    const byVersion = new Map(versions.map((v) => [v.id, v]))
    const sessions: TrialSession[] = []
    let running = 0
    let corrupt = 0
    for (const raw of rawSessions) {
      const parsed = trialSessionSchema.safeParse(raw)
      if (!parsed.success) {
        corrupt += 1
        continue
      }
      const version = byVersion.get(parsed.data.instructionVersionId)
      if (!version || validateTrialRecord(parsed.data, version, true).length > 0) corrupt += 1
      else if (parsed.data.status !== 'finished') running += 1
      else sessions.push(parsed.data)
    }
    // Задача не может ссылаться на наблюдения, которых нет в файле (например, из повреждённого испытания).
    const included = new Set(sessions.flatMap((s) => s.observations.map((o) => o.id)))
    const cleanIssues = issues.map((issue) => ({
      ...issue,
      sourceObservationIds: issue.sourceObservationIds.filter((id) => included.has(id)),
    }))

    const bundle = buildBundle({
      kind,
      instruction: instructionSchema.parse(instruction),
      versions,
      draft: draftRaw ? draftSchema.parse(draftRaw) : null,
      sessions,
      issues: cleanIssues,
      includeDraft,
      now: nowIso(),
    })
    return { bundle, skipped: kind === 'results' ? { running, corrupt } : { running: 0, corrupt: 0 } }
  })
}

export type ImportPlan = {
  instructionId: string
  title: string
  origin: 'user' | 'demo'
  kind: TransferKind
  instructionExists: boolean
  add: {
    versions: InstructionVersion[]
    sessions: TrialSession[]
    issues: Issue[]
    draft: Draft | null
  }
  same: { versions: number; sessions: number; issues: number; draft: boolean }
  /** Часть большого набора, если файл — одна из частей. */
  part: TransferBundle['part'] | null
  /** Черновик из файла начат не от последней версии: не загружается, текст показывается для ручного переноса. */
  staleDraft: { baseNumber: number | null; latestNumber: number; draft: Draft } | null
  /** Записи, которые расходятся с данными на устройстве. Пока они есть, импорт невозможен. */
  conflicts: string[]
  /** Пояснения, которые не мешают импорту. */
  notices: string[]
}

export const planHasChanges = (plan: ImportPlan) =>
  !plan.instructionExists ||
  plan.add.versions.length + plan.add.sessions.length + plan.add.issues.length > 0 ||
  plan.add.draft !== null

/** Сверяет файл с базой. Ничего не записывает. Вызывается и для предпросмотра, и внутри записи. */
export async function planImport(db: YasnoDatabase, bundle: TransferBundle): Promise<ImportPlan> {
  return db.transaction('r', [db.instructions, db.versions, db.drafts, db.sessions, db.issues], () => plan(db, bundle))
}

async function plan(db: YasnoDatabase, bundle: TransferBundle): Promise<ImportPlan> {
  const { instruction } = bundle
  const conflicts: string[] = []
  const notices: string[] = []
  const local = await db.instructions.get(instruction.id)
  if (local && local.origin !== instruction.origin) {
    conflicts.push('На этом устройстве запись с тем же идентификатором помечена иначе (пример и собственные данные).')
  }

  const localVersions = await db.versions.where('instructionId').equals(instruction.id).toArray()
  const localByNumber = new Map(localVersions.map((v) => [v.number, v]))
  const addVersions: InstructionVersion[] = []
  let sameVersions = 0
  for (const version of bundle.versions) {
    const existing = await db.versions.get(version.id)
    if (existing) {
      const parsed = instructionVersionSchema.safeParse(existing)
      if (parsed.success && sameRecord(parsed.data, version)) sameVersions += 1
      else conflicts.push(`Версия ${version.number} в файле отличается от сохранённой на этом устройстве.`)
      continue
    }
    if (localByNumber.has(version.number)) {
      conflicts.push(
        `На этом устройстве уже есть другая версия ${version.number}: версии публиковали на двух устройствах независимо.`,
      )
      continue
    }
    addVersions.push(version)
  }

  // Идентификаторы отметок уникальны во всей базе, а не только в пределах инструкции:
  // на них ссылаются задачи, и совпадение у разных испытаний сделало бы ссылку неоднозначной.
  const allSessions = await db.sessions.toArray()
  const observationOwner = new Map<string, string>()
  for (const s of allSessions) for (const o of s.observations ?? []) observationOwner.set(o.id, s.id)
  const addSessions: TrialSession[] = []
  let sameSessions = 0
  for (const session of bundle.sessions) {
    const existing = await db.sessions.get(session.id)
    if (existing) {
      const parsed = trialSessionSchema.safeParse(existing)
      if (parsed.success && sameRecord(parsed.data, session)) sameSessions += 1
      else conflicts.push(`Испытание версии ${session.versionNumber} в файле отличается от сохранённого на этом устройстве.`)
      continue
    }
    if (session.observations.some((o) => observationOwner.has(o.id))) {
      conflicts.push(
        `Отметки испытания версии ${session.versionNumber} совпадают по идентификатору с отметками другого испытания на этом устройстве (возможно, другой инструкции).`,
      )
      continue
    }
    addSessions.push(session)
  }

  // Наблюдения, на которые может опереться новая задача: из этого файла или уже загруженные
  // (например, из предыдущей части набора) — только из завершённых испытаний, по тому же шагу, с затруднением.
  const bundleObservations = new Set(bundle.sessions.flatMap((s) => s.observations.map((o) => o.id)))
  const storedObservations = new Map<string, { versionId: string; stepId: string; difficulty: boolean }>()
  for (const raw of allSessions) {
    const parsed = trialSessionSchema.safeParse(raw)
    if (!parsed.success || parsed.data.status !== 'finished') continue
    for (const o of parsed.data.observations) {
      storedObservations.set(o.id, { versionId: parsed.data.instructionVersionId, stepId: o.stepId, difficulty: isDifficulty(o.outcome) })
    }
  }
  const storedDifficulty = (issue: Issue, id: string) => {
    const found = storedObservations.get(id)
    return found !== undefined && found.versionId === issue.instructionVersionId && found.stepId === issue.stepId && found.difficulty
  }
  const addIssues: Issue[] = []
  let sameIssues = 0
  for (const issue of bundle.issues) {
    const existing = await db.issues.get(issue.id)
    if (existing) {
      const parsed = issueSchema.safeParse(existing)
      if (parsed.success && sameRecord(parsed.data, issue)) sameIssues += 1
      else conflicts.push(`Задача по шагу версии ${issue.versionNumber} изменена и на этом устройстве, и в файле.`)
      continue
    }
    const sameStep = await db.issues
      .where('[instructionVersionId+stepId]')
      .equals([issue.instructionVersionId, issue.stepId])
      .first()
    if (sameStep) {
      conflicts.push(`На этом устройстве уже есть своя задача по этому шагу версии ${issue.versionNumber}.`)
      continue
    }
    const missing = issue.sourceObservationIds.filter((id) => !bundleObservations.has(id) && !storedDifficulty(issue, id))
    if (missing.length > 0) {
      conflicts.push(
        bundle.part && bundle.part.index > 1
          ? `Часть ${bundle.part.index} из ${bundle.part.count} содержит задачи, связанные с испытаниями из предыдущих частей. Сначала загрузите части 1–${bundle.part.index - 1}.`
          : `Задача по шагу версии ${issue.versionNumber} ссылается на наблюдения, которых нет ни в файле, ни на этом устройстве.`,
      )
      continue
    }
    addIssues.push(issue)
  }

  let addDraft: Draft | null = null
  let sameDraft = false
  let staleDraft: ImportPlan['staleDraft'] = null
  if (bundle.draft) {
    const existing = await db.drafts.get(instruction.id)
    const parsed = existing ? draftSchema.safeParse(existing) : null
    // Черновик пригоден, только если начат от последней версии, которая окажется на устройстве после загрузки.
    const all = [...localVersions, ...addVersions]
    const latest = all.reduce<(typeof all)[number] | null>((top, v) => (!top || v.number > top.number ? v : top), null)
    const base = all.find((v) => v.id === bundle.draft!.baseVersionId)
    if (parsed?.success && sameRecord(parsed.data, bundle.draft)) sameDraft = true
    else if (existing) {
      notices.push('Черновик из файла не загружается: на этом устройстве есть свой черновик, он останется без изменений.')
    } else if (latest && bundle.draft.baseVersionId !== latest.id) {
      staleDraft = { baseNumber: base?.number ?? null, latestNumber: latest.number, draft: bundle.draft }
      notices.push(
        `Черновик из файла не загружается: он начат от ${base ? `версии ${base.number}` : 'пустой инструкции'}, а последняя версия — ${latest.number}. ` +
          'Опубликовать его было бы нельзя, а переносить правки на новую версию автоматически небезопасно. Текст черновика показан ниже — перенесите нужные правки вручную.',
      )
    } else addDraft = bundle.draft
  }
  if (!local && instruction.origin === 'demo') {
    notices.push('В файле — демонстрационный пример с вымышленными данными. Он будет помечен как пример.')
  }

  return {
    instructionId: instruction.id,
    title: bundle.versions.at(-1)?.title ?? instruction.title,
    origin: instruction.origin,
    kind: bundle.kind,
    instructionExists: Boolean(local),
    add: { versions: addVersions, sessions: addSessions, issues: addIssues, draft: addDraft },
    same: { versions: sameVersions, sessions: sameSessions, issues: sameIssues, draft: sameDraft },
    part: bundle.part ?? null,
    staleDraft,
    conflicts: [...new Set(conflicts)],
    notices,
  }
}

/** Данные на устройстве изменились между предпросмотром и записью. */
export class ImportChangedError extends Error {
  constructor() {
    super('Данные на устройстве изменились после проверки файла. Проверьте файл ещё раз.')
    this.name = 'ImportChangedError'
  }
}

export class ImportConflictError extends Error {
  readonly conflicts: string[]
  constructor(conflicts: string[]) {
    super('Файл расходится с данными на этом устройстве. Ничего не загружено.')
    this.name = 'ImportConflictError'
    this.conflicts = conflicts
  }
}

const idsOf = (plan: ImportPlan) =>
  JSON.stringify([
    plan.instructionExists,
    plan.add.versions.map((v) => v.id),
    plan.add.sessions.map((s) => s.id),
    plan.add.issues.map((i) => i.id),
    plan.add.draft?.instructionId ?? null,
  ])

/**
 * Записывает файл одной транзакцией: либо всё, либо ничего. Перед записью сверка повторяется
 * внутри транзакции; если она отличается от показанной пользователю, ничего не записывается.
 */
export async function commitImport(db: YasnoDatabase, bundle: TransferBundle, confirmed: ImportPlan): Promise<ImportPlan> {
  return db.transaction('rw', [db.instructions, db.versions, db.drafts, db.sessions, db.issues], async () => {
    const current = await plan(db, bundle)
    if (current.conflicts.length > 0) throw new ImportConflictError(current.conflicts)
    if (idsOf(current) !== idsOf(confirmed)) throw new ImportChangedError()

    const latest = [...bundle.versions].sort((a, b) => a.number - b.number).at(-1)!
    if (!current.instructionExists) {
      await db.instructions.add({
        ...bundle.instruction,
        // Рабочее название совпадает с черновиком из файла, иначе — с последней версией.
        title: current.add.draft?.title ?? latest.title,
        description: current.add.draft?.description ?? latest.description,
      })
    }
    if (current.add.versions.length > 0) await db.versions.bulkAdd(current.add.versions)
    if (current.add.sessions.length > 0) await db.sessions.bulkAdd(current.add.sessions)
    if (current.add.issues.length > 0) await db.issues.bulkAdd(current.add.issues)
    if (current.add.draft) await db.drafts.add(current.add.draft)

    if (current.instructionExists && current.add.versions.length > 0) {
      // Появилась более новая версия: без собственного черновика рабочее название следует за ней.
      const instruction = (await db.instructions.get(bundle.instruction.id))!
      const allVersions = await db.versions.where('instructionId').equals(bundle.instruction.id).toArray()
      const newest = allVersions.sort((a, b) => b.number - a.number)[0]!
      const hasDraft = Boolean(await db.drafts.get(bundle.instruction.id))
      await db.instructions.put({
        ...instruction,
        ...(hasDraft ? {} : { title: newest.title, description: newest.description }),
        updatedAt: nowIso(),
      })
    }
    return current
  })
}

/** Файлы для сохранения: один или несколько частей, каждая не больше предела и пригодна для импорта. */
export async function exportFiles(
  db: YasnoDatabase,
  instructionId: string,
  kind: TransferKind,
  includeDraft: boolean,
): Promise<{ files: TransferFile[]; skipped: { running: number; corrupt: number } }> {
  const { bundle, skipped } = await exportInstruction(db, instructionId, kind, includeDraft)
  return { files: packBundle(bundle), skipped }
}
