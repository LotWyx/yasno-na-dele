import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { BACKUP_FORMAT_VERSION, checkBackup, packBackup, parseBackup, type BackupFile } from '../domain/backup'
import { createDraftStep } from '../domain/draft'
import { nowIso } from '../domain/ids'
import { setObservation, type Outcome } from '../domain/trial'
import { parseBundle, TransferFileError, type TransferBundle } from '../domain/transfer'
import type { InstructionVersion } from '../domain/types'
import { loadDemo } from '../features/demo/demo'
import { BackupIncompleteError, collectBackup, commitRestore, exportBackup, planRestore, restoreHasChanges } from './backup'
import { YasnoDatabase } from './database'
import { createIssue, updateIssue } from './issues'
import { createInstruction, openDraft, publishDraft, saveDraft } from './repository'
import { ImportChangedError } from './transfer'
import { saveTrial, finishTrial, startTrial } from './trials'

let a: YasnoDatabase
let b: YasnoDatabase

beforeEach(() => {
  a = new YasnoDatabase(`backup-a-${crypto.randomUUID()}`)
  b = new YasnoDatabase(`backup-b-${crypto.randomUUID()}`)
})
afterEach(async () => {
  await a.delete()
  await b.delete()
})

async function publish(db: YasnoDatabase, title: string, texts: string[]) {
  const { instruction, draft } = await createInstruction(db)
  const saved = await saveDraft(db, { ...draft, title, steps: texts.map((t) => createDraftStep(t)) })
  return { instructionId: instruction.id, version: await publishDraft(db, saved) }
}

async function republish(db: YasnoDatabase, version: InstructionVersion, change: (texts: string[]) => string[]) {
  const draft = await openDraft(db, version.instructionId)
  const texts = change(draft.steps.map((s) => s.text))
  const saved = await saveDraft(db, { ...draft, steps: draft.steps.map((s, i) => ({ ...s, text: texts[i]! })) })
  return publishDraft(db, saved)
}

async function trial(db: YasnoDatabase, version: InstructionVersion, marks: Outcome[], finish = true, note = '') {
  let session = await startTrial(db, version.id)
  marks.forEach((outcome, i) => {
    session = setObservation(session, version.steps[i]!.stepId, { outcome, note: i === 1 ? note : '' }, nowIso(), () =>
      crypto.randomUUID(),
    )
  })
  session = await saveTrial(db, session)
  return finish ? finishTrial(db, session) : session
}

/** Все записи базы, без демонстрационных, в устойчивом порядке. */
async function dump(db: YasnoDatabase, includeDemo = false) {
  const keep = <T extends { origin?: string; instructionId?: string }>(rows: T[], demoIds: Set<string>) =>
    rows.filter((r) => includeDemo || !demoIds.has(r.instructionId ?? ''))
  const instructions = await db.instructions.toArray()
  const demoIds = new Set(instructions.filter((i) => i.origin === 'demo').map((i) => i.id))
  const byId = <T,>(rows: T[], key: (row: T) => string) => [...rows].sort((x, y) => key(x).localeCompare(key(y)))
  return {
    instructions: byId(
      instructions.filter((i) => includeDemo || i.origin !== 'demo'),
      (r) => r.id,
    ),
    versions: byId(keep(await db.versions.toArray(), demoIds), (r) => r.id),
    drafts: byId(keep(await db.drafts.toArray(), demoIds), (r) => r.instructionId),
    sessions: byId(keep(await db.sessions.toArray(), demoIds), (r) => r.id),
    issues: byId(keep(await db.issues.toArray(), demoIds), (r) => r.id),
  }
}

