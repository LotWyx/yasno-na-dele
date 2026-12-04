import { z } from 'zod'
import { isVersionIntact } from './checksum'
import { duplicateStepPositions } from './draft'
import { issueSchema, type Issue } from './issues'
import { isDifficulty, trialSessionSchema, validateTrialRecord, type TrialSession } from './trial'
import { draftSchema, instructionSchema, instructionVersionSchema, type Draft, type Instruction, type InstructionVersion } from './types'

/**
 * Формат файла переноса между устройствами. Файл создаётся и читается только в браузере.
 *
 * Версия формата растёт при несовместимом изменении. Старое приложение отказывается читать
 * файл более новой версии, а не пытается угадать его смысл.
 */
export const TRANSFER_FORMAT = 'yasno-na-dele' as const
export const TRANSFER_FORMAT_VERSION = 1 as const
/**
 * Предел размера одного файла — фактического UTF-8 текста JSON. Общий для экспорта и импорта:
 * экспорт не создаёт файл больше предела (большой набор делится на части), импорт проверяет
 * размер до чтения файла, поэтому чрезмерно большой файл не загружается в память.
 * 4 МиБ (4 194 304 байта, см. PRD FR-05) вмещают сотни испытаний и десятки полных версий в одном файле.
 */
export const TRANSFER_MAX_BYTES = 4 * 1024 * 1024
export const TRANSFER_MAX_LABEL = '4 МБ'
/** Наибольшее число частей одного набора. */
export const TRANSFER_MAX_PARTS = 100

export const utf8Bytes = (text: string) => new TextEncoder().encode(text).length
/** Компактная запись без отступов: размер файла и его проверка считаются по этому тексту. */
export const serializeBundle = (bundle: TransferBundle) => JSON.stringify(bundle)

/**
 * Вид файла:
 * - `instruction` — опубликованные версии для наставника (без испытаний и черновика);
 * - `results` — версии, завершённые испытания и задачи редактору, при желании — черновик.
 */
export const transferKindSchema = z.enum(['instruction', 'results'])
export type TransferKind = z.infer<typeof transferKindSchema>

/**
 * Часть большого набора. Все части одного набора имеют общий `setId`. Задача лежит в той части,
 * где находится последнее из её наблюдений, поэтому загрузка по порядку номеров всегда проходит.
 */
export const transferPartSchema = z
  .object({
    setId: z.uuid(),
    index: z.number().int().min(1),
    count: z.number().int().min(2).max(TRANSFER_MAX_PARTS),
  })
  .refine((part) => part.index <= part.count)
export type TransferPart = z.infer<typeof transferPartSchema>

const bundleShape = {
  format: z.literal(TRANSFER_FORMAT),
  formatVersion: z.literal(TRANSFER_FORMAT_VERSION),
  kind: transferKindSchema,
  exportedAt: z.iso.datetime({ offset: true }),
  instruction: instructionSchema,
  versions: z.array(instructionVersionSchema).min(1).max(500),
  draft: draftSchema.nullable(),
  part: transferPartSchema.optional(),
}
/** Файл: ограничения на число записей защищают от чрезмерных файлов. */
export const transferBundleSchema = z.object({
  ...bundleShape,
  sessions: z.array(trialSessionSchema).max(2000),
  issues: z.array(issueSchema).max(2000),
})
export type TransferBundle = z.infer<typeof transferBundleSchema>
/** Весь набор до деления на части — без ограничения числа испытаний. */
const fullBundleSchema = z.object({ ...bundleShape, sessions: z.array(trialSessionSchema), issues: z.array(issueSchema) })

/** Ошибка чтения файла: понятное сообщение для человека, без технических подробностей. */
export class TransferFileError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'TransferFileError'
  }
}

