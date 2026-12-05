/**
 * Запись реального интерфейса «Ясно на деле» для трейлера.
 *
 * Открывает опубликованный сайт (или BASE_URL) в чистых непостоянных профилях Playwright, проходит
 * сценарии на вымышленном демонстрационном примере и пишет кадры через CDP-screencast
 * (JPEG + время кадра) в media/trailer/.work/clips/<клип>/. Пользовательские данные не используются.
 *
 * Поверх страницы добавляется только указатель мыши/касания — чтобы было видно, куда нажимают.
 * Нажатия, касания, набор текста и ключевые моменты записываются в frames.json (events) с тем же
 * временем, что и кадры, — по ним build.mjs и audio.mjs расставляют звуки.
 *
 * Запуск из корня репозитория: node media/trailer/src/capture.mjs [клип ...]
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from 'playwright'

const BASE = process.env.BASE_URL ?? 'https://lotwyx.github.io/yasno-na-dele/'
const ROOT = resolve(import.meta.dirname, '..')
const WORK = resolve(ROOT, '.work/clips')
const BANANA = resolve(ROOT, '../../scripts/demo/banana-slices.jpg')

/** Рабочий стол: 1440×810 CSS px при DPR 4/3 = кадры 1920×1080. Телефон: 390×844 при DPR 2. */
const DESKTOP = { viewport: { width: 1440, height: 810 }, deviceScaleFactor: 4 / 3 }
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }

/** Указатель: стрелка для мыши, круг для касаний. Только визуальный слой, нажатия не перехватывает. */
const POINTER = () => {
  const install = () => {
    if (document.getElementById('trailer-pointer')) return
    const style = document.createElement('style')
    style.textContent = `
      #trailer-pointer{position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;transform:translate(-100px,-100px);transition:opacity .2s}
      #trailer-pointer svg{display:block;filter:drop-shadow(0 2px 3px rgb(25 39 45/.35))}
      .trailer-ripple{position:fixed;z-index:2147483646;pointer-events:none;width:44px;height:44px;margin:-22px 0 0 -22px;border-radius:50%;
        background:rgb(37 133 0/.28);border:2px solid rgb(37 133 0/.7);animation:trailer-ripple .55s ease-out forwards}
      @keyframes trailer-ripple{from{transform:scale(.4);opacity:1}to{transform:scale(1.5);opacity:0}}`
    document.head.append(style)
    const el = document.createElement('div')
    el.id = 'trailer-pointer'
    el.innerHTML = matchMedia('(pointer:coarse)').matches
      ? ''
      : '<svg width="26" height="30" viewBox="0 0 26 30"><path d="M2 2 L2 24 L8 18.5 L12.5 28 L16.5 26.2 L12.2 17 L20 17 Z" fill="#19272d" stroke="#fff" stroke-width="2" stroke-linejoin="round"/></svg>'
    document.body.append(el)
    addEventListener('pointermove', (e) => (el.style.transform = `translate(${e.clientX - 2}px,${e.clientY - 2}px)`), true)
    addEventListener(
      'pointerdown',
      (e) => {
        const r = document.createElement('div')
        r.className = 'trailer-ripple'
        r.style.left = `${e.clientX}px`
        r.style.top = `${e.clientY}px`
        document.body.append(r)
        setTimeout(() => r.remove(), 700)
      },
      true,
    )
  }
  if (document.body) install()
  else addEventListener('DOMContentLoaded', install)
}

async function newPage(browser, device) {
  const context = await browser.newContext({ ...device, locale: 'ru-RU', colorScheme: 'light' })
  await context.addInitScript(POINTER)
  // Вводные подсказки уже прочитаны — чтобы кадр не загромождался (это настройка интерфейса, не данные).
  await context.addInitScript(() => {
    try {
      localStorage.setItem('yasno-na-dele:hints', JSON.stringify(['first-trial']))
    } catch {}
  })
  const page = await context.newPage()
  return { context, page }
}

