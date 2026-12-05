import { z } from 'zod'
import { fnv1a64 } from './checksum'
import { issueSchema, type Issue } from './issues'
import { trialSessionSchema, validateTrialRecord, type TrialSession } from './trial'
import {
  checkBundle,
  groupSessions,
  TRANSFER_FORMAT,
  TRANSFER_FORMAT_VERSION,
  TRANSFER_MAX_BYTES,
  TRANSFER_MAX_LABEL,
  TRANSFER_MAX_PARTS,
  TransferFileError,
  transferPartSchema,
  bundleImageRefs,
  utf8Bytes,
  type TransferBundle,
} from './transfer'
import { checkMediaRefs, TRANSFER_MEDIA_MAX, transferMediaSchema, type TransferMedia } from './media'
import { draftSchema, instructionSchema, instructionVersionSchema, type Draft, type Instruction, type InstructionVersion } from './types'

/**
 * Резервная копия всех собственных данных — отдельный формат, не подменяющий файл переноса
 * одной инструкции. Копия содержит инструкции, все опубликованные версии, черновики, завершённые
 * и незавершённые испытания, задачи редактору. Демонстрационный пример в копию не входит.
 *
 * Проверка переиспользует контракт переноса: каждая инструкция копии проверяется тем же
 * `checkBundle`, что и файл переноса (версии, контрольные суммы, наблюдения, задачи, черновик);
 * незавершённые испытания — тем же `validateTrialRecord`, что и записи в базе.
 * Файл не зашифрован: в нём могут быть заметки наставников.
 */
export const BACKUP_FORMAT = 'yasno-na-dele-backup' as const
/** 2 — изображения шагов (список `media`, каждое один раз). Копии версии 1 по-прежнему восстанавливаются. */
export const BACKUP_FORMAT_VERSION = 2 as const

export const backupEntrySchema = z.object({
  instruction: instructionSchema,
  versions: z.array(instructionVersionSchema).max(500),
  draft: draftSchema.nullable(),
  /** Завершённые и незавершённые испытания. */
  sessions: z.array(trialSessionSchema).max(5000),
  issues: z.array(issueSchema).max(5000),
  /** Очень большая инструкция делится между частями копии: какой это кусок из скольких. */
  piece: z
    .object({ index: z.number().int().min(1), count: z.number().int().min(2).max(TRANSFER_MAX_PARTS) })
    .refine((p) => p.index <= p.count)
    .optional(),
})
export type BackupEntry = z.infer<typeof backupEntrySchema>

export const backupOmissionSchema = z.object({ title: z.string().max(1000), reason: z.string().max(2000) })
export type BackupOmission = z.infer<typeof backupOmissionSchema>

export const backupFileSchema = z.object({
  format: z.literal(BACKUP_FORMAT),
  formatVersion: z.union([z.literal(1), z.literal(BACKUP_FORMAT_VERSION)]),
  createdAt: z.iso.datetime({ offset: true }),
  part: transferPartSchema.optional(),
  /** Контрольная сумма записей: замечает правку или порчу файла после сохранения. */
  checksum: z.string().regex(/^[0-9a-f]{16}$/),
  entries: z.array(backupEntrySchema).max(5000),
  /** Изображения шагов. Большая копия: сначала части только с изображениями, затем части с записями. */
  media: z.array(transferMediaSchema).max(TRANSFER_MEDIA_MAX).default([]),
  /**
   * Только у неполной копии (сохраняется отдельным явным действием): что в неё не вошло и почему.
   * Пояснение для человека; в контрольную сумму не входит, на восстановление записей не влияет.
   */
  omitted: z.array(backupOmissionSchema).max(5000).optional(),
})
export type BackupFile = z.infer<typeof backupFileSchema>

export const entriesChecksum = (entries: unknown) => fnv1a64(JSON.stringify(entries))
/** Сумма копии: в формате 2 — записи и изображения вместе (сами изображения ещё сверяются по SHA-256). */
export const backupChecksum = (formatVersion: number, entries: unknown, media: unknown) =>
  formatVersion >= 2 ? fnv1a64(JSON.stringify([entries, media ?? []])) : entriesChecksum(entries)

/** Представление записи копии в виде файла переноса — для проверки и сверки теми же функциями. */
export function entryAsBundle(
  entry: BackupEntry,
  createdAt: string,
  setId: string,
  media: ReadonlyArray<TransferMedia> = [],
): TransferBundle {
  const draft = entry.draft
  const needed = new Set(bundleImageRefs({ versions: entry.versions, draft }).map((r) => r.assetId))
  return {
    format: TRANSFER_FORMAT,
    formatVersion: TRANSFER_FORMAT_VERSION,
    kind: 'results',
    exportedAt: createdAt,
    instruction: entry.instruction,
    versions: [...entry.versions].sort((a, b) => a.number - b.number),
    draft: entry.draft,
    sessions: entry.sessions,
    issues: entry.issues,
    media: media.filter((m) => needed.has(m.id)),
    ...(entry.piece ? { part: { setId, index: entry.piece.index, count: entry.piece.count } } : {}),
  }
}

