import type { YasnoDatabase } from '../../db/database'
import { createDraftStep, draftFromVersion } from '../../domain/draft'
import { createId } from '../../domain/ids'
import { buildVersion } from '../../domain/publish'
import type { Issue } from '../../domain/issues'
import { isDifficulty, type Outcome, type Reason, type TrialSession } from '../../domain/trial'
import type { Draft, Instruction, InstructionVersion } from '../../domain/types'

/**
 * Демонстрационный пример. Полностью вымышленный: не содержит данных реальных людей —
 * испытания, заметки и задачи придуманы для показа цикла работы. Все записи хранятся с пометкой
 * origin: 'demo', отдельно от пользовательских.
 */
const DEMO_TITLE = 'Фруктовый десерт'
const DEMO_DESCRIPTION = 'Вымышленный пример для знакомства с приложением: блюдо без плиты.'
const DEMO_STEPS_V1 = [
  'Поставьте пустую миску на стол.',
  'Очистите банан от кожуры.',
  'Разделите банан на небольшие кусочки.',
  'Положите кусочки банана в миску.',
  'Добавьте немного йогурта и перемешайте.',
]
/** Во второй версии уточнены шаги 3 и 5 — те, где в примере возникали вопросы о количестве. */
const DEMO_REVISIONS: Record<number, string> = {
  2: 'Разрежьте банан столовым ножом на кружочки толщиной с палец.',
  4: 'Добавьте 3 столовые ложки йогурта и перемешайте ложкой.',
}

export async function findDemoInstruction(db: YasnoDatabase): Promise<Instruction | undefined> {
  return db.instructions.where('origin').equals('demo').first()
}

/**
 * Вымышленные испытания: [результат по шагам 1–5, причины и заметка для затруднений].
 * Шаг 3 (размер кусочков) затрудняет во всех испытаниях версии 1 — повторяющееся затруднение.
 */
type DemoMark = [Outcome, Reason[]?, string?]
const DEMO_TRIALS_V1: DemoMark[][] = [
  [['independent'], ['independent'], ['prompted', ['quantity'], 'Спросил, какого размера нужны кусочки.'], ['independent'], ['prompted', ['quantity'], 'Уточнял, сколько йогурта.']],
  [['independent'], ['independent'], ['assisted', ['quantity', 'object'], 'Искал нож, показали.'], ['independent'], ['independent']],
  [['independent'], ['prompted', ['completion']], ['prompted', ['quantity']], ['independent'], ['assisted', ['quantity']]],
]
/** Повторные испытания версии 2: шаг 3 прошёл без подсказок, по шагу 5 в одном из трёх остался вопрос. */
const DEMO_TRIALS_V2: DemoMark[][] = [
  [['independent'], ['independent'], ['independent'], ['independent'], ['independent']],
  [['independent'], ['independent'], ['independent'], ['independent'], ['prompted', ['object'], 'Спросил, какая ложка столовая.']],
  [['independent'], ['independent'], ['independent'], ['independent'], ['independent']],
]
const DAY = 86_400_000

function demoTrial(version: InstructionVersion, marks: DemoMark[], finishedAt: Date): TrialSession {
  const finished = finishedAt.toISOString()
  const started = new Date(finishedAt.getTime() - 12 * 60_000).toISOString()
  return {
    id: createId(),
    instructionId: version.instructionId,
    instructionVersionId: version.id,
    versionNumber: version.number,
    origin: 'demo',
    status: 'finished',
    currentStepId: version.steps.at(-1)!.stepId,
    observations: marks.map(([outcome, reasons = [], note = ''], index) => ({
      id: createId(),
      stepId: version.steps[index]!.stepId,
      outcome,
      reasons,
      note,
      updatedAt: finished,
    })),
    startedAt: started,
    finishedAt: finished,
    updatedAt: finished,
    revision: marks.length + 1,
  }
}

