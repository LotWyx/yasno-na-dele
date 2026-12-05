/**
 * Обложка трейлера для README и сайта: media/trailer/trailer-poster.png (1920×1080).
 *
 * Слева — знак, название, о чём ролик и кнопка «Смотреть трейлер»; справа — настоящие экраны
 * опубликованного приложения: сравнение версий (было → стало, с изображением) в окне браузера
 * и испытание на телефоне (отмечено «С подсказкой»). Скриншоты снимаются заново в чистых профилях
 * на вымышленном демонстрационном примере — без указателя и уведомлений.
 *
 * Запуск из корня репозитория: node media/trailer/src/poster.mjs
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from 'playwright'
import { SITE_LABEL } from './layout.mjs'
import { C, FONTS, REPO } from './style.mjs'

const BASE = process.env.BASE_URL ?? 'https://lotwyx.github.io/yasno-na-dele/'
const OUT = resolve(import.meta.dirname, '../trailer-poster.png')
const DURATION = process.env.TRAILER_DURATION ?? '1:26'

const LOGO = readFileSync(resolve(REPO, 'public/brand/logo-horizontal.svg'), 'utf8').replace(/<title>.*?<\/title>/, '')
const png = (buf) => `data:image/png;base64,${buf.toString('base64')}`

async function loadDemo(page) {
  await page.goto(BASE)
  await page.getByRole('button', { name: 'Посмотреть пример' }).click()
  await page.getByRole('heading', { level: 1, name: 'Фруктовый десерт' }).waitFor()
  return /#\/instructions\/([0-9a-f-]+)/.exec(page.url())[1]
}

/** Убирает всплывающие уведомления, чтобы они не попали в кадр. */
const hideToasts = (page) =>
  page.addStyleTag({ content: '[role="status"],[role="alert"],[data-toast],.toast{visibility:hidden!important}' })

const browser = await chromium.launch()

/* ───── Сравнение версий: блок действия 3 ───── */
const desktop = await (await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2, locale: 'ru-RU' })).newPage()
const id = await loadDemo(desktop)
await desktop.goto(`${BASE}#/instructions/${id}/compare/1/2`)
await desktop.getByRole('heading', { level: 1 }).waitFor()
await hideToasts(desktop)
const changed = desktop.getByText('Нарежьте банан кружочками толщиной примерно 1 сантиметр.').first()
await changed.scrollIntoViewIfNeeded()
await desktop.getByRole('img', { name: /кружочки банана/i }).first().waitFor()
await desktop.waitForTimeout(600)
// Блок действия целиком: поднимаемся от текста до контейнера высотой не меньше 380 CSS px.
const box = await changed.evaluate((el) => {
  let node = el
  while (node.parentElement && node.getBoundingClientRect().height < 380) node = node.parentElement
  const r = node.getBoundingClientRect()
  return { x: r.x + scrollX, y: r.y + scrollY, width: r.width, height: r.height }
})
const pad = 20
const compareShot = await desktop.screenshot({
  fullPage: true,
  clip: { x: box.x - pad, y: box.y - pad, width: box.width + 2 * pad, height: box.height + 2 * pad },
})