const unique = (values: string[]) => new Set(values).size === values.length

/** Связность всей копии. Пустой список — копия согласована. */
export function checkBackup(file: Pick<BackupFile, 'entries' | 'createdAt' | 'media' | 'part'>): string[] {
  const problems: string[] = []
  // Целая копия содержит все свои изображения; в части изображение может лежать в другой части.
  const partial = Boolean(file.part)
  const allRefs = file.entries.flatMap((e) => bundleImageRefs({ versions: e.versions, draft: e.draft }))
  problems.push(...checkMediaRefs(file.media, allRefs, !partial))
  const setId = '00000000-0000-4000-8000-000000000000'
  const instructionIds = file.entries.map((e) => e.instruction.id)
  if (!unique(instructionIds)) problems.push('В резервной копии одна и та же инструкция записана дважды.')
  const allSessions = file.entries.flatMap((e) => e.sessions)
  if (!unique(allSessions.map((s) => s.id))) problems.push('В резервной копии повторяются испытания.')
  if (!unique(allSessions.flatMap((s) => s.observations.map((o) => o.id)))) {
    problems.push('В резервной копии повторяются идентификаторы отметок.')
  }
  if (!unique(file.entries.flatMap((e) => e.issues.map((i) => i.id)))) problems.push('В резервной копии повторяются задачи.')
  if (!unique(file.entries.flatMap((e) => e.versions.map((v) => v.id)))) problems.push('В резервной копии повторяются версии.')

  for (const entry of file.entries) {
    const title = entry.instruction.title || 'без названия'
    if (entry.instruction.origin !== 'user') {
      problems.push('В резервной копии есть демонстрационный пример: копия содержит только собственные данные.')
      continue
    }
    if (entry.versions.length === 0 && !entry.draft) problems.push(`В копии инструкции «${title}» нет ни версий, ни черновика.`)
    // Завершённые испытания, задачи, версии и черновик — тем же контрактом, что и файл переноса.
    const finished = entry.sessions.filter((s) => s.status === 'finished')
    const bundle = entryAsBundle({ ...entry, sessions: finished }, file.createdAt, setId, file.media)
    for (const problem of checkBundle(bundle, { partial: true })) problems.push(`«${title}»: ${problem}`)
    // Незавершённые испытания — тем же контрактом целостности, что и записи в базе.
    const byVersion = new Map(entry.versions.map((v) => [v.id, v]))
    for (const session of entry.sessions) {
      if (session.status === 'finished') continue
      const version = byVersion.get(session.instructionVersionId)
      if (!version || session.instructionId !== entry.instruction.id) {
        problems.push(`«${title}»: незавершённое испытание ссылается на версию, которой нет в копии.`)
      } else if (session.origin !== entry.instruction.origin || validateTrialRecord(session, version, true).length > 0) {
        problems.push(`«${title}»: незавершённое испытание версии ${version.number} не согласовано с текстом версии.`)
      }
    }
    // Задача опирается только на завершённые испытания.
    const running = new Set(entry.sessions.filter((s) => s.status !== 'finished').flatMap((s) => s.observations.map((o) => o.id)))
    if (entry.issues.some((issue) => issue.sourceObservationIds.some((id) => running.has(id)))) {
      problems.push(`«${title}»: задача ссылается на незавершённое испытание.`)
    }
  }
  return [...new Set(problems)]
}

export const BACKUP_TOO_BIG = `Файл больше ${TRANSFER_MAX_LABEL}. Резервная копия сохраняется частями не больше ${TRANSFER_MAX_LABEL} — выберите одну из частей.`

