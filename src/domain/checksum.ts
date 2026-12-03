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

/** Каноническое представление: фиксированный порядок полей, чтобы сумма была воспроизводимой. */
function canonical(version: VersionContent): string {
  return JSON.stringify([
    version.id,
    version.instructionId,
    version.number,
    version.title,
    version.description,
    version.createdAt,
    version.steps.map((step) => [step.stepId, step.order, step.text]),
  ])
}

export function computeVersionChecksum(version: VersionContent): string {
  return fnv1a64(canonical(version))
}

export function isVersionIntact(version: InstructionVersion): boolean {
  return computeVersionChecksum(version) === version.checksum
}
