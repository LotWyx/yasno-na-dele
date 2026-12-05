/**
 * Монтаж трейлера из записей реального интерфейса (capture.mjs) и титров (titles.mjs).
 *
 * Каждая сцена собирается FFmpeg в промежуточный файл 1920×1080, 30 к/с; затем сцены склеиваются
 * переходами xfade в .work/video.mp4. По времени сцен, появлению титров и событиям записи (нажатия,
 * набор текста, публикация) собирается .work/timeline.json; audio.mjs синтезирует по нему музыку и звуки
 * и сводит их с видео. Результат: media/trailer/yasno-na-dele-trailer.mp4 (H.264 + AAC).
 * Обложку рисует poster.mjs.
 *
 * Запуск из корня репозитория: node media/trailer/src/build.mjs
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { muxAudio, renderAudio } from './audio.mjs'
import { LAYOUT } from './layout.mjs'

const ROOT = resolve(import.meta.dirname, '..')
const WORK = resolve(ROOT, '.work')
const T = (name) => resolve(WORK, 'titles', `${name}.png`)
const SCENES = resolve(WORK, 'scenes')
mkdirSync(SCENES, { recursive: true })

const FPS = 30
const XFADE = 0.6

function ffmpeg(args) {
  const run = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: 'inherit' })
  if (run.status !== 0) throw new Error(`ffmpeg завершился с кодом ${run.status}`)
}

const still = (file, duration) => ['-loop', '1', '-framerate', String(FPS), '-t', String(duration), '-i', file]
const INTERMEDIATE = ['-c:v', 'libx264', '-preset', 'fast', '-crf', '12', '-pix_fmt', 'yuv420p', '-r', String(FPS)]

/** Кадры записи → список concat с длительностью каждого кадра (запись идёт с переменной частотой). */
function clipList(name) {
  const dir = resolve(WORK, 'clips', name)
  const { end, frames } = JSON.parse(readFileSync(resolve(dir, 'frames.json'), 'utf8'))
  const lines = frames.flatMap((frame, i) => {
    const next = frames[i + 1]?.t ?? end
    return [`file '${resolve(dir, frame.file)}'`, `duration ${Math.max(0.001, next - frame.t).toFixed(4)}`]
  })
  lines.push(`file '${resolve(dir, frames.at(-1).file)}'`)
  const list = resolve(dir, 'list.txt')
  writeFileSync(list, lines.join('\n'))
  return { list, length: end - frames[0].t }
}

/**
 * События записи → секунды ролика: та же арифметика, что в clipScene (trim from, затем ускорение speed).
 * «hint» (выбор «С подсказкой») переносится на ближайшее следующее касание; слишком частые нажатия клавиш
 * прореживаются, чтобы быстрый набор не превращался в треск.
 */
function clipCues({ clip, from, speed }, sceneStart, duration) {
  const { frames, events = [] } = JSON.parse(readFileSync(resolve(WORK, 'clips', clip, 'frames.json'), 'utf8'))
  const t0 = frames[0].t
  const out = []
  let hint = false
  let lastKey = -1
  for (const e of events) {
    if (e.type === 'hint') {
      hint = true
      continue
    }
    const local = (e.t - t0 - from) / speed
    if (local < 0 || local > duration) continue
    let type = e.type
    if (type === 'tap' && hint) {
      type = 'hint'
      hint = false
    }
    const t = sceneStart + local
    if (type === 'key' || type === 'space') {
      if (t - lastKey < 0.045) continue
      lastKey = t
    }
    out.push({ type, t: Number(t.toFixed(4)) })
  }
  return out
}

/** Слои-наложения с появлением: [{ file, at }]. Возвращает входы и цепочку фильтров поверх [base]. */
function layered(layers, firstInput, duration) {
  const inputs = []
  const chain = []
  let last = 'base'
  layers.forEach((layer, i) => {
    if (layer.cue) layered.cues?.push(layer)
    inputs.push(...still(layer.file, duration))
    const idx = firstInput + i
    chain.push(`[${idx}:v]format=rgba,fade=t=in:st=${layer.at}:d=${layer.fade ?? 0.7}:alpha=1[l${i}]`)
    chain.push(`[${last}][l${i}]overlay=0:0[o${i}]`)
    last = `o${i}`
  })
  return { inputs, chain, last }
}

