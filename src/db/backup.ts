import {
  buildEntry,
  countEntries,
  entryAsBundle,
  packBackup,
  type BackupCounts,
  type BackupEntry,
  type BackupFile,
  type BackupFileOut,
} from '../domain/backup'
import { isVersionIntact } from '../domain/checksum'
import { toTransferMedia, type MediaAsset, type TransferMedia } from '../domain/media'
import { duplicateStepPositions } from '../domain/draft'
import { nowIso } from '../domain/ids'
import { issueSchema } from '../domain/issues'
import { trialSessionSchema, validateTrialRecord, type TrialSession } from '../domain/trial'
import { bundleImageRefs, type TransferBundle } from '../domain/transfer'
import { draftSchema, instructionSchema, instructionVersionSchema, type InstructionVersion } from '../domain/types'
import type { YasnoDatabase } from './database'
import { readImage, storedMatchesBytes, writeVerifiedMedia } from './media'
import { bytesOf, ImportChangedError, planWithin, writePlan, type ImportPlan } from './transfer'

/**
 * Резервная копия всех собственных данных и восстановление из неё.
 *
 * Восстановление только добавляет записи — ничего не удаляет и не перезаписывает, база перед
 * загрузкой не очищается. Каждая инструкция сверяется теми же правилами, что и файл переноса;
 * инструкция с расхождениями не восстанавливается (причина показывается), остальные — да.
 * Вся часть копии записывается одной транзакцией, сверка повторяется внутри неё.
 */

const ALL_TABLES = (db: YasnoDatabase) => [db.instructions, db.versions, db.drafts, db.sessions, db.issues, db.media]

/**
 * Что не войдёт в копию и почему — показывается до сохранения.
 * `instruction` — инструкция не войдёт целиком; `part` — не войдёт часть её данных
 * (черновик, испытание, задача); `note` — всё войдёт, но есть пояснение.
 */
export type BackupSkipped = { title: string; reason: string; scope: 'instruction' | 'part' | 'note' }

export type BackupPreview = {
  counts: BackupCounts
  skipped: BackupSkipped[]
  /** Демонстрационный пример есть на устройстве, но в копию не входит. */
  demoExcluded: boolean
  entries: BackupEntry[]
  /** Изображения шагов всех записей копии — каждое один раз, сверенное по SHA-256. */
  media: TransferMedia[]
  /** Все собственные данные войдут в копию: ничего не исключено (пояснения `note` не мешают). */
  complete: boolean
  /** Собственных инструкций на устройстве (включая те, что в копию не войдут). Пример не считается. */
  ownInstructions: number
}

/** Полную копию создать нельзя: часть данных не вошла бы в файл. Ничего не сохранено. */
export class BackupIncompleteError extends Error {
  readonly preview: BackupPreview
  constructor(preview: BackupPreview) {
    super('Не удалось создать полную резервную копию: часть данных нельзя сохранить без потерь.')
    this.name = 'BackupIncompleteError'
    this.preview = preview
  }
}

type RefProblem = { where: string; status: 'missing' | 'corrupt' }

/** Изображения по ссылкам: каждое один раз, сверенное по SHA-256. При первой проблеме — её описание. */
async function readRefs(
  db: YasnoDatabase,
  refs: ReadonlyArray<{ assetId: string; contentHash: string; where: string }>,
  into: Map<string, TransferMedia>,
): Promise<RefProblem | null> {
  const found = new Map<string, TransferMedia>()
  for (const ref of refs) {
    if (found.has(ref.assetId)) continue
    const state = await readImage(db, ref)
    if (state.status !== 'ok') return { where: ref.where, status: state.status }
    found.set(ref.assetId, toTransferMedia(state.asset))
  }
  for (const [id, item] of found) into.set(id, item)
  return null
}

const imageProblem = (problem: RefProblem) =>
  problem.status === 'missing'
    ? `в этом браузере нет изображения (${problem.where})`
    : `изображение (${problem.where}) повреждено`

