import { CURRENT_INTEGRITY, computeVersionChecksum } from './checksum'
import { diffContent } from './diff'
import { duplicateStepPositions, normalizeText } from './draft'
import { createId } from './ids'
import { MEDIA_LIMITS } from './media'
import { LIMITS, instructionVersionSchema, type Draft, type InstructionVersion } from './types'

export type PublishProblem = {
  code:
    | 'title-empty'
    | 'title-too-long'
    | 'description-too-long'
    | 'too-few-steps'
    | 'too-many-steps'
    | 'step-empty'
    | 'step-too-long'
    | 'duplicate-step-id'
    | 'image-alt-empty'
    | 'image-alt-too-long'
    | 'no-changes'
  message: string
  /** Поле, к которому относится проблема — чтобы перевести на него фокус. */
  target:
    | { kind: 'title' }
    | { kind: 'description' }
    | { kind: 'step'; stepId: string }
    | { kind: 'image-alt'; stepId: string }
    | { kind: 'steps' }
}

/** Проверяет черновик перед публикацией. Пустой список — можно публиковать. */
export function validateDraftForPublish(
  draft: Draft,
  baseVersion: InstructionVersion | null,
): PublishProblem[] {
  const problems: PublishProblem[] = []
  const title = normalizeText(draft.title)
  const description = normalizeText(draft.description)

  if (title === '') {
    problems.push({ code: 'title-empty', message: 'Укажите название инструкции.', target: { kind: 'title' } })
  } else if (title.length > LIMITS.titleMax) {
    problems.push({
      code: 'title-too-long',
      message: `Название длиннее ${LIMITS.titleMax} символов — сократите его.`,
      target: { kind: 'title' },
    })
  }
  if (description.length > LIMITS.descriptionMax) {
    problems.push({
      code: 'description-too-long',
      message: `Описание длиннее ${LIMITS.descriptionMax} символов — сократите его.`,
      target: { kind: 'description' },
    })
  }

  draft.steps.forEach((step, index) => {
    const text = normalizeText(step.text)
    if (text === '') {
      problems.push({
        code: 'step-empty',
        message: `Действие ${index + 1} пустое. Заполните его или удалите.`,
        target: { kind: 'step', stepId: step.stepId },
      })
    } else if (text.length > LIMITS.stepTextMax) {
      problems.push({
        code: 'step-too-long',
        message: `Действие ${index + 1} длиннее ${LIMITS.stepTextMax} символов. Разделите его на два действия.`,
        target: { kind: 'step', stepId: step.stepId },
      })
    }
    if (step.image) {
      const alt = normalizeText(step.image.alt)
      if (alt === '') {
        problems.push({
          code: 'image-alt-empty',
          message: `У изображения в действии ${index + 1} нет описания. Опишите, что на нём видно: так действие поймут и те, кто не видит изображение.`,
          target: { kind: 'image-alt', stepId: step.stepId },
        })
      } else if (alt.length > MEDIA_LIMITS.altMax) {
        problems.push({
          code: 'image-alt-too-long',
          message: `Описание изображения в действии ${index + 1} длиннее ${MEDIA_LIMITS.altMax} символов. Сократите его.`,
          target: { kind: 'image-alt', stepId: step.stepId },
        })
      }
    }
  })

  // Повреждённый черновик (импорт, правка базы): два шага с одним идентификатором дали бы версию,
  // по которой нельзя провести испытание. Публикация отклоняется, черновик остаётся.
  const repeated = duplicateStepPositions(draft.steps)
  if (repeated.length > 0) {
    problems.push({
      code: 'duplicate-step-id',
      message: `У действий ${repeated.map((i) => i + 1).join(', ')} тот же внутренний идентификатор, что и у действия выше: черновик повреждён. Разделите повторяющиеся действия и опубликуйте снова.`,
      target: { kind: 'steps' },
    })
  }

  if (draft.steps.length < LIMITS.stepsMin) {
    problems.push({
      code: 'too-few-steps',
      message: `Нужно не меньше ${LIMITS.stepsMin} действий.`,
      target: { kind: 'steps' },
    })
  } else if (draft.steps.length > LIMITS.stepsMax) {
    problems.push({
      code: 'too-many-steps',
      message: `Не больше ${LIMITS.stepsMax} действий в одной инструкции.`,
      target: { kind: 'steps' },
    })
  }

  if (baseVersion && !diffContent(baseVersion, draft).hasChanges) {
    problems.push({
      code: 'no-changes',
      message: `Черновик совпадает с версией ${baseVersion.number}. Внесите правки, чтобы опубликовать новую версию.`,
      target: { kind: 'steps' },
    })
  }

  return problems
}

/** Рекурсивно замораживает объект, чтобы код приложения не мог незаметно изменить версию. */
export function deepFreeze<T>(value: T): Readonly<T> {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const nested of Object.values(value)) deepFreeze(nested)
  }
  return value
}

export class PublishValidationError extends Error {
  readonly problems: PublishProblem[]
  constructor(problems: PublishProblem[]) {
    super(problems.map((problem) => problem.message).join(' '))
    this.name = 'PublishValidationError'
    this.problems = problems
  }
}

/**
 * Собирает неизменяемую версию из черновика.
 * `previousNumber` — номер последней опубликованной версии (0, если версий нет).
 */
export function buildVersion(
  draft: Draft,
  baseVersion: InstructionVersion | null,
  previousNumber: number,
  now: string,
): InstructionVersion {
  const problems = validateDraftForPublish(draft, baseVersion)
  if (problems.length > 0) throw new PublishValidationError(problems)

  const content = {
    id: createId(),
    instructionId: draft.instructionId,
    number: previousNumber + 1,
    title: normalizeText(draft.title),
    description: normalizeText(draft.description),
    createdAt: now,
    steps: draft.steps.map((step, order) => ({
      stepId: step.stepId,
      order,
      text: normalizeText(step.text),
      ...(step.image
        ? { image: { assetId: step.image.assetId, contentHash: step.image.contentHash, alt: normalizeText(step.image.alt) } }
        : {}),
    })),
    integrity: CURRENT_INTEGRITY,
  }
  const version = instructionVersionSchema.parse({
    ...content,
    checksum: computeVersionChecksum(content),
  })
  return deepFreeze(version)
}
