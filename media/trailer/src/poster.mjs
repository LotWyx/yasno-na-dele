/**
 * Обложка трейлера «Ясно на деле»: три варианта композиции и выбранный вариант для README и сайта.
 *
 * Шаг 1 — снимки настоящих элементов интерфейса с опубликованного сайта (чистые профили Playwright,
 * вымышленный демонстрационный пример, DPR 4, плотная обрезка по содержимому) → .work/poster/ui-*.png:
 *   issue   — замечание к действию 3 версии 1: «Разделите банан на небольшие кусочки», «Затруднение в 3 из 3»;
 *   quote   — наблюдение наставника: «С подсказкой · Неясное количество», «Спросил, какого размера нужны кусочки»;
 *   after   — действие 3 версии 2: «Нарежьте банан кружочками…», изображение, «Было: …» зачёркнуто;
 *   counts  — сравнение: «Затруднение в 3 из 3» → «в 0 из 3»;
 *   phone   — экран испытания на телефоне, действие 3, отмечено «С подсказкой».
 * Шаг 2 — композиции 1920×1080 в HTML (шрифт Golos Text и цвета V5 из style.mjs):
 *   1 «Проблема», 2 «Было → стало», 3 «Вместе» → .work/poster/variant-N.png.
 * Выбранный вариант (CHOSEN) копируется в media/trailer/trailer-poster.png и media/readme/trailer-poster.webp.
 *
 * Запуск из корня репозитория:
 *   node media/trailer/src/poster.mjs            — снимки (если их ещё нет) и все варианты
 *   node media/trailer/src/poster.mjs --capture  — снять элементы интерфейса заново
 */
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from 'playwright'
import { C, FONTS, REPO } from './style.mjs'

const BASE = process.env.BASE_URL ?? 'https://lotwyx.github.io/yasno-na-dele/'
const ROOT = resolve(import.meta.dirname, '..')
const WORK = resolve(ROOT, '.work/poster')
const DURATION = '1:26'
/** Вариант, который становится обложкой (см. reports/trailer-thumbnail-improvement.md). */
const CHOSEN = 3
mkdirSync(WORK, { recursive: true })

const DPR = 4
const ui = (name) => resolve(WORK, `ui-${name}.png`)

/* ───── Шаг 1: снимки элементов интерфейса ───── */

async function loadDemo(page) {
  await page.goto(BASE)
  await page.getByRole('button', { name: 'Посмотреть пример' }).click()
  await page.getByRole('heading', { level: 1, name: 'Фруктовый десерт' }).waitFor()
  // Уведомление «Пример загружен» закрываем, чтобы оно не попадало в кадр.
  const close = page.getByRole('button', { name: /Закрыть|Скрыть/ }).filter({ visible: true })
  if (await close.count()) await close.first().click().catch(() => {})
  return /#\/instructions\/([0-9a-f-]+)/.exec(page.url())[1]
}

/**
 * Плотная рамка содержимого: объединение прямоугольников текста, изображений, значков и элементов
 * со своим фоном или рамкой внутри el (а не всей ширины блока сетки). Координаты — документа.
 */
const tightBox = (el, until) => {
  const rects = []
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT)
  for (let n = walker.currentNode; n; n = walker.nextNode()) {
    if (until && n.nodeType === 1 && n.matches(until)) break
    if (n.nodeType === 3) {
      if (!n.textContent.trim()) continue
      const range = document.createRange()
      range.selectNodeContents(n)
      rects.push(range.getBoundingClientRect())
    } else if (n !== el) {
      const s = getComputedStyle(n)
      const painted = n.matches('img,svg') || s.backgroundColor !== 'rgba(0, 0, 0, 0)' || parseFloat(s.borderTopWidth) > 0
      if (painted) rects.push(n.getBoundingClientRect())
    }
  }
  const r = rects.filter((q) => q.width && q.height)
  const x = Math.min(...r.map((q) => q.left))
  const y = Math.min(...r.map((q) => q.top))
  return {
    x: x + scrollX,
    y: y + scrollY,
    width: Math.max(...r.map((q) => q.right)) - x,
    height: Math.max(...r.map((q) => q.bottom)) - y,
  }
}