/** Собирает копию из базы (только чтение). Записи, которые нельзя было бы восстановить, перечисляются в `skipped`. */
export async function collectBackup(db: YasnoDatabase): Promise<BackupPreview> {
  const collected = await db.transaction('r', ALL_TABLES(db), async () => {
    const [instructions, versions, drafts, sessions, issues] = await Promise.all([
      db.instructions.toArray(),
      db.versions.toArray(),
      db.drafts.toArray(),
      db.sessions.toArray(),
      db.issues.toArray(),
    ])
    const entries: BackupEntry[] = []
    const skipped: BackupSkipped[] = []
    let demoExcluded = false

    for (const raw of instructions) {
      const parsedInstruction = instructionSchema.safeParse(raw)
      if (!parsedInstruction.success) {
        skipped.push({ title: 'Запись без названия', reason: 'запись инструкции повреждена. Инструкция не войдёт в копию.', scope: 'instruction' })
        continue
      }
      const instruction = parsedInstruction.data
      const title = instruction.title.trim() || 'Без названия'
      if (instruction.origin === 'demo') {
        demoExcluded = true
        continue
      }

      const own = versions.filter((v) => v.instructionId === instruction.id)
      const parsedVersions = own.map((v) => instructionVersionSchema.safeParse(v))
      const intact: InstructionVersion[] = []
      for (const result of parsedVersions) if (result.success && isVersionIntact(result.data)) intact.push(result.data)
      if (intact.length !== own.length || intact.some((v) => duplicateStepPositions(v.steps).length > 0)) {
        skipped.push({
          title,
          reason: 'текст одной из версий изменён вне приложения. Инструкция не войдёт в копию.',
          scope: 'instruction',
        })
        continue
      }

      let draft = null
      const rawDraft = drafts.find((d) => (d as { instructionId?: string }).instructionId === instruction.id)
      if (rawDraft) {
        const parsedDraft = draftSchema.safeParse(rawDraft)
        const base = parsedDraft.success ? parsedDraft.data.baseVersionId : null
        if (
          !parsedDraft.success ||
          duplicateStepPositions(parsedDraft.data.steps).length > 0 ||
          (base !== null && !intact.some((v) => v.id === base))
        ) {
          skipped.push({ title, reason: 'черновик повреждён и не войдёт в копию. Опубликованные версии и испытания войдут.', scope: 'part' })
        } else {
          draft = parsedDraft.data
          const latest = intact.reduce<InstructionVersion | null>((top, v) => (!top || v.number > top.number ? v : top), null)
          if (latest && draft.baseVersionId !== latest.id) {
            skipped.push({
              title,
              reason: `черновик начат не от последней версии ${latest.number}. При восстановлении его текст будет показан для ручного переноса.`,
              scope: 'note',
            })
          }
        }
      }
      if (intact.length === 0 && !draft) {
        skipped.push({ title, reason: 'нет ни опубликованных версий, ни целого черновика. Инструкция не войдёт в копию.', scope: 'instruction' })
        continue
      }

      const byVersion = new Map(intact.map((v) => [v.id, v]))
      const kept: TrialSession[] = []
      let corrupt = 0
      for (const rawSession of sessions.filter((s) => (s as { instructionId?: string }).instructionId === instruction.id)) {
        const parsed = trialSessionSchema.safeParse(rawSession)
        const version = parsed.success ? byVersion.get(parsed.data.instructionVersionId) : undefined
        if (!parsed.success || !version || validateTrialRecord(parsed.data, version, true).length > 0) corrupt += 1
        else kept.push(parsed.data)
      }
      if (corrupt > 0) {
        skipped.push({
          title,
          reason: `${corrupt === 1 ? 'одно испытание повреждено и не войдёт' : `повреждённых испытаний: ${corrupt}, они не войдут`} в копию.`,
          scope: 'part',
        })
      }
      // Задачи ссылаются только на наблюдения завершённых испытаний из копии.
      const finishedObservations = new Set(
        kept.filter((s) => s.status === 'finished').flatMap((s) => s.observations.map((o) => o.id)),
      )
      const ownIssues = []
      for (const rawIssue of issues.filter((i) => (i as { instructionId?: string }).instructionId === instruction.id)) {
        const parsed = issueSchema.safeParse(rawIssue)
        if (!parsed.success || !byVersion.has(parsed.data.instructionVersionId)) {
          skipped.push({ title, reason: 'одна из задач редактору повреждена и не войдёт в копию.', scope: 'part' })
          continue
        }
        ownIssues.push({
          ...parsed.data,
          sourceObservationIds: parsed.data.sourceObservationIds.filter((id) => finishedObservations.has(id)),
        })
      }
      entries.push(buildEntry({ instruction, versions: intact, draft, sessions: kept, issues: ownIssues }))
    }
    entries.sort((a, b) => a.instruction.createdAt.localeCompare(b.instruction.createdAt) || a.instruction.id.localeCompare(b.instruction.id))
    const ownInstructions = instructions.filter((raw) => (raw as { origin?: unknown }).origin !== 'demo').length
    return { skipped, demoExcluded, entries, ownInstructions }
  })
  // Изображения сверяются по SHA-256 вне транзакции. Если изображения опубликованной версии нет
  // или оно повреждено, инструкция не входит в копию (версию нельзя восстановить без искажений).
  // Если проблема только в черновике — не входит лишь черновик, версии и история сохраняются.
  const { skipped, demoExcluded, ownInstructions } = collected
  const entries: BackupEntry[] = []
  const media = new Map<string, TransferMedia>()
  for (const entry of collected.entries) {
    const title = entry.instruction.title.trim() || 'Без названия'
    const inVersions = await readRefs(db, bundleImageRefs({ versions: entry.versions, draft: null }), media)
    if (inVersions) {
      skipped.push({ title, reason: `${imageProblem(inVersions)}. Инструкция не войдёт в копию.`, scope: 'instruction' })
      continue
    }
    if (entry.draft) {
      const inDraft = await readRefs(db, bundleImageRefs({ versions: [], draft: entry.draft }), media)
      if (inDraft) {
        if (entry.versions.length === 0) {
          skipped.push({ title, reason: `${imageProblem(inDraft)}. Инструкция не войдёт в копию.`, scope: 'instruction' })
          continue
        }
        skipped.push({
          title,
          reason: `${imageProblem(inDraft)}. Черновик не войдёт в копию. Опубликованные версии и испытания войдут.`,
          scope: 'part',
        })
        entries.push({ ...entry, draft: null })
        continue
      }
    }
    entries.push(entry)
  }
  const list = [...media.values()].sort((a, b) => a.id.localeCompare(b.id))
  return {
    counts: countEntries(entries, list),
    skipped,
    demoExcluded,
    entries,
    media: list,
    complete: !skipped.some((s) => s.scope !== 'note'),
    ownInstructions,
  }
}