/** Библиотека из ТЗ: несколько инструкций, версии, черновики, завершённые и незавершённые испытания, задачи. */
async function richLibrary(db: YasnoDatabase) {
  const tea = await publish(db, 'Чай', ['Налейте воду в чайник.', 'Включите чайник.', 'Положите пакетик в чашку.'])
  const t1 = await trial(db, tea.version, ['independent', 'prompted', 'independent'], true, 'Искал кнопку')
  const t2 = await trial(db, tea.version, ['independent', 'assisted', 'independent'])
  const difficult = [t1, t2].flatMap((s) => s.observations.filter((o) => o.outcome !== 'independent').map((o) => o.id))
  const issue = await createIssue(db, {
    instructionVersionId: tea.version.id,
    stepId: tea.version.steps[1]!.stepId,
    task: 'Указать, где кнопка включения.',
    sourceObservationIds: difficult,
  })
  await updateIssue(db, issue, { status: 'fixed' })
  const v2 = await republish(db, tea.version, (texts) => [texts[0]!, 'Нажмите кнопку внизу чайника.', texts[2]!])
  await trial(db, v2, ['independent', 'independent', 'independent'])
  const running = await trial(db, v2, ['independent', 'prompted'], false)
  // Черновик версии 3 — незавершённая правка.
  const draft3 = await openDraft(db, v2.instructionId)
  await saveDraft(db, { ...draft3, steps: [...draft3.steps, createDraftStep('Подождите 3 минуты.')] })

  const sandwich = await publish(db, 'Бутерброд', ['Возьмите хлеб.', 'Положите сыр.'])
  await trial(db, sandwich.version, ['independent', 'not_tested'])

  // Инструкция без опубликованных версий — только черновик.
  const { draft } = await createInstruction(db)
  await saveDraft(db, { ...draft, title: 'Каша', steps: [createDraftStep('Насыпьте крупу.')] })
  return { tea, v2, running }
}

async function restoreText(db: YasnoDatabase, text: string) {
  const file = parseBackup(text)
  const plan = await planRestore(db, file)
  return { file, plan, result: await commitRestore(db, file, plan) }
}