/** pad — поля вокруг содержимого: число или { t, r, b, l } в CSS px. */
async function shotOf(page, locator, file, { pad = 14, until } = {}) {
  const p = typeof pad === 'number' ? { t: pad, r: pad, b: pad, l: pad } : pad
  await locator.scrollIntoViewIfNeeded()
  await page.waitForTimeout(250)
  const box = await locator.evaluate(tightBox, until)
  await page.screenshot({
    path: file,
    clip: { x: box.x - p.l, y: box.y - p.t, width: box.width + p.l + p.r, height: box.height + p.t + p.b },
    fullPage: true,
  })
}

async function capture() {
  const browser = await chromium.launch()
  const hide = (page) =>
    page.addStyleTag({
      // Уведомления и курсор ввода не нужны; линия-«рельс» между действиями обрезалась бы на краях снимка,
      // поэтому она скрыта — так приложение само показывает список из одного действия.
      content: '[role="status"],[role="alert"]{visibility:hidden!important} *{caret-color:transparent!important} .step-rail>li::before{display:none!important}',
    })

  // Узкое окно (как телефон): текст переносится, элементы компактные — их можно показать крупно.
  const narrow = await (
    await browser.newContext({ viewport: { width: 440, height: 900 }, deviceScaleFactor: DPR, isMobile: true, hasTouch: true, locale: 'ru-RU' })
  ).newPage()
  const id = await loadDemo(narrow)

  // Замечание и наблюдение к действию 3 версии 1.
  await narrow.goto(`${BASE}#/instructions/${id}/issues`)
  await narrow.getByRole('heading', { level: 1, name: 'Замечания по действиям' }).waitFor()
  await hide(narrow)
  const issueArticle = narrow.locator('article', { has: narrow.getByRole('heading', { name: 'Разделите банан на небольшие кусочки.' }) })
  await shotOf(narrow, issueArticle.locator('header').first(), ui('issue'), { pad: 12 })
  const observations = issueArticle.locator('details').first()
  if (!(await observations.evaluate((d) => d.open))) await observations.locator('summary').click()
  const quote = issueArticle.locator('li', { hasText: 'Спросил, какого размера' }).first()
  await quote.evaluate((li) => li.querySelectorAll('a').forEach((a) => (a.style.display = 'none'))) // без ссылки на испытание
  await quote.scrollIntoViewIfNeeded()
  await quote.screenshot({ path: ui('quote') })

  // Действие 3 версии 2: новая формулировка и изображение (без служебных пометок под ним).
  await narrow.goto(`${BASE}#/instructions/${id}/v/2`)
  await narrow.getByRole('heading', { level: 1 }).waitFor()
  await hide(narrow)
  const after = narrow.locator('li', { hasText: 'Нарежьте банан кружочками толщиной примерно 1 сантиметр.' }).first()
  await after.locator('img').first().evaluate((img) => img.decode?.())
  await after.evaluate((li) => {
    const badge = [...li.querySelectorAll('*')].find((e) => e.children.length === 0 && e.textContent.trim() === 'Добавлено изображение')
    let stop = badge
    while (stop.parentElement && !stop.parentElement.querySelector('img')) stop = stop.parentElement
    stop.dataset.posterStop = ''
  })
  await shotOf(narrow, after, ui('after'), { pad: { t: 14, r: 14, b: 4, l: 14 }, until: '[data-poster-stop]' })

  // Сравнение: счётчики затруднений действия 3 (широкое окно — там они в отдельной колонке).
  const desktop = await (
    await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: DPR, locale: 'ru-RU' })
  ).newPage()
  const did = await loadDemo(desktop)
  await desktop.goto(`${BASE}#/instructions/${did}/compare/1/2`)
  await desktop.getByRole('heading', { level: 1 }).waitFor()
  await hide(desktop)
  const row = desktop.locator('li', { hasText: 'Нарежьте банан кружочками толщиной примерно 1 сантиметр.' }).first()
  await shotOf(desktop, row.locator('div.col-start-2').first(), ui('counts'), { pad: 16 })

  // Испытание на телефоне: действие 3, «С подсказкой» и причина «Неясное количество».
  const phone = await (
    await browser.newContext({ viewport: { width: 390, height: 780 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, locale: 'ru-RU' })
  ).newPage()
  await phone.addInitScript(() => localStorage.setItem('yasno-na-dele:hints', JSON.stringify(['first-trial'])))
  const pid = await loadDemo(phone)
  await phone.goto(`${BASE}#/instructions/${pid}/v/1`)
  await phone.getByRole('button', { name: 'Начать испытание версии 1' }).click()
  const outcome = (name) => phone.locator('label', { has: phone.getByRole('radio', { name, exact: true }) })
  for (const n of [1, 2]) {
    await phone.getByRole('heading', { level: 1, name: `Действие ${n} из 5` }).waitFor()
    await outcome('Самостоятельно').click()
    await phone.getByRole('button', { name: 'Дальше' }).click()
  }
  await phone.getByRole('heading', { level: 1, name: 'Действие 3 из 5' }).waitFor()
  await outcome('С подсказкой').click()
  await phone.locator('label', { has: phone.getByRole('checkbox', { name: 'Неясное количество' }) }).click()
  await hide(phone)
  await phone.evaluate(() => scrollTo(0, 0))
  await phone.waitForTimeout(500)
  await phone.screenshot({ path: ui('phone') })

  await browser.close()
  console.log('элементы интерфейса:', WORK)
}

