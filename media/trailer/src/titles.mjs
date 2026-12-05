/**
 * Титры, фоны и рамки трейлера в стиле V5: светлый серо-зелёный фон, зелёные акценты,
 * графитовый текст, Golos Text, мягкие скругления, собственная монограмма «Я».
 *
 * Каждый слой — PNG 1920×1080 (прозрачный, если это наложение) в media/trailer/.work/titles/.
 * Геометрия окон должна совпадать с build.mjs (LAYOUT).
 *
 * Запуск из корня репозитория: node media/trailer/src/titles.mjs
 */
import { mkdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from 'playwright'
import { LAYOUT, SITE_LABEL } from './layout.mjs'

const ROOT = resolve(import.meta.dirname, '..')
const REPO = resolve(ROOT, '../..')
const OUT = resolve(ROOT, '.work/titles')
mkdirSync(OUT, { recursive: true })

const font = (file) =>
  readFileSync(resolve(REPO, 'node_modules/@fontsource-variable/golos-text/files', file)).toString('base64')
const FONTS = `
@font-face{font-family:Golos;font-weight:400 900;src:url(data:font/woff2;base64,${font('golos-text-cyrillic-wght-normal.woff2')}) format('woff2');unicode-range:U+0301,U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116}
@font-face{font-family:Golos;font-weight:400 900;src:url(data:font/woff2;base64,${font('golos-text-latin-wght-normal.woff2')}) format('woff2');unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD}`
const LOGO = readFileSync(resolve(REPO, 'public/brand/logo-mark.svg'), 'utf8').replace(/<title>.*?<\/title>/, '')
const BANANA = `data:image/jpeg;base64,${readFileSync(resolve(REPO, 'scripts/demo/banana-slices.jpg')).toString('base64')}`

const C = {
  canvas: '#f5f7f6',
  paper: '#ffffff',
  sunken: '#eef2ef',
  ink: '#19272d',
  inkSoft: '#26343a',
  muted: '#65716c',
  line: '#dde6dc',
  brand: '#258500',
  brandStrong: '#1c6d00',
  tint: '#e9f8df',
  tintStrong: '#d2efbf',
  marker: '#fcd679',
  markerSoft: '#fef5d9',
  amberInk: '#6b4200',
}

const BASE_CSS = `${FONTS}
*{box-sizing:border-box;margin:0}
html,body{width:1920px;height:1080px;overflow:hidden;background:transparent}
body{font-family:Golos,sans-serif;color:${C.ink};-webkit-font-smoothing:antialiased;position:relative}
.canvas{position:absolute;inset:0;background:radial-gradient(1100px 700px at 88% -8%,${C.tint} 0,rgba(233,248,223,0) 70%),
  radial-gradient(900px 600px at -6% 108%,#eaf1ec 0,rgba(234,241,236,0) 70%),${C.canvas}}
.eyebrow{display:inline-flex;align-items:center;gap:12px;font-size:26px;font-weight:650;color:${C.brandStrong};letter-spacing:.01em}
.eyebrow::before{content:'';width:12px;height:12px;border-radius:50%;background:${C.brand}}
.caption{font-size:56px;font-weight:720;letter-spacing:-.022em;line-height:1.08;white-space:nowrap}
.sub{font-size:27px;line-height:1.35;color:${C.inkSoft}}
.abs{position:absolute}
.logo svg{display:block;width:100%;height:auto}
`

const page = await (await chromium.launch()).newPage({ viewport: { width: 1920, height: 1080 } })

async function shot(name, body, { transparent = true, fit = [] } = {}) {
  await page.setContent(`<!doctype html><html lang="ru"><head><style>${BASE_CSS}</style></head><body>${body}</body></html>`)
  await page.evaluate(() => document.fonts.ready)
  // Длинную подпись уменьшаем, чтобы она уместилась в одну строку.
  for (const [selector, max] of fit) {
    await page.evaluate(
      ([selector, max]) => {
        for (const el of document.querySelectorAll(selector)) {
          let size = parseFloat(getComputedStyle(el).fontSize)
          while (el.scrollWidth > max && size > 30) el.style.fontSize = `${(size -= 1)}px`
        }
      },
      [selector, max],
    )
  }
  await page.screenshot({ path: resolve(OUT, `${name}.png`), omitBackground: transparent })
}

/* ───── Окно браузера и телефон: фон сцены без текста ───── */

const W = LAYOUT.window
await shot(
  'frame-desktop',
  `<div class="canvas"></div>
  <div class="abs" style="left:${W.x}px;top:${W.barY}px;width:${W.width}px;height:${W.bar + W.height}px;border-radius:22px;background:${C.paper};
    box-shadow:0 2px 4px rgb(25 39 45/.06),0 34px 80px -30px rgb(25 39 45/.38)"></div>
  <div class="abs" style="left:${W.x}px;top:${W.barY}px;width:${W.width}px;height:${W.bar}px;display:flex;align-items:center;gap:10px;padding:0 20px;border-bottom:1px solid ${C.line}">
    <i style="width:12px;height:12px;border-radius:50%;background:${C.line}"></i><i style="width:12px;height:12px;border-radius:50%;background:${C.line}"></i><i style="width:12px;height:12px;border-radius:50%;background:${C.line}"></i>
    <span style="margin-left:18px;display:inline-flex;align-items:center;gap:8px;font-size:17px;color:${C.muted};background:${C.sunken};border-radius:999px;padding:4px 16px">
      <svg width="13" height="15" viewBox="0 0 13 15"><rect x="1" y="6.5" width="11" height="8" rx="2" fill="${C.muted}"/><path d="M3.5 6.5V4.6a3 3 0 0 1 6 0v1.9" fill="none" stroke="${C.muted}" stroke-width="1.6"/></svg>${SITE_LABEL}</span>
  </div>`,
  { transparent: false },
)

const P = LAYOUT.phone
await shot(
  'frame-phone',
  `<div class="canvas"></div>
  <div class="abs" style="left:${P.x - P.bezel}px;top:${P.y - P.bezel}px;width:${P.width + 2 * P.bezel}px;height:${P.height + 2 * P.bezel}px;
    border-radius:${P.radius + P.bezel}px;background:${C.ink};box-shadow:0 40px 90px -34px rgb(25 39 45/.55)"></div>`,
  { transparent: false },
)

/** Маски скругления: белое — видно, чёрное — скрыто. */
await shot(
  'mask-desktop',
  `<div class="abs" style="left:0;top:0;width:${W.width}px;height:${W.height}px;background:#000"></div>
   <div class="abs" style="left:0;top:0;width:${W.width}px;height:${W.height}px;background:#fff;border-radius:0 0 22px 22px"></div>`,
  { transparent: false },
)
await shot(
  'mask-phone',
  `<div class="abs" style="inset:0;background:#000"></div>
   <div class="abs" style="left:0;top:0;width:${P.width}px;height:${P.height}px;background:#fff;border-radius:${P.radius}px"></div>`,
  { transparent: false },
)

await shot('canvas', `<div class="canvas"></div>`, { transparent: false })

/* ───── Подписи сцен с окном ───── */

const desktopCaption = (name, eyebrow, caption, sub) =>
  shot(
    name,
    `<div class="abs" style="left:${W.x}px;top:52px;width:${W.width}px">
      <div class="eyebrow">${eyebrow}</div>
      <div class="caption" style="margin-top:12px">${caption}</div>
      ${sub ? `<div class="sub" style="margin-top:12px;color:${C.muted}">${sub}</div>` : ''}
    </div>`,
    { fit: [['.caption', W.width]] },
  )

await desktopCaption(
  'cap-home',
  'Ясно на деле',
  'Создавайте, проверяйте и улучшайте понятные инструкции',
  'Наставник отмечает, где понадобилась подсказка. Проверяется текст инструкции, а не человек.',
)
await desktopCaption(
  'cap-editor',
  'Редактор',
  'Текст и изображения — в одной инструкции',
  'Действия списком, изображение с обязательным описанием, публикация неизменяемой версии.',
)
await desktopCaption(
  'cap-issues',
  'Замечания',
  'Находите формулировки, которые стоит уточнить',
  'Видно, в каком действии и в скольких испытаниях понадобилась подсказка или помощь.',
)
await desktopCaption(
  'cap-compare',
  'Сравнение версий',
  'Уточняйте текст. Добавляйте изображения. Сравнивайте версии.',
  'Опубликованные версии не меняются: наблюдения остаются привязанными к своему тексту.',
)
await desktopCaption(
  'cap-data',
  'Ваши данные',
  'Работает без аккаунта. Данные хранятся в вашем браузере',
  'Без сервера и автоматической синхронизации: перенос и резервные копии — файлами.',
)

await shot(
  'cap-trial',
  `<div class="abs" style="left:200px;top:0;height:1080px;width:900px;display:flex;flex-direction:column;justify-content:center;gap:22px">
    <div class="eyebrow">Испытание</div>
    <div class="caption" style="font-size:72px;white-space:normal">Проверяйте понятность на практике</div>
    <div class="sub" style="font-size:31px;max-width:820px">Наставник на телефоне отмечает, как прошло каждое действие: самостоятельно, с подсказкой, с помощью…</div>
    <div class="sub" style="font-size:27px;color:${C.muted};max-width:820px">Проверяется инструкция, а не человек. В ролике — вымышленный пример.</div>
  </div>`,
)

/* ───── Сцена 1: проблема ───── */

await shot(
  's1-title',
  `<div class="abs" style="left:0;right:0;top:250px;text-align:center">
    <div class="caption" style="font-size:76px">Инструкция написана.</div>
    <div class="caption" style="font-size:76px;color:${C.brandStrong};margin-top:10px">Но будет ли она понятна?</div>
  </div>`,
)
const sentenceCard = (highlight) => `
  <div class="abs" style="left:230px;width:1460px;top:560px;padding:44px 56px;border-radius:30px;background:${C.paper};
    box-shadow:0 2px 4px rgb(25 39 45/.05),0 30px 70px -30px rgb(25 39 45/.32);display:flex;align-items:center;gap:36px">
    <span style="flex:none;width:76px;height:76px;border-radius:50%;display:grid;place-items:center;font-size:38px;font-weight:700;
      ${highlight ? `background:${C.marker};color:${C.amberInk}` : `background:${C.sunken};color:${C.muted}`}">3</span>
    <span style="font-size:56px;font-weight:560;letter-spacing:-.015em;white-space:nowrap">Разделите банан на
      <span style="${highlight ? `background:${C.markerSoft};border-radius:10px;padding:0 8px;margin:0 -8px;text-decoration:underline dashed ${C.amberInk};text-decoration-thickness:4px;text-underline-offset:12px` : ''}">небольшие</span> кусочки.</span>
  </div>`
await shot('s1-sentence', sentenceCard(false))
await shot(
  's1-highlight',
  `${sentenceCard(true)}
  <div class="abs" style="left:0;right:0;top:850px;text-align:center;font-size:34px;font-weight:600;color:${C.amberInk}">
    Насколько небольшие? Это видно только при выполнении.</div>`,
)

/* ───── Сцена 2 и финал: монограмма и название ───── */

const brand = (size) => `
  <div style="display:flex;align-items:center;justify-content:center;gap:${size * 0.32}px">
    <div class="logo" style="width:${size}px">${LOGO}</div>
    <div style="font-size:${size * 0.62}px;font-weight:760;letter-spacing:-.03em">Ясно на деле</div>
  </div>`
await shot('s2-logo', `<div class="abs" style="left:0;right:0;top:350px">${brand(190)}</div>`)
await shot(
  's2-slogan',
  `<div class="abs" style="left:0;right:0;top:640px;text-align:center" class="sub">
    <div style="font-size:44px;font-weight:560;color:${C.inkSoft}">Создавайте, проверяйте и улучшайте понятные инструкции</div>
  </div>`,
)

await shot('s8-logo', `<div class="abs" style="left:0;right:0;top:250px">${brand(170)}</div>`)
await shot(
  's8-text',
  `<div class="abs" style="left:0;right:0;top:520px;text-align:center">
    <div style="font-size:54px;font-weight:700;letter-spacing:-.02em;color:${C.brandStrong}">Понятность проверяется на практике</div>
    <div style="margin:56px auto 0;display:inline-flex;align-items:center;gap:16px;font-size:40px;font-weight:620;background:${C.paper};
      border-radius:999px;padding:20px 44px;box-shadow:0 2px 4px rgb(25 39 45/.05),0 24px 60px -28px rgb(25 39 45/.35)">
      <svg width="30" height="34" viewBox="0 0 13 15"><rect x="1" y="6.5" width="11" height="8" rx="2" fill="${C.brand}"/><path d="M3.5 6.5V4.6a3 3 0 0 1 6 0v1.9" fill="none" stroke="${C.brand}" stroke-width="1.6"/></svg>
      ${SITE_LABEL}</div>
    <div style="margin-top:44px;font-size:26px;color:${C.muted}">Без регистрации · работает в браузере · данные примера вымышленные</div>
  </div>`,
)

/* ───── Сцена 6: было → стало ───── */

const card = (tone, label, text, foot) => `
  <div style="flex:1;border-radius:26px;padding:38px 42px;display:grid;gap:18px;align-content:start;
    ${tone === 'before' ? `background:${C.sunken};border-left:8px solid #c4d0c3` : `background:${C.tint};border-left:8px solid ${C.brand}`}">
    <div style="font-size:26px;font-weight:650;color:${tone === 'before' ? C.muted : C.brandStrong}">${label}</div>
    <div style="font-size:46px;font-weight:560;line-height:1.2;letter-spacing:-.012em">${text}</div>
    <div style="font-size:26px;font-weight:600;color:${tone === 'before' ? C.amberInk : C.brandStrong}">${foot}</div>
  </div>`
const s6Top = `<div class="abs" style="left:150px;top:70px">
    <div class="eyebrow">Было → стало</div>
    <div class="caption" style="margin-top:12px">Уточняйте текст. Добавляйте изображения.</div></div>`
await shot('s6-title', s6Top)
await shot(
  's6-before',
  `<div class="abs" style="left:150px;top:300px;width:780px;display:flex">${card(
    'before',
    'Версия 1',
    'Разделите банан на <span style="text-decoration:underline dashed #6b4200;text-decoration-thickness:3px;text-underline-offset:10px">небольшие</span> кусочки.',
    'Затруднение в 3 из 3 испытаний',
  )}</div>`,
)
await shot(
  's6-after',
  `<div class="abs" style="left:990px;top:300px;width:780px;display:flex">${card(
    'after',
    'Версия 2 — уточнено',
    'Нарежьте банан кружочками толщиной примерно 1&nbsp;сантиметр.',
    'Затруднение в 0 из 3 испытаний',
  )}</div>`,
)
await shot(
  's6-image',
  `<div class="abs" style="left:990px;top:648px;width:780px;display:flex;align-items:center;gap:28px;background:${C.paper};border-radius:22px;padding:18px;
    box-shadow:0 2px 4px rgb(25 39 45/.05),0 24px 56px -28px rgb(25 39 45/.32)">
    <img src="${BANANA}" style="width:300px;height:225px;object-fit:cover;border-radius:14px">
    <div style="display:grid;gap:10px"><div style="font-size:26px;font-weight:650;color:${C.brandStrong}">+ изображение действия</div>
    <div style="font-size:23px;color:${C.muted};line-height:1.35">С описанием: «кружочки банана на доске; сбоку показана толщина — около 1 сантиметра».</div></div>
  </div>`,
)
await shot(
  's6-note',
  `<div class="abs" style="left:150px;top:690px;width:780px;font-size:26px;line-height:1.45;color:${C.muted}">
    Вымышленный пример. Несколько испытаний — это наблюдения, а не доказательство: новую версию снова проверяют на практике.</div>`,
)

/* ───── Обложка: значок воспроизведения ───── */

await shot(
  'poster-play',
  `<div class="abs" style="left:150px;top:860px;display:inline-flex;align-items:center;gap:22px;background:${C.brand};color:#fff;
    border-radius:999px;padding:18px 40px 18px 22px;box-shadow:0 24px 50px -22px rgb(37 133 0/.7)">
    <span style="width:64px;height:64px;border-radius:50%;background:#fff;display:grid;place-items:center">
      <svg width="26" height="30" viewBox="0 0 26 30"><path d="M3 2 L24 15 L3 28 Z" fill="${C.brand}"/></svg></span>
    <span style="font-size:36px;font-weight:700">Смотреть трейлер</span></div>`,
)

await page.context().browser().close()
console.log('титры готовы:', OUT)