describe('резервная копия всей библиотеки', () => {
  it('полный круг в чистую базу: все таблицы совпадают, незавершённое испытание и черновики на месте; пример не входит', async () => {
    const { running } = await richLibrary(a)
    await loadDemo(a)

    const backup = await exportBackup(a)
    expect(backup.demoExcluded).toBe(true)
    expect(backup.skipped).toEqual([])
    expect(backup.counts).toEqual({ instructions: 3, versions: 3, drafts: 2, finished: 4, running: 1, issues: 1, images: 0 })
    expect(backup.files).toHaveLength(1)
    const text = backup.files[0]!.text
    expect(JSON.parse(text).format).toBe('yasno-na-dele-backup')
    expect(text).not.toContain('"origin":"demo"')

    const { plan } = await restoreText(b, text)
    expect(plan.add).toEqual({ instructions: 3, versions: 3, drafts: 2, finished: 4, running: 1, issues: 1, images: 0 })
    expect(plan.entries.every((e) => !e.blocked)).toBe(true)
    expect(await dump(b)).toEqual(await dump(a))

    // Незавершённое испытание восстановлено как есть — его можно продолжить.
    const restored = await b.sessions.get(running.id)
    expect(restored).toEqual(running)
    const continued = await finishTrial(b, restored!)
    expect(continued.status).toBe('finished')
  })

  it('повторное восстановление ничего не добавляет и не создаёт дублей', async () => {
    await richLibrary(a)
    const { files } = await exportBackup(a)
    await restoreText(b, files[0]!.text)
    const before = await dump(b)
    const again = await planRestore(b, parseBackup(files[0]!.text))
    expect(restoreHasChanges(again)).toBe(false)
    expect(again.same).toEqual({ instructions: 3, versions: 3, sessions: 5, issues: 1, drafts: 2, images: 0 })
    await commitRestore(b, parseBackup(files[0]!.text), again)
    expect(await dump(b)).toEqual(before)
  })

  it('восстановление в непустую базу только добавляет: свои записи и пример остаются', async () => {
    await richLibrary(a)
    const { files } = await exportBackup(a)
    const own = await publish(b, 'Своя инструкция', ['Шаг один.', 'Шаг два.'])
    await loadDemo(b)
    const before = await dump(b, true)
    await restoreText(b, files[0]!.text)
    const after = await dump(b, true)
    for (const table of Object.keys(before) as Array<keyof typeof before>) {
      for (const row of before[table]) expect(after[table]).toContainEqual(row)
    }
    expect(await b.instructions.get(own.instructionId)).toBeDefined()
    expect(after.instructions).toHaveLength(before.instructions.length + 3)
  })

  it('конфликт: изменённая задача блокирует только свою инструкцию, остальные восстанавливаются', async () => {
    const { tea } = await richLibrary(a)
    const { files } = await exportBackup(a)
    await restoreText(b, files[0]!.text)
    const issue = (await b.issues.where('instructionId').equals(tea.instructionId).first())!
    await updateIssue(b, issue, { task: 'Другая формулировка задачи.' })
    // Новая инструкция на A после копии — появится во второй копии.
    await publish(a, 'Компот', ['Налейте воду.', 'Положите ягоды.'])
    const second = await exportBackup(a)
    const plan = await planRestore(b, parseBackup(second.files[0]!.text))
    const blocked = plan.entries.filter((e) => e.blocked)
    expect(blocked.map((e) => e.title)).toEqual(['Чай'])
    expect(blocked[0]!.plan.conflicts.join(' ')).toContain('Задача по действию версии 1 изменена')
    expect(plan.add.instructions).toBe(1)
    await commitRestore(b, parseBackup(second.files[0]!.text), plan)
    expect((await b.issues.get(issue.id))!.task).toBe('Другая формулировка задачи.')
    expect(await b.instructions.count()).toBe(4)
  })

  it('незавершённое испытание, продолженное после копии, остаётся как есть', async () => {
    const { running, v2 } = await richLibrary(a)
    const { files } = await exportBackup(a)
    await restoreText(b, files[0]!.text)
    const local = (await b.sessions.get(running.id))!
    const advanced = await saveTrial(
      b,
      setObservation(local, v2.steps[2]!.stepId, { outcome: 'independent' }, nowIso(), () => crypto.randomUUID()),
    )
    const plan = await planRestore(b, parseBackup(files[0]!.text))
    const tea = plan.entries.find((e) => e.title === 'Чай')!
    expect(tea.blocked).toBe(false)
    expect(tea.plan.kept.sessions).toBe(1)
    expect(tea.plan.notices.join(' ')).toContain('оставлено как есть')
    await commitRestore(b, parseBackup(files[0]!.text), plan)
    expect(await b.sessions.get(running.id)).toEqual(advanced)
  })

  it('данные изменились после предпросмотра — ничего не записывается', async () => {
    await richLibrary(a)
    const { files } = await exportBackup(a)
    const file = parseBackup(files[0]!.text)
    const plan = await planRestore(b, file)
    await restoreText(b, files[0]!.text)
    await expect(commitRestore(b, file, plan)).rejects.toBeInstanceOf(ImportChangedError)
  })

  it('отказ записи посреди восстановления откатывает всю транзакцию', async () => {
    await richLibrary(a)
    const { files } = await exportBackup(a)
    const file = parseBackup(files[0]!.text)
    const plan = await planRestore(b, file)
    const original = b.issues.bulkAdd.bind(b.issues)
    b.issues.bulkAdd = (() => Promise.reject(new DOMException("Simulated", "QuotaExceededError"))) as unknown as typeof b.issues.bulkAdd
    await expect(commitRestore(b, file, plan)).rejects.toThrow()
    b.issues.bulkAdd = original
    expect(await dump(b)).toEqual({ instructions: [], versions: [], drafts: [], sessions: [], issues: [] })
    // После устранения отказа восстановление проходит.
    await commitRestore(b, file, await planRestore(b, file))
    expect(await dump(b)).toEqual(await dump(a))
  })

  it('большая библиотека делится на части; восстановление по порядку даёт ту же базу', async () => {
    await richLibrary(a)
    const big = await publish(a, 'Большая инструкция', ['Первый шаг.', 'Второй шаг.', 'Третий шаг.'])
    const sessions = []
    for (let i = 0; i < 12; i += 1) sessions.push(await trial(a, big.version, ['prompted', 'independent', 'assisted'], i < 11))
    await createIssue(a, {
      instructionVersionId: big.version.id,
      stepId: big.version.steps[0]!.stepId,
      task: 'Уточнить первый шаг.',
      sourceObservationIds: sessions.slice(0, 11).map((s) => s.observations[0]!.id),
    })

    const preview = await collectBackup(a)
    const files = packBackup(preview.entries, preview.media, nowIso(), 9000)
    expect(files.length).toBeGreaterThan(2)
    for (const f of files) expect(f.bytes).toBeLessThanOrEqual(9000)
    // Большая инструкция разделена на куски — в разных частях.
    const pieces = files.flatMap((f) => f.file.entries.filter((e) => e.instruction.id === big.instructionId))
    expect(pieces.length).toBeGreaterThan(1)
    expect(new Set(files.map((f) => f.file.part!.setId)).size).toBe(1)

    // Не по порядку: кусок с задачей, чьи наблюдения в предыдущих частях, блокируется с объяснением.
    const withIssue = files.findIndex((f) => f.file.entries.some((e) => e.issues.some((i) => i.instructionId === big.instructionId)))
    expect(withIssue).toBeGreaterThan(0)
    const early = await planRestore(b, parseBackup(files[withIssue]!.text))
    const entry = early.entries.find((e) => e.instructionId === big.instructionId)!
    expect(entry.blocked).toBe(true)
    expect(entry.plan.conflicts.join(' ')).toContain('Сначала загрузите части')

    for (const f of files) await restoreText(b, f.text)
    expect(await dump(b)).toEqual(await dump(a))
  })

  it('файл проверяется: контрольная сумма, формат, пример, чужой формат', async () => {
    await richLibrary(a)
    const { files } = await exportBackup(a)
    const text = files[0]!.text

    // Правка заметки после сохранения замечается.
    expect(text).toContain('Искал кнопку')
    expect(() => parseBackup(text.replace('Искал кнопку', 'Искал кнопку!'))).toThrow(/изменена или повреждена/)
    expect(() => parseBackup(text.slice(0, -10))).toThrow(/не читается/)
    expect(() => parseBackup(JSON.stringify({ ...JSON.parse(text), formatVersion: BACKUP_FORMAT_VERSION + 1 }))).toThrow(/более новой версией/)

    // Пример в копии не допускается.
    const raw = JSON.parse(text) as BackupFile
    const demo = { ...raw, entries: raw.entries.map((e, i) => (i === 0 ? { ...e, instruction: { ...e.instruction, origin: 'demo' as const } } : e)) }
    expect(checkBackup(demo).join(' ')).toContain('демонстрационный пример')

    // Файл переноса и резервная копия не путаются.
    const bundle: Partial<TransferBundle> = { format: 'yasno-na-dele', formatVersion: 1 }
    expect(() => parseBackup(JSON.stringify(bundle))).toThrow(/файл переноса одной инструкции/)
    expect(() => parseBundle(text)).toThrow(TransferFileError)
    expect(() => parseBundle(text)).toThrow(/резервная копия всех данных/)
  })

  it('повреждённое испытание не попадает в копию, и об этом сказано до сохранения', async () => {
    const { tea } = await richLibrary(a)
    const victim = (await a.sessions.where('instructionId').equals(tea.instructionId).first())!
    await a.sessions.put({ ...victim, observations: [{ ...victim.observations[0]!, stepId: crypto.randomUUID() }] })
    const preview = await collectBackup(a)
    expect(preview.skipped).toEqual([{ title: 'Чай', reason: 'одно испытание повреждено и не войдёт в копию.', scope: 'part' }])
    expect(preview.complete).toBe(false)
    expect(preview.counts.finished + preview.counts.running).toBe(4)
    // Обычная копия при потере данных не создаётся; неполная — только явным выбором и с перечнем пропусков.
    await expect(exportBackup(a)).rejects.toThrow(BackupIncompleteError)
    const partial = await exportBackup(a, { allowIncomplete: true })
    const file = parseBackup(partial.files[0]!.text)
    expect(file.omitted).toEqual([{ title: 'Чай', reason: 'одно испытание повреждено и не войдёт в копию.' }])
    expect(partial.files[0]!.name).toMatch(/^yasno-backup-incomplete-/)
  })

  it('пустая библиотека: файлов нет', async () => {
    await loadDemo(a)
    const backup = await exportBackup(a)
    expect(backup.files).toEqual([])
    expect(backup.demoExcluded).toBe(true)
  })
})