if (process.argv.includes('--capture') || !['issue', 'quote', 'after', 'counts', 'phone'].every((n) => existsSync(ui(n)))) await capture()

/* ───── Шаг 2: композиции ───── */

const img = (name) => `data:image/png;base64,${readFileSync(ui(name)).toString('base64')}`
const LOGO = readFileSync(resolve(REPO, 'public/brand/logo-horizontal.svg'), 'utf8').replace(/<title>.*?<\/title>/, '')

const CSS = `${FONTS}
*{box-sizing:border-box;margin:0}
html,body{width:1920px;height:1080px;overflow:hidden}
body{font-family:Golos,sans-serif;color:${C.ink};-webkit-font-smoothing:antialiased;position:relative;background:${C.canvas}}
.abs{position:absolute}
.logo svg{display:block;width:100%;height:auto}
/* Заголовок — как .display-title приложения: 600, плотный трекинг. */
.display{font-weight:600;letter-spacing:-.035em;line-height:1.02}
.eyebrow{display:inline-flex;align-items:center;gap:12px;font-size:26px;font-weight:600;color:${C.muted};letter-spacing:.01em}
.eyebrow::before{content:'';width:10px;height:10px;border-radius:50%;background:${C.brand}}
/* Поверхность — как .surface приложения: белая, тонкая линия, мягкая тень. */
.surface{background:${C.paper};border:1px solid ${C.line};border-radius:26px;overflow:hidden;
  box-shadow:0 1px 2px rgb(25 39 45/.05),0 28px 56px -32px rgb(25 39 45/.30)}
.surface img{display:block;width:100%}
.tag{display:inline-flex;align-items:center;gap:10px;font-size:26px;font-weight:600;border-radius:999px;padding:8px 20px}
.tag.before{background:${C.markerSoft};color:${C.amberInk};box-shadow:inset 0 0 0 1.5px ${C.marker}}
.tag.after{background:${C.tint};color:${C.brandStrong};box-shadow:inset 0 0 0 1.5px ${C.tintStrong}}
.play{display:inline-flex;align-items:center;gap:20px;background:${C.brand};color:#fff;border-radius:999px;
  padding:14px 36px 14px 14px;box-shadow:0 18px 36px -20px rgb(37 133 0/.8)}
.play b{width:64px;height:64px;border-radius:50%;background:#fff;display:grid;place-items:center}
.play span{font-size:34px;font-weight:650;letter-spacing:-.01em}
.play small{font-size:28px;font-weight:500;opacity:.8;margin-left:4px}
.note{font-size:22px;line-height:1.4;color:${C.muted}}
`

