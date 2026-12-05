/** Общий стиль трейлера и обложки: шрифт Golos Text (из node_modules, встраивается в HTML) и цвета V5. */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

export const REPO = resolve(import.meta.dirname, '../../..')

const font = (file) =>
  readFileSync(resolve(REPO, 'node_modules/@fontsource-variable/golos-text/files', file)).toString('base64')
export const FONTS = `
@font-face{font-family:Golos;font-weight:400 900;src:url(data:font/woff2;base64,${font('golos-text-cyrillic-wght-normal.woff2')}) format('woff2');unicode-range:U+0301,U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116}
@font-face{font-family:Golos;font-weight:400 900;src:url(data:font/woff2;base64,${font('golos-text-latin-wght-normal.woff2')}) format('woff2');unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD}`

export const C = {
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
