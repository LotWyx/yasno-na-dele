/**
 * Растровые варианты фирменного знака из SVG-мастеров в public/brand.
 * Запуск: node scripts/build-brand.mjs (нужен установленный Chromium для Playwright).
 * Источник — концепция №1 из архива yasno-logo-site-assets.zip, перекрашенная в палитру V5.
 */
import { readFile, writeFile } from 'node:fs/promises'
import { chromium } from '@playwright/test'

const root = new URL('../public/', import.meta.url)
const svg = (name) => readFile(new URL(`brand/${name}`, root), 'utf8')

/** Значок Apple: iOS сам скругляет углы, поэтому фон — на весь квадрат. */
const appleIcon = async () => (await svg('app-icon.svg')).replace(' rx="112"', '')

const jobs = [
  { out: 'brand/favicon-16.png', size: 16, source: () => svg('favicon.svg') },
  { out: 'brand/favicon-32.png', size: 32, source: () => svg('favicon.svg') },
  { out: 'brand/apple-touch-icon.png', size: 180, source: appleIcon, opaque: true },
  { out: 'brand/logo-mark-512.png', size: 512, source: () => svg('logo-mark.svg') },
  { out: 'icons/icon-192.png', size: 192, source: () => svg('app-icon.svg') },
  { out: 'icons/icon-512.png', size: 512, source: () => svg('app-icon.svg') },
  { out: 'icons/maskable-512.png', size: 512, source: () => svg('app-icon-maskable.svg'), opaque: true },
]

const browser = await chromium.launch()
const page = await browser.newPage({ deviceScaleFactor: 1 })
// Растровые файлы — светлая схема: тёмная тема favicon.svg задаётся только в самом SVG.
await page.emulateMedia({ colorScheme: 'light' })
for (const job of jobs) {
  const markup = await job.source()
  await page.setViewportSize({ width: job.size, height: job.size })
  await page.setContent(
    `<!doctype html><html><body style="margin:0;background:transparent">` +
      `<div style="width:${job.size}px;height:${job.size}px">${markup.replace('<svg ', `<svg width="${job.size}" height="${job.size}" `)}</div></body></html>`,
  )
  const png = await page.screenshot({ omitBackground: !job.opaque, clip: { x: 0, y: 0, width: job.size, height: job.size } })
  await writeFile(new URL(job.out, root), png)
  console.log(job.out, png.length, 'байт')
}
await browser.close()