const play = (left, top) => `<div class="abs play txt" style="left:${left}px;top:${top}px"><b><svg width="24" height="28" viewBox="0 0 24 28"><path d="M3 2.5 L21.5 14 L3 25.5 Z" fill="${C.brand}" stroke="${C.brand}" stroke-width="2.5" stroke-linejoin="round"/></svg></b>
  <span>Смотреть трейлер <small>· ${DURATION}</small></span></div>`
const logo = (left, top, width = 300) => `<div class="abs logo txt" style="left:${left}px;top:${top}px;width:${width}px">${LOGO}</div>`
const eyebrow = (left, top) => `<div class="abs eyebrow txt" style="left:${left}px;top:${top}px">Демонстрация проекта</div>`
const tag = (kind, text, left, top) => `<div class="abs txt" style="left:${left}px;top:${top}px;z-index:5"><span class="tag ${kind}">${text}</span></div>`
const note = (left, top, width, size = 22) => `<div class="abs note txt" style="left:${left}px;top:${top}px;width:${width}px;font-size:${size}px">${FICTION}</div>`
/** Снимок элемента интерфейса на белой поверхности; width — ширина на обложке в px. */
const card = (name, { left, top, width, z = 1, radius = 26 }) =>
  `<div class="abs surface" style="left:${left}px;top:${top}px;width:${width}px;z-index:${z};border-radius:${radius}px"><img src="${img(name)}"></div>`
const phone = ({ left, top, width }) => `<div class="abs surface phone" style="left:${left}px;top:${top}px;width:${width}px;border-radius:56px;background:${C.ink};border:0;padding:13px;
  box-shadow:0 36px 72px -30px rgb(25 39 45/.55)"><div style="border-radius:44px;overflow:hidden;background:#fff"><img src="${img('phone')}"></div></div>`
const FICTION = 'Вымышленный пример из демонстрации. Несколько испытаний — наблюдения, а не доказательство.'
const HEAD = (size, breaks) =>
  `Понятно написано.${breaks ? '<br>' : ' '}<span style="color:${C.brandStrong}">А понятно ли${breaks === 3 ? '<br>' : ' '}на деле?</span>`

/** Кривая стрелка «после испытаний» между карточками варианта 3. */
const bend = (left, top) => `<svg class="abs" style="left:${left}px;top:${top}px" width="200" height="190" viewBox="0 0 200 190">
  <path d="M20 8 C 20 110, 70 160, 170 160" fill="none" stroke="${C.brand}" stroke-width="6" stroke-linecap="round"/>
  <path d="M150 138 L174 160 L150 182" fill="none" stroke="${C.brand}" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/></svg>`
const arrow = (left, top) => `<svg class="abs" style="left:${left}px;top:${top}px" width="150" height="80" viewBox="0 0 150 80">
  <path d="M8 40 H132 M104 12 L138 40 L104 68" fill="none" stroke="${C.brand}" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/></svg>`