/** Сцена из неподвижных слоёв. */
function stillScene(out, duration, base, layers) {
  const { inputs, chain, last } = layered(layers, 1, duration)
  ffmpeg([
    ...still(base, duration),
    ...inputs,
    '-filter_complex',
    [`[0:v]format=rgba[base]`, ...chain, `[${last}]trim=duration=${duration},format=yuv420p[out]`].join(';'),
    '-map',
    '[out]',
    ...INTERMEDIATE,
    out,
  ])
}

/** Сцена с записью интерфейса в окне браузера или в телефоне. */
function clipScene(out, duration, { clip, kind, from = 0, speed = 1, layers }) {
  clipScene.last = { clip, from, speed }
  const { list } = clipList(clip)
  const box =
    kind === 'phone'
      ? { x: LAYOUT.phone.x, y: LAYOUT.phone.y, w: LAYOUT.phone.width, h: LAYOUT.phone.height, frame: T('frame-phone'), mask: T('mask-phone') }
      : { x: LAYOUT.window.x, y: LAYOUT.window.clipY, w: LAYOUT.window.width, h: LAYOUT.window.height, frame: T('frame-desktop'), mask: T('mask-desktop') }
  const { inputs, chain, last } = layered(layers, 3, duration)
  ffmpeg([
    ...still(box.frame, duration),
    '-f',
    'concat',
    '-safe',
    '0',
    '-i',
    list,
    ...still(box.mask, duration),
    ...inputs,
    '-filter_complex',
    [
      `[1:v]fps=${FPS},trim=start=${from},setpts=(PTS-STARTPTS)/${speed},scale=${box.w}:${box.h}:flags=lanczos,` +
        `tpad=stop_mode=clone:stop_duration=${duration},trim=duration=${duration},setpts=PTS-STARTPTS,format=rgba[c]`,
      `[2:v]crop=${box.w}:${box.h}:0:0,format=gray[m]`,
      `[c][m]alphamerge[cm]`,
      `[0:v][cm]overlay=${box.x}:${box.y}:eof_action=repeat[base]`,
      ...chain,
      `[${last}]trim=duration=${duration},format=yuv420p[out]`,
    ].join(';'),
    '-map',
    '[out]',
    ...INTERMEDIATE,
    out,
  ])
}

/* ───── Сценарий (см. storyboard.md) ───── */

const scenes = [
  {
    name: '01-problem',
    duration: 8,
    build: (out, d) =>
      stillScene(out, d, T('canvas'), [
        { file: T('s1-title'), at: 0.3, cue: 'title' },
        { file: T('s1-sentence'), at: 2.4, cue: 'card' },
        { file: T('s1-highlight'), at: 4.6, fade: 0.5, cue: 'marker' },
      ]),
  },
  {
    name: '02-brand',
    duration: 4.6,
    build: (out, d) =>
      stillScene(out, d, T('canvas'), [
        { file: T('s2-logo'), at: 0.4, cue: 'logo' },
        { file: T('s2-slogan'), at: 1.5, cue: 'soft' },
      ]),
  },
  {
    name: '03-home',
    duration: 5.6,
    build: (out, d) => clipScene(out, d, { clip: 'home', from: 0.6, speed: 1.25, layers: [{ file: T('cap-home'), at: 0.3 }] }),
  },
  {
    name: '04-editor',
    duration: 13.5,
    build: (out, d) => clipScene(out, d, { clip: 'editor', from: 0.4, speed: 1.3, layers: [{ file: T('cap-editor'), at: 0.3 }] }),
  },
  {
    name: '05-trial',
    duration: 14,
    build: (out, d) =>
      clipScene(out, d, { clip: 'trial', kind: 'phone', from: 0.5, speed: 1, layers: [{ file: T('cap-trial'), at: 0.3 }] }),
  },
  {
    name: '06-issues',
    duration: 9.5,
    build: (out, d) => clipScene(out, d, { clip: 'issues', from: 0.4, speed: 1, layers: [{ file: T('cap-issues'), at: 0.3 }] }),
  },
  {
    name: '07-compare',
    duration: 8,
    build: (out, d) => clipScene(out, d, { clip: 'compare', from: 0.4, speed: 1.05, layers: [{ file: T('cap-compare'), at: 0.3 }] }),
  },
  {
    name: '08-before-after',
    duration: 10,
    build: (out, d) =>
      stillScene(out, d, T('canvas'), [
        { file: T('s6-title'), at: 0.2 },
        { file: T('s6-before'), at: 0.7, cue: 'card' },
        { file: T('s6-after'), at: 2.6, cue: 'after' },
        { file: T('s6-image'), at: 4.4, cue: 'image' },
        { file: T('s6-note'), at: 6.0, cue: 'soft' },
      ]),
  },
  {
    name: '09-data',
    duration: 9,
    build: (out, d) => clipScene(out, d, { clip: 'data', from: 0.4, speed: 1, layers: [{ file: T('cap-data'), at: 0.3 }] }),
  },
  {
    name: '10-final',
    duration: 9,
    build: (out, d) =>
      stillScene(out, d, T('canvas'), [
        { file: T('s8-logo'), at: 0.4, cue: 'final' },
        { file: T('s8-text'), at: 1.4, cue: 'soft' },
      ]),
  },
]

