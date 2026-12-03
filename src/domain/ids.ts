/** UUID v4 для всех сущностей (требование PRD). */
export function createId(): string {
  return crypto.randomUUID()
}

export function nowIso(): string {
  return new Date().toISOString()
}