const VARIANTS = {
  /** 1. Проблема: вопрос-заголовок, замечание «3 из 3», слова наставника и телефон с «С подсказкой». */
  1: () => `
    ${logo(120, 92, 290)}
    ${eyebrow(120, 228)}
    <h1 class="abs display txt" style="left:114px;top:278px;font-size:108px">${HEAD(108, 3)}</h1>
    ${phone({ left: 1388, top: 84, width: 424 })}
    ${card('issue', { left: 720, top: 548, width: 700, z: 2 })}
    ${card('quote', { left: 800, top: 884, width: 580, z: 3, radius: 22 })}
    ${play(120, 930)}`,

  /** 2. Было → стало: две версии действия крупно и рядом, заголовок — строкой сверху. */
  2: () => `
    ${logo(120, 80, 260)}
    <div class="abs eyebrow txt" style="right:120px;top:94px">Демонстрация проекта</div>
    <h1 class="abs display txt" style="left:116px;top:168px;font-size:72px;white-space:nowrap">${HEAD(72)}</h1>
    ${tag('before', 'Было · версия 1', 120, 300)}
    ${card('issue', { left: 120, top: 368, width: 700 })}
    ${card('quote', { left: 120, top: 700, width: 700, radius: 22 })}
    ${arrow(886, 580)}
    ${tag('after', 'Стало · версия 2', 1100, 300)}
    ${card('after', { left: 1100, top: 368, width: 700 })}
    ${play(120, 916)}
    ${note(1100, 966, 700, 21)}`,

  /** 3. Вместе: сильный заголовок слева; справа действие проходит путь от замечания к уточнённой версии. */
  3: () => `
    ${logo(120, 96, 300)}
    ${eyebrow(120, 246)}
    <h1 class="abs display txt" style="left:114px;top:296px;font-size:88px">${HEAD(88, 3)}</h1>
    <p class="abs txt" style="left:120px;top:612px;width:700px;font-size:31px;line-height:1.38;color:${C.inkSoft}">Наставник отмечает, где понадобилась подсказка. Редактор уточняет действие и проверяет новую версию.</p>
    ${play(120, 900)}
    ${tag('before', 'Было · версия 1', 980, 92)}
    ${card('issue', { left: 980, top: 148, width: 600 })}
    ${bend(1010, 432)}
    ${tag('after', 'Стало · версия 2', 1250, 440)}
    ${card('after', { left: 1250, top: 496, width: 560, z: 2 })}
    ${note(1250, 970, 560, 20)}`,
}

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } })
const only = process.argv.find((a) => /^\d$/.test(a))
for (const [n, body] of Object.entries(VARIANTS)) {
  if (only && only !== n) continue
  await page.setContent(`<!doctype html><html lang="ru"><head><style>${CSS}</style></head><body>${body()}</body></html>`)
  await page.evaluate(() => Promise.all([document.fonts.ready, ...[...document.images].map((i) => i.decode())]))
  // Проверка вёрстки: всё внутри кадра с полем 40 px, текст не обрезан, текстовые блоки
  // не пересекаются друг с другом и с карточками интерфейса.
  const issues = await page.evaluate(() => {
    const out = []
    const name = (e) => (e.textContent.trim().slice(0, 24) || e.className.toString().slice(0, 24))
    const boxes = [...document.querySelectorAll('.txt, .surface')]
    for (const e of boxes) {
      const r = e.getBoundingClientRect()
      if (r.left < 40 || r.top < 40 || r.right > 1880 || r.bottom > 1040) out.push(`за полем: ${name(e)}`)
      if (e.scrollWidth > e.clientWidth + 1) out.push(`обрезан: ${name(e)}`)
    }
    const hit = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
    // У текста сравниваются строки (а не рамка блока), у карточек — их прямоугольник.
    const rects = (e) => {
      if (!e.classList.contains('txt') || e.querySelector('svg')) return [e.getBoundingClientRect()]
      const range = document.createRange()
      range.selectNodeContents(e)
      return [...range.getClientRects()].filter((r) => r.width > 1)
    }
    const texts = [...document.querySelectorAll('.txt')]
    for (const a of texts)
      for (const b of boxes) {
        if (a === b || (b.classList.contains('txt') && boxes.indexOf(b) <= boxes.indexOf(a))) continue
        if (rects(a).some((ra) => rects(b).some((rb) => hit(ra, rb)))) out.push(`пересекаются: ${name(a)} × ${name(b)}`)
      }
    return out
  })
  if (issues.length) console.warn(`вариант ${n}:`, issues)
  else console.log(`вариант ${n}: вёрстка в порядке`)
  await page.screenshot({ path: resolve(WORK, `variant-${n}.png`) })
  console.log('вариант', n, '→', resolve(WORK, `variant-${n}.png`))
}
await browser.close()

if (!only || only === String(CHOSEN)) {
  const poster = resolve(ROOT, 'trailer-poster.png')
  copyFileSync(resolve(WORK, `variant-${CHOSEN}.png`), poster)
  const webp = spawnSync('magick', [poster, '-resize', '1280x', '-quality', '86', resolve(REPO, 'media/readme/trailer-poster.webp')])
  if (webp.status !== 0) console.warn('WebP для README не создан: нужен ImageMagick (magick)')
  console.log('обложка: вариант', CHOSEN, '→', poster)
}
