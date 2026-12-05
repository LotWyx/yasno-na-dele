/** Общая геометрия кадра 1920×1080 для титров (titles.mjs) и монтажа (build.mjs). */
export const SITE_URL = 'https://lotwyx.github.io/yasno-na-dele/'
export const SITE_LABEL = 'lotwyx.github.io/yasno-na-dele'

export const LAYOUT = {
  /** Окно браузера: полоса адреса сверху, под ней запись экрана 1920×1080, уменьшенная до 1312×738. */
  window: { x: 304, barY: 236, bar: 36, width: 1312, height: 738, get clipY() { return this.barY + this.bar } },
  /** Телефон: запись экрана 780×1688 (390×844 CSS px, DPR 2), уменьшенная до 416×900. */
  phone: { x: 1250, y: 90, width: 416, height: 900, radius: 46, bezel: 14 },
}
