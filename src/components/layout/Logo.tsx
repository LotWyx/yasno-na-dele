/** Знак: три шага-строки, последний отмечен — «проверено на деле». */
export function LogoMark({ size = 32 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <rect width="32" height="32" rx="8" fill="var(--color-brand)" />
      <path d="M8 10h11M8 16h8" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" opacity="0.6" />
      <path d="M8 22h5" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" opacity="0.6" />
      <path d="M17 21.5l3 3 5.5-6.5" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </svg>
  )
}

export function Logo() {
  return (
    <span className="flex items-center gap-2.5">
      <LogoMark />
      <span className="text-[1.0625rem] font-semibold tracking-[-0.01em] text-ink">Ясно на деле</span>
    </span>
  )
}