/** Собирает файл из данных одной инструкции. Повреждённые и незавершённые испытания не попадают в файл. */
export function buildBundle(input: {
  kind: TransferKind
  instruction: Instruction
  versions: ReadonlyArray<InstructionVersion>
  draft: Draft | null
  sessions: ReadonlyArray<TrialSession>
  issues: ReadonlyArray<Issue>
  includeDraft: boolean
  now: string
}): TransferBundle {
  const results = input.kind === 'results'
  const bundle: TransferBundle = {
    format: TRANSFER_FORMAT,
    formatVersion: TRANSFER_FORMAT_VERSION,
    kind: input.kind,
    exportedAt: input.now,
    instruction: input.instruction,
    versions: [...input.versions].sort((a, b) => a.number - b.number),
    draft: results && input.includeDraft ? input.draft : null,
    sessions: results ? input.sessions.filter((s) => s.status === 'finished') : [],
    issues: results ? [...input.issues] : [],
  }
  // Набор, который приложение само не смогло бы прочитать, не создаётся.
  const problems = checkBundle(fullBundleSchema.parse(bundle))
  if (problems.length > 0) throw new TransferFileError(problems[0]!)
  return bundle
}

export const TOO_BIG_MESSAGE = `Файл больше ${TRANSFER_MAX_LABEL}. Приложение сохраняет большие наборы частями не больше ${TRANSFER_MAX_LABEL} — выберите одну из частей или сохраните файл заново.`

/** Разбор текста файла: JSON, формат, версия формата и схема. */
export function parseBundle(text: string): TransferBundle {
  if (utf8Bytes(text) > TRANSFER_MAX_BYTES) throw new TransferFileError(TOO_BIG_MESSAGE)
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new TransferFileError('Файл не читается: это не JSON или он обрезан при передаче.')
  }
  const head = z.object({ format: z.unknown(), formatVersion: z.unknown() }).safeParse(raw)
  if (!head.success || head.data.format !== TRANSFER_FORMAT) {
    throw new TransferFileError('Это не файл «Ясно на деле». Выберите файл, сохранённый в приложении.')
  }
  if (typeof head.data.formatVersion !== 'number' || head.data.formatVersion > TRANSFER_FORMAT_VERSION) {
    throw new TransferFileError('Файл сохранён более новой версией приложения. Обновите страницу и попробуйте снова.')
  }
  const parsed = transferBundleSchema.safeParse(raw)
  if (!parsed.success) {
    throw new TransferFileError('Файл повреждён: в нём не хватает данных или они неверного вида. Сохраните его заново.')
  }
  const problems = checkBundle(parsed.data)
  if (problems.length > 0) throw new TransferFileError(problems[0]!)
  return parsed.data
}

const unique = (values: string[]) => new Set(values).size === values.length

/**
 * Связность файла целиком: все записи — об одной инструкции, версии целы и пронумерованы
 * по порядку, испытания завершены и проходят тот же контракт целостности, что и в базе,
 * задачи ссылаются на существующие шаги и наблюдения. Пустой список — файл согласован.
 */
