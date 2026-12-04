/**
 * Знак: ось шагов — вертикаль с тремя узлами, последний отмечен галочкой («проверено на деле»).
 * Тот же приём, что и в документах приложения.
 */
export function LogoMark({ size = 32 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <rect width="32" height="32" rx="7" fill="var(--color-brand)" />
      <path d="M11 8.5v15" stroke="#fff" strokeWidth="1.6" opacity="0.45" />
      <circle cx="11" cy="8.5" r="2.4" fill="#fff" />
      <circle cx="11" cy="16" r="2.4" fill="#fff" />
      <path d="M16.5 8.5h7M16.5 16h5" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" opacity="0.7" />
      <path d="M8.2 23.6l2 2 3.8-4.4" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" fill="none" />
      <path d="M16.5 23.5h3" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" opacity="0.7" />
    </svg>
  )
}