const cues = []
let start = 0
for (const scene of scenes) {
  scene.file = resolve(SCENES, `${scene.name}.mp4`)
  scene.start = start
  layered.cues = []
  clipScene.last = null
  scene.build(scene.file, scene.duration)
  if (start > 0) cues.push({ type: 'transition', t: start })
  for (const c of layered.cues) cues.push({ type: c.cue, t: start + c.at })
  if (clipScene.last) cues.push(...clipCues(clipScene.last, start, scene.duration))
  console.log('сцена', scene.name, scene.duration, 'с')
  start += scene.duration - XFADE
}

/* ───── Склейка переходами ───── */

const inputs = scenes.flatMap((s) => ['-i', s.file])
const chain = []
let acc = scenes[0].duration
let last = '0:v'
for (let i = 1; i < scenes.length; i++) {
  const offset = (acc - XFADE).toFixed(3)
  const label = `x${i}`
  chain.push(`[${last}][${i}:v]xfade=transition=fade:duration=${XFADE}:offset=${offset}[${label}]`)
  acc = acc - XFADE + scenes[i].duration
  last = label
}
chain.push(`[${last}]fade=t=in:st=0:d=0.4,fade=t=out:st=${(acc - 0.6).toFixed(3)}:d=0.6,scale=out_range=tv:out_color_matrix=bt709,format=yuv420p[out]`)

const timeline = { duration: Number(acc.toFixed(3)), xfade: XFADE, scenes: scenes.map(({ name, start, duration }) => ({ name, start: Number(start.toFixed(3)), duration })), cues }
writeFileSync(resolve(WORK, 'timeline.json'), JSON.stringify(timeline, null, 1))

const video = resolve(WORK, 'video.mp4')
ffmpeg([
  ...inputs,
  '-filter_complex',
  chain.join(';'),
  '-map',
  '[out]',
  '-c:v',
  'libx264',
  '-preset',
  'slow',
  '-crf',
  '21',
  '-profile:v',
  'high',
  '-level',
  '4.1',
  '-pix_fmt',
  'yuv420p',
  '-r',
  String(FPS),
  '-color_range',
  'tv',
  '-colorspace',
  'bt709',
  '-color_primaries',
  'bt709',
  '-color_trc',
  'bt709',
  '-movflags',
  '+faststart',
  '-metadata',
  'title=Ясно на деле — трейлер',
  video,
])

const output = resolve(ROOT, 'yasno-na-dele-trailer.mp4')
muxAudio(video, renderAudio(timeline), output)
console.log('трейлер:', output, `${acc.toFixed(1)} с`, `${cues.length} звуковых событий`)