export function checkBundle(bundle: z.infer<typeof fullBundleSchema>): string[] {
  const problems: string[] = []
  const { instruction, versions, sessions, issues, draft } = bundle
  const origin = instruction.origin

  if (bundle.kind === 'instruction' && (sessions.length > 0 || issues.length > 0 || draft || bundle.part)) {
    problems.push('Файл для наставника не должен содержать испытаний, задач или черновика.')
  }

  if (!unique(versions.map((v) => v.id))) problems.push('В файле повторяются версии.')
  const numbers = versions.map((v) => v.number).sort((a, b) => a - b)
  if (numbers.some((n, i) => n !== i + 1)) problems.push('Версии в файле пронумерованы не по порядку (нужны 1, 2, 3…).')
  for (const version of versions) {
    if (version.instructionId !== instruction.id) problems.push(`Версия ${version.number} относится к другой инструкции.`)
    if (!isVersionIntact(version)) {
      problems.push(`Текст версии ${version.number} изменён после сохранения файла: контрольная сумма не совпадает.`)
    }
    if (duplicateStepPositions(version.steps).length > 0) problems.push(`В версии ${version.number} повторяются шаги.`)
  }

  const byVersion = new Map(versions.map((v) => [v.id, v]))
  if (!unique(sessions.map((s) => s.id))) problems.push('В файле повторяются испытания.')
  const observationIds = new Map<string, { versionId: string; stepId: string; difficulty: boolean }>()
  let repeatedObservation = false
  for (const session of sessions) {
    const version = byVersion.get(session.instructionVersionId)
    if (!version || session.instructionId !== instruction.id) {
      problems.push('Испытание в файле ссылается на версию, которой в нём нет.')
      continue
    }
    if (session.status !== 'finished') problems.push('В файле есть незавершённое испытание: переносятся только завершённые.')
    if (session.origin !== origin) problems.push('Испытание и инструкция в файле помечены по-разному (пример и собственные данные).')
    if (validateTrialRecord(session, version, true).length > 0) {
      problems.push(`Испытание версии ${version.number} в файле не согласовано с текстом версии.`)
    }
    for (const o of session.observations) {
      if (observationIds.has(o.id)) repeatedObservation = true
      observationIds.set(o.id, { versionId: version.id, stepId: o.stepId, difficulty: isDifficulty(o.outcome) })
    }
  }
  if (repeatedObservation) problems.push('В файле повторяются идентификаторы отметок.')

  if (!unique(issues.map((i) => i.id))) problems.push('В файле повторяются задачи.')
  if (!unique(issues.map((i) => `${i.instructionVersionId}:${i.stepId}`))) problems.push('В файле две задачи на один шаг.')
  for (const issue of issues) {
    const version = byVersion.get(issue.instructionVersionId)
    if (
      !version ||
      issue.instructionId !== instruction.id ||
      version.number !== issue.versionNumber ||
      !version.steps.some((s) => s.stepId === issue.stepId)
    ) {
      problems.push('Задача в файле ссылается на шаг, которого нет.')
      continue
    }
    if (issue.origin !== origin) problems.push('Задача и инструкция в файле помечены по-разному.')
    if (!unique(issue.sourceObservationIds)) problems.push('В задаче повторяются наблюдения.')
    for (const sourceId of issue.sourceObservationIds) {
      const source = observationIds.get(sourceId)
      // В части набора наблюдение может лежать в предыдущей части: его наличие проверяется по базе при загрузке.
      if (!source && bundle.part) continue
      if (!source || source.versionId !== issue.instructionVersionId || source.stepId !== issue.stepId || !source.difficulty) {
        problems.push('Задача в файле ссылается на наблюдение, которого в файле нет.')
        break
      }
    }
  }

  if (draft) {
    if (draft.instructionId !== instruction.id) problems.push('Черновик в файле относится к другой инструкции.')
    const repeated = duplicateStepPositions(draft.steps)
    if (repeated.length > 0) {
      problems.push(
        `В черновике из файла повторяются шаги: у шагов ${repeated.map((i) => i + 1).join(', ')} тот же идентификатор, что у шага выше. Файл повреждён и не загружен.`,
      )
    }
    if (draft.baseVersionId !== null && !byVersion.has(draft.baseVersionId)) {
      problems.push('Черновик в файле начат от версии, которой в файле нет.')
    }
  }
  return [...new Set(problems)]
}