/** Запись кадров страницы, пока выполняется сценарий. */
async function record(page, name, size, scenario) {
  const dir = resolve(WORK, name)
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  const cdp = await page.context().newCDPSession(page)
  const frames = []
  const pending = []
  cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
    const file = `${String(frames.length).padStart(5, '0')}.jpg`
    frames.push({ file, t: metadata.timestamp })
    writeFileSync(resolve(dir, file), Buffer.from(data, 'base64'))
    pending.push(cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {}))
  })
  events = []
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 93, maxWidth: size.width, maxHeight: size.height, everyNthFrame: 1 })
  await page.waitForTimeout(400)
  await scenario()
  await page.waitForTimeout(500)
  const end = Date.now() / 1000
  await cdp.send('Page.stopScreencast')
  await Promise.all(pending)
  writeFileSync(resolve(dir, 'frames.json'), JSON.stringify({ size, end, frames, events }, null, 1))
  console.log(`${name}: ${frames.length} кадров, ${events.length} событий, ${(end - frames[0].t).toFixed(1)} с`)
  events = null
}

/** События текущей записи: { type, t } — t в секундах того же отсчёта, что и время кадров. */
let events = null
const mark = (type) => events?.push({ type, t: Date.now() / 1000 })

/* ───── Помощники «как человек»: плавное движение указателя, пауза, нажатие ───── */

const pause = (page, ms) => page.waitForTimeout(ms)

/** `beside` — указать слева от текста, не закрывая его. */
async function pointTo(page, locator, steps = 24, { beside = false } = {}) {
  await locator.scrollIntoViewIfNeeded()
  const box = await locator.boundingBox()
  const x = beside ? box.x - 34 : box.x + Math.min(box.width / 2, 120)
  const y = beside ? box.y + box.height + 6 : box.y + box.height / 2
  await page.mouse.move(x, y, { steps })
  return { x, y }
}

async function click(page, locator) {
  await pointTo(page, locator)
  await pause(page, 220)
  mark('click')
  await locator.click()
}

async function tap(page, locator) {
  await locator.scrollIntoViewIfNeeded()
  await pause(page, 250)
  mark('tap')
  await locator.tap()
}

/** Набор текста по одному символу, как pressSequentially, но с отметкой каждого нажатия. */
async function typeText(page, locator, text, delay) {
  await locator.focus()
  for (const ch of text) {
    if (ch !== ' ') mark('key')
    else mark('space')
    await page.keyboard.type(ch)
    await pause(page, delay)
  }
}

/** Плавная прокрутка страницы на dy CSS px за ms миллисекунд. */
async function scrollBy(page, dy, ms = 1400) {
  await page.evaluate(
    ([dy, ms]) =>
      new Promise((done) => {
        const from = scrollY
        const start = performance.now()
        const step = (now) => {
          const k = Math.min(1, (now - start) / ms)
          const ease = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2
          scrollTo(0, from + dy * ease)
          if (k < 1) requestAnimationFrame(step)
          else done()
        }
        requestAnimationFrame(step)
      }),
    [dy, ms],
  )
}

async function scrollToText(page, locator, offset, ms) {
  const top = await locator.evaluate((el) => el.getBoundingClientRect().top)
  await scrollBy(page, top - offset, ms)
}

async function loadDemo(page) {
  await page.goto(BASE)
  await page.getByRole('button', { name: 'Посмотреть пример' }).click()
  await page.getByRole('heading', { level: 1, name: 'Фруктовый десерт' }).waitFor()
  // Уведомление о загрузке примера закрывается, чтобы не перекрывать кадр.
  const close = page.getByRole('button', { name: /Закрыть|Скрыть/ }).filter({ visible: true })
  if (await close.count()) await close.first().click().catch(() => {})
  return /#\/instructions\/([0-9a-f-]+)/.exec(page.url())[1]
}

