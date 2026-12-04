import { z } from 'zod'

/** Ограничения содержимого. Общие для редактора, валидации и будущего импорта. */
export const LIMITS = {
  titleMax: 90,
  descriptionMax: 200,
  stepTextMax: 300,
  stepsMin: 2,
  stepsMax: 30,
} as const

const isoDate = z.iso.datetime({ offset: true })
const id = z.uuid()

/** Откуда появилась запись: пользовательские данные и демо никогда не смешиваются. */
export const originSchema = z.enum(['user', 'demo'])
export type Origin = z.infer<typeof originSchema>

export const instructionSchema = z.object({
  id,
  /** Рабочее название: совпадает с черновиком или последней версией. */
  title: z.string().max(LIMITS.titleMax),
  description: z.string().max(LIMITS.descriptionMax),
  origin: originSchema,
  createdAt: isoDate,
  updatedAt: isoDate,
})
export type Instruction = z.infer<typeof instructionSchema>

/** Шаг опубликованной версии. `stepId` сохраняется между версиями для той же операции. */
export const stepSchema = z.object({
  stepId: id,
  order: z.number().int().min(0),
  text: z.string().trim().min(1).max(LIMITS.stepTextMax),
})
export type Step = z.infer<typeof stepSchema>

/** Неизменяемый снимок инструкции. После публикации не редактируется. */
export const instructionVersionSchema = z.object({
  id,
  instructionId: id,
  number: z.number().int().min(1),
  title: z.string().trim().min(1).max(LIMITS.titleMax),
  description: z.string().max(LIMITS.descriptionMax),
  steps: z.array(stepSchema).min(LIMITS.stepsMin).max(LIMITS.stepsMax),
  createdAt: isoDate,
  /** Контрольная сумма содержимого — позволяет заметить постороннее изменение записи. */
  checksum: z.string().regex(/^[0-9a-f]{16}$/),
})
export type InstructionVersion = z.infer<typeof instructionVersionSchema>

/** Шаг черновика: текст может быть пустым или длинным, пока редактор работает. */
export const draftStepSchema = z.object({
  stepId: id,
  text: z.string().max(LIMITS.stepTextMax * 2),
})
export type DraftStep = z.infer<typeof draftStepSchema>

/** Изменяемый черновик следующей версии. Один на инструкцию. */
export const draftSchema = z.object({
  instructionId: id,
  title: z.string().max(LIMITS.titleMax * 2),
  description: z.string().max(LIMITS.descriptionMax * 2),
  steps: z.array(draftStepSchema).max(LIMITS.stepsMax * 2),
  /** Версия, от которой начат черновик; `null` — первая версия. */
  baseVersionId: id.nullable(),
  /**
   * Номер сохранённой ревизии черновика. Растёт с каждой записью в базу.
   * Сохранение сверяет его с базой: так правки из другой вкладки не перезаписываются молча.
   * У записей, созданных до появления поля, считается 0.
   */
  revision: z.number().int().min(0).default(0),
  updatedAt: isoDate,
})
export type Draft = z.infer<typeof draftSchema>