/** Разбор файла резервной копии: размер, JSON, формат, версия, контрольная сумма, схема, связность. */
export function parseBackup(text: string): BackupFile {
  if (utf8Bytes(text) > TRANSFER_MAX_BYTES) throw new TransferFileError(BACKUP_TOO_BIG)
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new TransferFileError('Файл не читается: это не JSON или он обрезан при передаче.')
  }
  const head = z.object({ format: z.unknown(), formatVersion: z.unknown() }).safeParse(raw)
  if (head.success && head.data.format === TRANSFER_FORMAT) {
    throw new TransferFileError(
      'Это файл переноса одной инструкции, а не резервная копия. Загрузите его на странице «Загрузить файл».',
    )
  }
  if (!head.success || head.data.format !== BACKUP_FORMAT) {
    throw new TransferFileError('Это не резервная копия «Ясно на деле». Выберите файл, сохранённый на этой странице.')
  }
  if (typeof head.data.formatVersion !== 'number' || head.data.formatVersion > BACKUP_FORMAT_VERSION) {
    throw new TransferFileError('Копия сохранена более новой версией приложения. Обновите страницу и попробуйте снова.')
  }
  const parsed = backupFileSchema.safeParse(raw)
  if (!parsed.success) {
    throw new TransferFileError('Файл повреждён: в нём не хватает данных или они неверного вида.')
  }
  // Сумма считается по записям в том виде, в каком они лежат в файле.
  const rawFile = raw as { entries: unknown; media?: unknown }
  if (backupChecksum(parsed.data.formatVersion, rawFile.entries, rawFile.media) !== parsed.data.checksum) {
    throw new TransferFileError('Резервная копия изменена или повреждена после сохранения. Выберите другую копию файла.')
  }
  const problems = checkBackup(parsed.data)
  if (problems.length > 0) throw new TransferFileError(problems[0]!)
  return parsed.data
}

export type BackupFileOut = { file: BackupFile; name: string; text: string; bytes: number }

export function backupFileName(file: BackupFile): string {
  const date = file.createdAt.slice(0, 10)
  const part = file.part ? `-part-${file.part.index}-of-${file.part.count}` : ''
  // Неполная копия видна уже по имени файла.
  return `yasno-backup-${file.omitted ? 'incomplete-' : ''}${date}${part}.json`
}

function serialize(file: Omit<BackupFile, 'checksum'>): BackupFileOut {
  const full: BackupFile = { ...file, checksum: backupChecksum(file.formatVersion, file.entries, file.media) }
  // Порядок полей фиксирован: записи последними, чтобы файл легко просматривать глазами.
  const text = JSON.stringify({
    format: full.format,
    formatVersion: full.formatVersion,
    createdAt: full.createdAt,
    ...(full.part ? { part: full.part } : {}),
    checksum: full.checksum,
    ...(full.omitted ? { omitted: full.omitted } : {}),
    entries: full.entries,
    media: full.media,
  })
  return { file: full, name: backupFileName(full), text, bytes: utf8Bytes(text) }
}

const sortSessions = (sessions: ReadonlyArray<TrialSession>) =>
  [...sessions].sort(
    (a, b) =>
      a.versionNumber - b.versionNumber ||
      (a.finishedAt ?? '￿').localeCompare(b.finishedAt ?? '￿') ||
      a.id.localeCompare(b.id),
  )

/**
 * Делит копию на файлы не больше `maxBytes`. Инструкции целиком набираются в части по порядку;
 * инструкция, которая сама не помещается, делится общим ядром переноса (`groupSessions`): в каждом
 * куске — инструкция и все версии, доля испытаний целиком, задачи — в куске с последним своим
 * наблюдением, черновик — в первом. Каждая часть проверяется так же, как при восстановлении.
 */