/* ───── Клипы ───── */

const CLIPS = {
  /** Главный экран: первое знакомство с продуктом. */
  async home(browser) {
    const { context, page } = await newPage(browser, DESKTOP)
    await page.goto(BASE)
    await page.getByRole('heading', { level: 1 }).waitFor()
    await page.mouse.move(1300, 700)
    await pause(page, 800)
    await record(page, 'home', { width: 1920, height: 1080 }, async () => {
      await pause(page, 1500)
      await pointTo(page, page.getByRole('button', { name: 'Создать инструкцию' }), 40)
      await pause(page, 1200)
      await scrollBy(page, 260, 1800)
      await pause(page, 1600)
    })
    await context.close()
  },

  /** Редактор: название, действия списком, изображение с описанием, публикация версии. */
  async editor(browser) {
    const { context, page } = await newPage(browser, DESKTOP)
    await page.goto(BASE)
    await page.getByRole('heading', { level: 1 }).waitFor()
    await page.mouse.move(900, 600)
    await record(page, 'editor', { width: 1920, height: 1080 }, async () => {
      await pause(page, 500)
      await click(page, page.getByRole('button', { name: 'Создать инструкцию' }))
      const title = page.getByLabel('Название')
      await title.waitFor()
      await pause(page, 500)
      await typeText(page, title, 'Банановый смузи', 60)
      await pause(page, 300)
      await click(page, page.getByRole('button', { name: 'Вставить списком' }))
      const list = page.getByLabel('Вставьте список действий')
      mark('paste')
      await list.fill(
        [
          'Очистите банан от кожуры.',
          'Нарежьте банан кружочками толщиной примерно 1 сантиметр.',
          'Положите кружочки банана в блендер.',
          'Налейте 200 мл молока.',
          'Взбивайте 30 секунд.',
        ].join('\n'),
      )
      await pause(page, 900)
      await click(page, page.getByRole('button', { name: /^Добавить \d+ действи/ }))
      mark('steps')
      await pause(page, 700)
      const add = page.getByRole('button', { name: 'Добавить изображение к действию 2' })
      await scrollToText(page, add, 300, 1100)
      await pause(page, 300)
      await pointTo(page, add)
      await pause(page, 250)
      const chooser = page.waitForEvent('filechooser')
      mark('click')
      await add.click()
      await (await chooser).setFiles(BANANA)
      const alt = page.getByRole('textbox', { name: /Описание изображения/ })
      await alt.waitFor()
      mark('image')
      await pause(page, 700)
      await typeText(page, alt, 'Кружочки банана на доске; рядом показана толщина — около 1 см.', 28)
      await pause(page, 900)
      const publish = page.getByRole('button', { name: 'Опубликовать версию 1' }).filter({ visible: true }).first()
      await click(page, publish)
      const dialog = page.getByRole('dialog', { name: 'Опубликовать версию 1?' })
      await dialog.waitFor()
      await pause(page, 1500)
      await click(page, dialog.getByRole('button', { name: 'Опубликовать версию 1' }))
      await page.getByRole('heading', { level: 1, name: 'Банановый смузи' }).waitFor()
      mark('success')
      await pause(page, 1600)
    })
    await context.close()
  },

  /** Испытание на телефоне: наставник отмечает, как прошло каждое действие версии 1. */
  async trial(browser) {
    const { context, page } = await newPage(browser, PHONE)
    const id = await loadDemo(page)
    await page.goto(`${BASE}#/instructions/${id}/v/1`)
    await page.getByRole('button', { name: 'Начать испытание версии 1' }).waitFor()
    await pause(page, 500)
    const outcome = (name) => page.locator('label', { has: page.getByRole('radio', { name, exact: true }) })
    await record(page, 'trial', { width: 780, height: 1688 }, async () => {
      await pause(page, 900)
      await tap(page, page.getByRole('button', { name: 'Начать испытание версии 1' }))
      for (const n of [1, 2]) {
        await page.getByRole('heading', { level: 1, name: `Действие ${n} из 5` }).waitFor()
        await pause(page, 900)
        await tap(page, outcome('Самостоятельно'))
        await pause(page, 500)
        await tap(page, page.getByRole('button', { name: 'Дальше' }))
      }
      await page.getByRole('heading', { level: 1, name: 'Действие 3 из 5' }).waitFor()
      await pause(page, 1800)
      mark('hint')
      await tap(page, outcome('С подсказкой'))
      await pause(page, 900)
      await tap(page, page.locator('label', { has: page.getByRole('checkbox', { name: 'Неясное количество' }) }))
      await pause(page, 600)
      await tap(page, page.getByRole('button', { name: 'Добавить заметку' }))
      const note = page.getByRole('textbox', { name: /Заметка/ })
      await note.waitFor()
      await typeText(page, note, 'Спросил, какого размера кусочки', 45)
      await pause(page, 1600)
    })
    await context.close()
  },

  /** Замечания: действие 3 версии 1 вызвало затруднение во всех трёх вымышленных испытаниях. */
  async issues(browser) {
    const { context, page } = await newPage(browser, DESKTOP)
    const id = await loadDemo(page)
    await page.goto(`${BASE}#/instructions/${id}/issues`)
    await page.getByRole('heading', { level: 1, name: 'Замечания по действиям' }).waitFor()
    await page.mouse.move(1200, 500)
    await pause(page, 600)
    await record(page, 'issues', { width: 1920, height: 1080 }, async () => {
      await pause(page, 1300)
      const card = page.getByText('Разделите банан на небольшие кусочки.').first()
      await scrollToText(page, card, 150, 2600)
      await pause(page, 900)
      await pointTo(page, card, 30, { beside: true })
      mark('focus')
      await pause(page, 2600)
    })
    await context.close()
  },

  /** Сравнение версий 1 и 2: изменённое действие и добавленное изображение. */
  async compare(browser) {
    const { context, page } = await newPage(browser, DESKTOP)
    const id = await loadDemo(page)
    await page.goto(`${BASE}#/instructions/${id}/compare/1/2`)
    await page.getByRole('heading', { level: 1 }).waitFor()
    await page.mouse.move(1200, 500)
    await pause(page, 600)
    await record(page, 'compare', { width: 1920, height: 1080 }, async () => {
      await pause(page, 1000)
      const changed = page.getByText('Нарежьте банан кружочками толщиной примерно 1 сантиметр.').first()
      await scrollToText(page, changed, 260, 2600)
      await pause(page, 700)
      await pointTo(page, changed, 30, { beside: true })
      mark('focus')
      await pause(page, 2400)
    })
    await context.close()
  },

  /** Перенос и резервные копии: страница «Данные» и сохранение в файл. */
  async data(browser) {
    const { context, page } = await newPage(browser, DESKTOP)
    const id = await loadDemo(page)
    await page.goto(`${BASE}#/instructions/${id}/export`)
    await page.getByRole('heading', { level: 1 }).waitFor()
    await page.mouse.move(1100, 500)
    await pause(page, 600)
    await record(page, 'data', { width: 1920, height: 1080 }, async () => {
      await pause(page, 2200)
      mark('nav')
      await page.goto(`${BASE}#/data`)
      await page.getByRole('heading', { level: 1, name: 'Данные и резервные копии' }).waitFor()
      await pause(page, 1200)
      await scrollBy(page, 220, 1500)
      await pause(page, 1800)
    })
    await context.close()
  },
}

const only = process.argv.slice(2)
const browser = await chromium.launch()
try {
  for (const [name, run] of Object.entries(CLIPS)) {
    if (only.length && !only.includes(name)) continue
    await run(browser)
  }
} finally {
  await browser.close()
}
