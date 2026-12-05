/** Русское склонение по числу: plural(5, ['шаг', 'шага', 'шагов']) → 'шагов'. */
export function plural(n: number, forms: readonly [string, string, string]): string {
  const mod10 = n % 10
  const mod100 = n % 100
  if (mod10 === 1 && mod100 !== 11) return forms[0]
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return forms[1]
  return forms[2]
}

export const countSteps = (n: number) => `${n} ${plural(n, ['действие', 'действия', 'действий'])}`

const dateFormat = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' })
const timeFormat = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' })
const shortDate = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short' })

export function formatDate(iso: string): string {
  return dateFormat.format(new Date(iso))
}

export function formatDateTime(iso: string): string {
  const date = new Date(iso)
  return `${dateFormat.format(date)}, ${timeFormat.format(date)}`
}

export function formatTime(iso: string): string {
  return timeFormat.format(new Date(iso))
}

/** «сегодня», «вчера» или короткая дата — для списков. */
export function formatRelativeDay(iso: string, now = new Date()): string {
  const date = new Date(iso)
  const startOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const days = Math.round((startOf(now) - startOf(date)) / 86_400_000)
  if (days === 0) return `сегодня в ${timeFormat.format(date)}`
  if (days === 1) return `вчера в ${timeFormat.format(date)}`
  return shortDate.format(date).replace('.', '')
}