/** Сравнение записей без учёта порядка полей. */
export function sameRecord(a: unknown, b: unknown): boolean {
  return stableStringify(a) === stableStringify(b)
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(',')}}`
  }
  return JSON.stringify(value)
}

/** Имя файла: латиница, чтобы файл без проблем пересылался любыми мессенджерами. */
export function bundleFileName(bundle: TransferBundle): string {
  const date = bundle.exportedAt.slice(0, 10)
  const latest = bundle.versions.at(-1)?.number ?? 0
  const part = bundle.part ? `-part-${bundle.part.index}-of-${bundle.part.count}` : ''
  return `yasno-${bundle.kind === 'instruction' ? 'instruction' : 'results'}-v${latest}-${date}${part}.json`
}

export type TransferFile = { bundle: TransferBundle; name: string; text: string; bytes: number }

/**
 * Превращает набор в файлы не больше `maxBytes` (фактический UTF-8 размер сериализованного JSON).
 * Небольшой набор — один файл. Большой делится по испытаниям: каждая часть содержит инструкцию
 * и все версии, свою долю испытаний целиком (наблюдения не обрезаются), задачи — в части с последним
 * из своих наблюдений, черновик — в первой части. Каждая часть проходит те же проверки, что и при загрузке.
 */
export function packBundle(
  bundle: TransferBundle,
  maxBytes: number = TRANSFER_MAX_BYTES,
  newId: () => string = () => crypto.randomUUID(),
): TransferFile[] {
  const fileOf = (b: TransferBundle): TransferFile => {
    const text = serializeBundle(b)
    return { bundle: b, name: bundleFileName(b), text, bytes: utf8Bytes(text) }
  }
  const whole = fileOf(bundle)
  const fitsSchema = bundle.sessions.length <= 2000 && bundle.issues.length <= 2000
  if (whole.bytes <= maxBytes && fitsSchema) return [whole]

  const tooBig = (detail: string) =>
    new TransferFileError(`Набор слишком велик для переноса файлами: ${detail} Сохраните сначала «Инструкцию для наставника».`)
  const setId = newId()
  const sessions = [...bundle.sessions].sort(
    (a, b) => a.versionNumber - b.versionNumber || (a.finishedAt ?? '').localeCompare(b.finishedAt ?? '') || a.id.localeCompare(b.id),
  )
  const placeholder = { setId, index: TRANSFER_MAX_PARTS, count: TRANSFER_MAX_PARTS }
  const baseBytes = utf8Bytes(serializeBundle({ ...bundle, sessions: [], issues: [], draft: null, part: placeholder }))
  // Запас под задачи и черновик: в худшем случае все они окажутся в одной части.
  const reserve =
    bundle.issues.reduce((n, issue) => n + utf8Bytes(JSON.stringify(issue)) + 1, 0) +
    (bundle.draft ? utf8Bytes(JSON.stringify(bundle.draft)) : 0)
  const budget = maxBytes - baseBytes - reserve
  if (budget <= 0) throw tooBig('версии и задачи вместе не помещаются в один файл.')

  const groups: TrialSession[][] = [[]]
  let used = 0
  for (const session of sessions) {
    const size = utf8Bytes(JSON.stringify(session)) + 1
    if (size > budget) throw tooBig('одно испытание не помещается в файл вместе с версиями.')
    const current = groups.at(-1)!
    if (current.length > 0 && (used + size > budget || current.length >= 2000)) {
      groups.push([session])
      used = size
    } else {
      current.push(session)
      used += size
    }
  }
  if (groups.length > TRANSFER_MAX_PARTS) throw tooBig(`получилось бы больше ${TRANSFER_MAX_PARTS} частей.`)

  const partOf = new Map<string, number>()
  groups.forEach((group, i) => group.forEach((s) => s.observations.forEach((o) => partOf.set(o.id, i))))
  const issuesByPart = groups.map((): Issue[] => [])
  for (const issue of bundle.issues) {
    const parts = issue.sourceObservationIds.map((id) => partOf.get(id) ?? groups.length - 1)
    issuesByPart[parts.length > 0 ? Math.max(...parts) : groups.length - 1]!.push(issue)
  }

  return groups.map((group, i) => {
    const part: TransferBundle = {
      ...bundle,
      draft: i === 0 ? bundle.draft : null,
      sessions: group,
      issues: issuesByPart[i]!,
      part: { setId, index: i + 1, count: groups.length },
    }
    const problems = checkBundle(transferBundleSchema.parse(part))
    if (problems.length > 0) throw new TransferFileError(problems[0]!)
    const file = fileOf(part)
    if (file.bytes > maxBytes) throw tooBig('часть превысила предел размера.')
    return file
  })
}