function demoIssue(
  version: InstructionVersion,
  stepIndex: number,
  sessions: TrialSession[],
  status: Issue['status'],
  task: string,
  at: string,
): Issue {
  const stepId = version.steps[stepIndex]!.stepId
  return {
    id: createId(),
    instructionId: version.instructionId,
    instructionVersionId: version.id,
    versionNumber: version.number,
    stepId,
    origin: 'demo',
    status,
    task,
    sourceObservationIds: sessions.flatMap((s) =>
      s.observations.filter((o) => o.stepId === stepId && isDifficulty(o.outcome)).map((o) => o.id),
    ),
    createdAt: at,
    updatedAt: at,
    revision: 2,
  }
}

/**
 * Создаёт пример, если его ещё нет: версия 1, три испытания с повторяющимся затруднением,
 * задачи редактору, версия 2 с уточнёнными шагами и два повторных испытания. Возвращает id инструкции.
 */
export async function loadDemo(db: YasnoDatabase): Promise<string> {
  return db.transaction('rw', [db.instructions, db.versions, db.drafts, db.sessions, db.issues], async () => {
    const existing = await findDemoInstruction(db)
    if (existing) return existing.id

    const now = Date.now()
    const at = (daysAgo: number, hour = 11) => {
      const d = new Date(now - daysAgo * DAY)
      d.setHours(hour, 0, 0, 0)
      return d
    }
    const instruction: Instruction = {
      id: createId(),
      title: DEMO_TITLE,
      description: DEMO_DESCRIPTION,
      origin: 'demo',
      createdAt: at(9, 9).toISOString(),
      updatedAt: at(3, 15).toISOString(),
    }
    const firstDraft: Draft = {
      instructionId: instruction.id,
      title: DEMO_TITLE,
      description: DEMO_DESCRIPTION,
      steps: DEMO_STEPS_V1.map((text) => createDraftStep(text)),
      baseVersionId: null,
      revision: 0,
      updatedAt: instruction.createdAt,
    }
    const v1 = buildVersion(firstDraft, null, 0, at(9, 10).toISOString())
    const trialsV1 = DEMO_TRIALS_V1.map((marks, i) => demoTrial(v1, marks, at(8 - i, 11 + i)))

    const secondDraft = draftFromVersion(v1, at(4, 14).toISOString())
    secondDraft.steps = secondDraft.steps.map((step, index) => ({
      ...step,
      text: DEMO_REVISIONS[index] ?? step.text,
    }))
    const v2 = buildVersion(secondDraft, v1, v1.number, at(4, 15).toISOString())
    const trialsV2 = DEMO_TRIALS_V2.map((marks, i) => demoTrial(v2, marks, at(3 - i, 11 + i)))

    const issues = [
      demoIssue(v1, 2, trialsV1, 'fixed', 'Указать, какого размера кусочки и чем резать.', at(4, 16).toISOString()),
      demoIssue(v1, 4, trialsV1, 'retest', 'Назвать количество йогурта в ложках.', at(4, 16).toISOString()),
    ]

    await db.instructions.add(instruction)
    await db.versions.bulkAdd([v1, v2])
    await db.sessions.bulkAdd([...trialsV1, ...trialsV2])
    await db.issues.bulkAdd(issues)
    return instruction.id
  })
}

/** Удаляет только демонстрационные записи. Пользовательские данные не затрагиваются. */
export async function removeDemo(db: YasnoDatabase): Promise<void> {
  await db.transaction('rw', [db.instructions, db.versions, db.drafts, db.sessions, db.issues], async () => {
    const demoIds = (await db.instructions.where('origin').equals('demo').toArray()).map((i) => i.id)
    await db.issues.where('instructionId').anyOf(demoIds).delete()
    await db.sessions.where('instructionId').anyOf(demoIds).delete()
    await db.versions.where('instructionId').anyOf(demoIds).delete()
    await db.drafts.bulkDelete(demoIds)
    await db.instructions.bulkDelete(demoIds)
  })
}

/**
 * Возвращает исходный пример: прежний пример (только записи с origin «demo» — со всеми изменениями
 * в нём) заменяется свежим, одной транзакцией. Собственные инструкции не затрагиваются.
 * Вызывается только по явному нажатию — например, когда в примере не осталось испытаний.
 */
export async function restoreDemo(db: YasnoDatabase): Promise<string> {
  return db.transaction('rw', [db.instructions, db.versions, db.drafts, db.sessions, db.issues], async () => {
    await removeDemo(db)
    return loadDemo(db)
  })
}
