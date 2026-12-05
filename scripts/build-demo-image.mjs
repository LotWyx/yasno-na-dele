/**
 * Изображение для демонстрационного примера: шаг 3 версии 2 «Фруктового десерта».
 * Рисунок нарисован для проекта (scripts/demo/banana-slices.svg) — не фото и не чужой материал.
 * Запуск: node scripts/build-demo-image.mjs → src/features/demo/bananaImage.ts (JPEG в base64).
 * Изображение встроено в сборку: пример работает без сети и без отдельной загрузки файла.
 */
import { readFile, writeFile } from 'node:fs/promises'
import { chromium } from '@playwright/test'

const svg = await readFile(new URL('./demo/banana-slices.svg', import.meta.url), 'utf8')
const browser = await chromium.launch()
const page = await browser.newPage({ deviceScaleFactor: 1 })
await page.setViewportSize({ width: 1200, height: 900 })
await page.setContent(`<!doctype html><html><body style="margin:0">${svg.replace('<svg ', '<svg width="1200" height="900" ')}</body></html>`)
const jpeg = await page.screenshot({ type: 'jpeg', quality: 82, clip: { x: 0, y: 0, width: 1200, height: 900 } })
await browser.close()

const out = `/* Создано scripts/build-demo-image.mjs из scripts/demo/banana-slices.svg. Не редактировать вручную. */
/** Вымышленная иллюстрация для демонстрационного примера: кружочки банана толщиной около 1 см. JPEG 1200 × 900. */
export const DEMO_BANANA_JPEG_BASE64 =
  '${jpeg.toString('base64')}'
export const DEMO_BANANA_SIZE = { width: 1200, height: 900 } as const
`
await writeFile(new URL('../src/features/demo/bananaImage.ts', import.meta.url), out)
// Предпросмотр рядом с исходником — для проверки глазами; в сборку не входит.
await writeFile(new URL('./demo/banana-slices.jpg', import.meta.url), jpeg)
console.log('JPEG', jpeg.length, 'байт')