export function packBackup(
  entries: ReadonlyArray<BackupEntry>,
  media: ReadonlyArray<TransferMedia>,
  createdAt: string,
  maxBytes: number = TRANSFER_MAX_BYTES,
  newId: () => string = () => crypto.randomUUID(),
  /** Только для неполной копии: что в неё не вошло. Записывается в каждую часть. */
  omitted?: ReadonlyArray<BackupOmission>,
): BackupFileOut[] {
  const tooBig = (detail: string): never => {
    throw new TransferFileError(`Резервную копию нельзя разделить на файлы: ${detail}`)
  }
  const base = {
    format: BACKUP_FORMAT,
    formatVersion: BACKUP_FORMAT_VERSION,
    createdAt,
    ...(omitted ? { omitted: [...omitted] } : {}),
  } as const
  const whole = serialize({ ...base, entries: [...entries], media: [...media] })
  if (whole.bytes <= maxBytes) {
    assertRestorable(whole.text)
    return [whole]
  }

  const setId = newId()
  const placeholder = { setId, index: TRANSFER_MAX_PARTS, count: TRANSFER_MAX_PARTS }
  const headerBytes = utf8Bytes(JSON.stringify({ ...base, part: placeholder, checksum: '0'.repeat(16), entries: [], media: [] }))
  const budget = maxBytes - headerBytes

  // Сначала части только с изображениями: при восстановлении версия записывается, когда все её изображения уже на месте.
  const mediaParts: TransferMedia[][] = []
  let mediaUsed = 0
  for (const item of media) {
    const size = utf8Bytes(JSON.stringify(item)) + 1
    if (size > budget) tooBig('одно изображение не помещается в файл.')
    const current = mediaParts.at(-1)
    if (!current || mediaUsed + size > budget || current.length >= TRANSFER_MEDIA_MAX) {
      mediaParts.push([item])
      mediaUsed = size
    } else {
      current.push(item)
      mediaUsed += size
    }
  }
  const sizeOf = (entry: BackupEntry) => utf8Bytes(JSON.stringify(entry)) + 1

  // Кусочки: целые инструкции или части одной большой инструкции.
  const pieces: BackupEntry[] = []
  for (const entry of entries) {
    if (sizeOf(entry) <= budget && entry.sessions.length <= 2000) {
      pieces.push(entry)
      continue
    }
    const skeleton: BackupEntry = { ...entry, sessions: [], issues: [], draft: null, piece: { index: TRANSFER_MAX_PARTS, count: TRANSFER_MAX_PARTS } }
    const reserve =
      entry.issues.reduce((n, issue) => n + utf8Bytes(JSON.stringify(issue)) + 1, 0) +
      (entry.draft ? utf8Bytes(JSON.stringify(entry.draft)) : 0)
    const sessionBudget = budget - sizeOf(skeleton) - reserve
    if (sessionBudget <= 0) tooBig(`версии и задачи инструкции «${entry.instruction.title}» не помещаются в один файл.`)
    const { groups, issuesByGroup } = groupSessions(sortSessions(entry.sessions), entry.issues, sessionBudget, () =>
      tooBig(`одно испытание инструкции «${entry.instruction.title}» не помещается в файл.`),
    )
    groups.forEach((group, i) => {
      pieces.push({
        ...entry,
        draft: i === 0 ? entry.draft : null,
        sessions: group,
        issues: issuesByGroup[i]!,
        ...(groups.length > 1 ? { piece: { index: i + 1, count: groups.length } } : {}),
      })
    })
  }

  const parts: BackupEntry[][] = entries.length > 0 ? [[]] : []
  let used = 0
  for (const piece of pieces) {
    const size = sizeOf(piece)
    const current = parts.at(-1)!
    // Куски одной инструкции — всегда в разных частях: так они загружаются по порядку.
    const sameInstruction = current.some((p) => p.instruction.id === piece.instruction.id)
    if (current.length > 0 && (used + size > budget || sameInstruction)) {
      parts.push([piece])
      used = size
    } else {
      current.push(piece)
      used += size
    }
  }
  const count = mediaParts.length + parts.length
  if (count < 2) tooBig('копию не удалось разделить на части.')
  if (count > TRANSFER_MAX_PARTS) tooBig(`получилось бы больше ${TRANSFER_MAX_PARTS} частей.`)
  const contents = [
    ...mediaParts.map((m) => ({ entries: [] as BackupEntry[], media: m })),
    ...parts.map((part) => ({ entries: part, media: [] as TransferMedia[] })),
  ]

  return contents.map((content, i) => {
    const out = serialize({ ...base, part: { setId, index: i + 1, count }, ...content })
    if (out.bytes > maxBytes) tooBig('часть превысила предел размера.')
    assertRestorable(out.text)
    return out
  })
}

/** Копия, которую приложение само не смогло бы восстановить, не создаётся. */
function assertRestorable(text: string) {
  parseBackup(text)
}

/** Сводка содержимого копии — для предпросмотра до сохранения и после выбора файла. */
export type BackupCounts = {
  instructions: number
  versions: number
  drafts: number
  finished: number
  running: number
  issues: number
  images: number
}

export function countEntries(entries: ReadonlyArray<BackupEntry>, media: ReadonlyArray<{ id: string }> = []): BackupCounts {
  return {
    images: new Set(media.map((m) => m.id)).size,
    instructions: new Set(entries.map((e) => e.instruction.id)).size,
    versions: new Set(entries.flatMap((e) => e.versions.map((v) => v.id))).size,
    drafts: entries.filter((e) => e.draft).length,
    finished: entries.reduce((n, e) => n + e.sessions.filter((s) => s.status === 'finished').length, 0),
    running: entries.reduce((n, e) => n + e.sessions.filter((s) => s.status !== 'finished').length, 0),
    issues: entries.reduce((n, e) => n + e.issues.length, 0),
  }
}

/** Собирает запись копии из данных одной инструкции. */
export function buildEntry(input: {
  instruction: Instruction
  versions: ReadonlyArray<InstructionVersion>
  draft: Draft | null
  sessions: ReadonlyArray<TrialSession>
  issues: ReadonlyArray<Issue>
}): BackupEntry {
  return {
    instruction: input.instruction,
    versions: [...input.versions].sort((a, b) => a.number - b.number),
    draft: input.draft,
    sessions: sortSessions(input.sessions),
    issues: [...input.issues],
  }
}
