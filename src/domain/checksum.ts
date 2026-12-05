import type { InstructionVersion } from './types'

const FNV_OFFSET = 0xcbf29ce484222325n
const FNV_PRIME = 0x100000001b3n
const MASK_64 = 0xffffffffffffffffn

/** FNV-1a (64 бита). Это не криптографическая защита, а способ заметить изменение записи. */
export function fnv1a64(input: string): string {
  let hash = FNV_OFFSET
  for (const byte of new TextEncoder().encode(input)) {
    hash ^= BigInt(byte)
    hash = (hash * FNV_PRIME) & MASK_64
  }
  return hash.toString(16).padStart(16, '0')
}

type VersionContent = Omit<InstructionVersion, 'checksum'>

/** Текущее правило для новых версий. */
export const CURRENT_INTEGRITY = 2 as const

/**
 * Каноническое представление: фиксированный порядок полей, чтобы сумма была воспроизводимой.
 * Правило 1 — как у версий до изображений (не меняется: по нему проверяются уже опубликованные версии).
 * Правило 2 — то же плюс изображение шага: id, SHA-256 содержимого и описание.
 */
function canonical(version: VersionContent): string {
  const head = [version.id, version.instructionId, version.number, version.title, version.description, version.createdAt]
  if (version.integrity === 2) {
    return JSON.stringify([
      'v2',
      ...head,
      version.steps.map((step) => [
        step.stepId,
        step.order,
        step.text,
        step.image ? [step.image.assetId, step.image.contentHash, step.image.alt] : null,
      ]),
    ])
  }
  return JSON.stringify([...head, version.steps.map((step) => [step.stepId, step.order, step.text])])
}

export function computeVersionChecksum(version: VersionContent): string {
  return fnv1a64(canonical(version))
}

/**
 * Версия цела, если сумма совпадает по её правилу. Изображение в версии со старым правилом не защищено
 * суммой — такую запись приложение не создаёт, значит, её изменили в обход: версия считается повреждённой.
 */
export function isVersionIntact(version: InstructionVersion): boolean {
  if (version.integrity !== 2 && version.steps.some((step) => step.image !== undefined)) return false
  return computeVersionChecksum(version) === version.checksum
}

/** Изображения версии, на которые она ссылается (без повторов). */
export function versionAssetIds(version: Pick<InstructionVersion, 'steps'>): string[] {
  return [...new Set(version.steps.flatMap((step) => (step.image ? [step.image.assetId] : [])))]
}