/* ───── Испытание на телефоне: действие 3, отмечено «С подсказкой» ───── */
const phone = await (
  await browser.newContext({ viewport: { width: 390, height: 760 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, locale: 'ru-RU' })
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
await hideToasts(phone)
await phone.evaluate(() => scrollTo(0, 0))
await phone.waitForTimeout(500)
const trialShot = await phone.screenshot()

/* ───── Композиция ───── */
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } })
await page.setContent(`<!doctype html><html lang="ru"><head><style>${FONTS}
*{box-sizing:border-box;margin:0}
html,body{width:1920px;height:1080px;overflow:hidden}
body{font-family:Golos,sans-serif;color:${C.ink};-webkit-font-smoothing:antialiased;position:relative;
  background:radial-gradient(1200px 760px at 86% -10%,${C.tint} 0,rgba(233,248,223,0) 70%),
  radial-gradient(900px 640px at -8% 110%,#e6efe8 0,rgba(230,239,232,0) 70%),${C.canvas}}
.abs{position:absolute}
.logo svg{display:block;width:100%;height:auto}
</style></head><body>
  <div class="abs logo" style="left:110px;top:104px;width:430px">${LOGO}</div>

  <div class="abs" style="left:110px;top:300px;width:720px">
    <div style="display:inline-flex;align-items:center;gap:14px;font-size:30px;font-weight:650;color:${C.brandStrong};
      background:${C.tint};border-radius:999px;padding:10px 26px 10px 20px">
      <svg width="22" height="22" viewBox="0 0 22 22"><circle cx="11" cy="11" r="11" fill="${C.brand}"/><path d="M8.5 6.2 L16 11 L8.5 15.8 Z" fill="#fff"/></svg>
      Трейлер · ${DURATION} · со звуком</div>
    <h1 style="margin-top:34px;font-size:84px;font-weight:760;letter-spacing:-.03em;line-height:1.02">Понятность<br>проверяется<br>на практике</h1>
    <p style="margin-top:30px;font-size:29px;line-height:1.35;color:${C.inkSoft};white-space:nowrap">Создать → испытать → исправить → сравнить</p>
  </div>

  <div class="abs" style="left:110px;top:880px;display:inline-flex;align-items:center;gap:22px;background:${C.brand};color:#fff;
    border-radius:999px;padding:18px 44px 18px 20px;box-shadow:0 26px 50px -22px rgb(37 133 0/.75)">
    <span style="width:68px;height:68px;border-radius:50%;background:#fff;display:grid;place-items:center">
      <svg width="28" height="32" viewBox="0 0 26 30"><path d="M4 2 L24 15 L4 28 Z" fill="${C.brand}"/></svg></span>
    <span style="font-size:40px;font-weight:700">Смотреть трейлер</span></div>

  <!-- окно браузера со сравнением версий -->
  <div class="abs" style="left:850px;top:120px;width:960px;height:660px;border-radius:24px;background:#fff;overflow:hidden;
    box-shadow:0 2px 4px rgb(25 39 45/.06),0 40px 90px -34px rgb(25 39 45/.42)">
    <div style="height:46px;display:flex;align-items:center;gap:10px;padding:0 22px;border-bottom:1px solid ${C.line}">
      <i style="width:13px;height:13px;border-radius:50%;background:${C.line}"></i><i style="width:13px;height:13px;border-radius:50%;background:${C.line}"></i><i style="width:13px;height:13px;border-radius:50%;background:${C.line}"></i>
      <span style="margin-left:16px;font-size:19px;color:${C.muted};background:${C.sunken};border-radius:999px;padding:5px 18px">${SITE_LABEL}</span>
    </div>
    <div style="height:614px;display:grid;place-items:center;background:${C.canvas}">
      <img src="${png(compareShot)}" style="max-width:920px;max-height:590px;display:block;border-radius:14px">
    </div>
  </div>

  <!-- телефон с испытанием -->
  <div class="abs" style="left:1588px;top:470px;width:300px;height:560px;border-radius:50px;background:${C.ink};padding:13px;
    box-shadow:0 44px 90px -30px rgb(25 39 45/.6)">
    <div style="width:100%;height:100%;border-radius:40px;overflow:hidden;background:#fff">
      <img src="${png(trialShot)}" style="width:100%;display:block">
    </div>
  </div>

  <!-- кнопка воспроизведения поверх кадра -->
  <!-- на пустом поле «Без изображения» версии 1, чтобы не закрывать текст -->
  <div class="abs" style="left:1050px;top:510px;width:176px;height:176px;border-radius:50%;
    background:rgb(37 133 0/.94);display:grid;place-items:center;box-shadow:0 0 0 14px rgb(255 255 255/.55),0 30px 60px -18px rgb(25 39 45/.55)">
    <svg width="68" height="78" viewBox="0 0 26 30" style="margin-left:12px"><path d="M3 1.5 L25 15 L3 28.5 Z" fill="#fff" stroke="#fff" stroke-width="2" stroke-linejoin="round"/></svg>
  </div>
</body></html>`)
await page.evaluate(() => document.fonts.ready)
await page.waitForTimeout(300)
await page.screenshot({ path: OUT })
await browser.close()
console.log('обложка:', OUT)