/**
 * Файлы резервной копии: один или несколько частей не больше предела; каждая проверена на восстановимость.
 *
 * Обычная копия создаётся, только если в неё войдут все собственные данные: иначе — BackupIncompleteError
 * со свежим составом (пользователь видит, что именно и почему не войдёт). Неполная копия — отдельное
 * явное действие (`allowIncomplete`): в файл записывается перечень того, что в него не вошло.
 */
export async function exportBackup(
  db: YasnoDatabase,
  options: { allowIncomplete?: boolean } = {},
): Promise<BackupPreview & { files: BackupFileOut[] }> {
  const preview = await collectBackup(db)
  if (!preview.complete && !options.allowIncomplete) throw new BackupIncompleteError(preview)
  if (preview.entries.length === 0) return { ...preview, files: [] }
  const omitted = preview.complete
    ? undefined
    : preview.skipped.filter((s) => s.scope !== 'note').map(({ title, reason }) => ({ title, reason }))
  return { ...preview, files: packBackup(preview.entries, preview.media, nowIso(), undefined, undefined, omitted) }
}

/* ───────────── Восстановление ───────────── */

export type RestoreEntryPlan = {
  instructionId: string
  title: string
  plan: ImportPlan
  /** Инструкция с расхождениями не восстанавливается. */
  blocked: boolean
}

export type RestorePlan = {
  part: BackupFile['part'] | null
  createdAt: string
  counts: BackupCounts
  entries: RestoreEntryPlan[]
  add: { instructions: number; versions: number; drafts: number; finished: number; running: number; issues: number; images: number }
  same: { instructions: number; versions: number; sessions: number; issues: number; drafts: number; images: number }
  /** Изображения из этой части, которых нет на устройстве (id) — записываются вместе с остальным. */
  media: string[]
  /** Изображения, которые на устройстве повреждены (тот же id и хеш, другие байты): восстанавливаются из копии. */
  repairImages: string[]
  /** Версии, которые ждут изображений из других частей копии. */
  waitingVersions: number
  /** Изображения в копии расходятся с сохранёнными на устройстве: такие не записываются. */
  mediaConflicts: number
}

export const restoreHasChanges = (plan: RestorePlan) =>
  plan.add.instructions + plan.add.versions + plan.add.drafts + plan.add.finished + plan.add.running + plan.add.issues + plan.add.images +
    plan.repairImages.length >
  0

const bundlesOf = (file: BackupFile): TransferBundle[] =>
  // У каждой записи — только её изображения из этой части: расхождение одного изображения блокирует лишь те инструкции, что на него ссылаются.
  file.entries.map((entry) => entryAsBundle(entry, file.createdAt, file.part?.setId ?? '00000000-0000-4000-8000-000000000000', file.media))

