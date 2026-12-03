import type { YasnoDatabase } from '../../db/database'
import { createDraftStep, draftFromVersion } from '../../domain/draft'
import { createId, nowIso } from '../../domain/ids'
import { buildVersion } from '../../domain/publish'
import type { Draft, Instruction } from '../../domain/types'

/**
 * Демонстрационный пример. Полностью вымышленный: не содержит данных реальных людей
 * и хранится с пометкой origin: 'demo', отдельно от пользовательских записей.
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

/** Создаёт пример (версии 1 и 2), если его ещё нет. Возвращает id инструкции. */
export async function loadDemo(db: YasnoDatabase): Promise<string> {
  return db.transaction('rw', db.instructions, db.versions, db.drafts, async () => {
    const existing = await findDemoInstruction(db)
    if (existing) return existing.id

    const now = nowIso()
    const instruction: Instruction = {
      id: createId(),
      title: DEMO_TITLE,
      description: DEMO_DESCRIPTION,
      origin: 'demo',
      createdAt: now,
      updatedAt: now,
    }
    const firstDraft: Draft = {
      instructionId: instruction.id,
      title: DEMO_TITLE,
      description: DEMO_DESCRIPTION,
      steps: DEMO_STEPS_V1.map((text) => createDraftStep(text)),
      baseVersionId: null,
      updatedAt: now,
    }
    const v1 = buildVersion(firstDraft, null, 0, now)
    const secondDraft = draftFromVersion(v1, now)
    secondDraft.steps = secondDraft.steps.map((step, index) => ({
      ...step,
      text: DEMO_REVISIONS[index] ?? step.text,
    }))
    const v2 = buildVersion(secondDraft, v1, v1.number, nowIso())

    await db.instructions.add(instruction)
    await db.versions.bulkAdd([v1, v2])
    return instruction.id
  })
}

/** Удаляет только демонстрационные записи. Пользовательские данные не затрагиваются. */
export async function removeDemo(db: YasnoDatabase): Promise<void> {
  await db.transaction('rw', db.instructions, db.versions, db.drafts, async () => {
    const demoIds = (await db.instructions.where('origin').equals('demo').toArray()).map((i) => i.id)
    await db.versions.where('instructionId').anyOf(demoIds).delete()
    await db.drafts.bulkDelete(demoIds)
    await db.instructions.bulkDelete(demoIds)
  })
}