async function planRestoreWithin(db: YasnoDatabase, file: BackupFile): Promise<RestorePlan> {
  // Изображения копии — общие для всех инструкций: сверяются и записываются один раз на часть.
  // Полю хеша на устройстве не доверяем: байты записи сравниваются с байтами копии (синхронно).
  const addMedia: string[] = []
  const repairMedia: string[] = []
  let sameMedia = 0
  let mediaConflicts = 0
  for (const item of file.media) {
    const raw = await db.media.get(item.id)
    if (!raw) addMedia.push(item.id)
    else if (typeof (raw as { contentHash?: unknown }).contentHash === 'string' && (raw as { contentHash: string }).contentHash !== item.contentHash) {
      mediaConflicts += 1
    }
    else if (storedMatchesBytes(raw, bytesOf(item), item.contentHash)) sameMedia += 1
    else repairMedia.push(item.id)
  }
  const entries: RestoreEntryPlan[] = []
  for (const bundle of bundlesOf(file)) {
    const plan = await planWithin(db, bundle, { allowInProgress: true })
    entries.push({ instructionId: bundle.instruction.id, title: plan.title, plan, blocked: plan.conflicts.length > 0 })
  }
  const open = entries.filter((e) => !e.blocked)
  const sum = (pick: (e: RestoreEntryPlan) => number) => open.reduce((n, e) => n + pick(e), 0)
  return {
    part: file.part ?? null,
    createdAt: file.createdAt,
    counts: countEntries(file.entries, file.media),
    entries,
    add: {
      instructions: open.filter((e) => !e.plan.instructionExists).length,
      versions: sum((e) => e.plan.add.versions.length),
      drafts: sum((e) => (e.plan.add.draft ? 1 : 0)),
      finished: sum((e) => e.plan.add.sessions.filter((s) => s.status === 'finished').length),
      running: sum((e) => e.plan.add.sessions.filter((s) => s.status !== 'finished').length),
      issues: sum((e) => e.plan.add.issues.length),
      images: addMedia.length,
    },
    repairImages: repairMedia,
    same: {
      instructions: entries.filter((e) => e.plan.instructionExists).length,
      versions: entries.reduce((n, e) => n + e.plan.same.versions, 0),
      sessions: entries.reduce((n, e) => n + e.plan.same.sessions, 0),
      issues: entries.reduce((n, e) => n + e.plan.same.issues, 0),
      drafts: entries.filter((e) => e.plan.same.draft).length,
      images: sameMedia,
    },
    media: addMedia,
    waitingVersions: open.reduce((n, e) => n + e.plan.waiting.versions.length, 0),
    mediaConflicts,
  }
}

/** Предпросмотр восстановления: ничего не записывает. */
export async function planRestore(db: YasnoDatabase, file: BackupFile): Promise<RestorePlan> {
  return db.transaction('r', ALL_TABLES(db), () => planRestoreWithin(db, file))
}

const signature = (plan: RestorePlan) =>
  JSON.stringify([
    plan.media,
    plan.repairImages,
    plan.entries.map((e) => [
      e.instructionId,
      e.blocked,
      e.plan.instructionExists,
      e.plan.add.versions.map((v) => v.id),
      e.plan.add.sessions.map((s) => s.id),
      e.plan.add.issues.map((i) => i.id),
      e.plan.add.draft?.instructionId ?? null,
    ]),
  ])

/**
 * Восстанавливает часть копии одной транзакцией: либо всё, что показано в предпросмотре, либо
 * ничего. Если данные на устройстве изменились после предпросмотра — ничего не записывается.
 */
export async function commitRestore(
  db: YasnoDatabase,
  file: BackupFile,
  confirmed: RestorePlan,
  /** Изображения копии, раскодированные и сверенные по SHA-256 до транзакции. */
  assets: ReadonlyArray<MediaAsset> = [],
): Promise<RestorePlan> {
  return db.transaction('rw', ALL_TABLES(db), async () => {
    const current = await planRestoreWithin(db, file)
    if (signature(current) !== signature(confirmed)) throw new ImportChangedError()
    // Сначала изображения, затем версии, которые на них ссылаются.
    await writeVerifiedMedia(db, current.media, current.repairImages, assets)
    const bundles = new Map(bundlesOf(file).map((b) => [b.instruction.id, b]))
    for (const entry of current.entries) {
      if (entry.blocked) continue
      await writePlan(db, bundles.get(entry.instructionId)!, entry.plan)
    }
    return current
  })
}
