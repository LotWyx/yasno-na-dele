/**
 * Звук трейлера: музыка и звуки интерфейса, синтезированные этим скриптом.
 *
 * Чужих треков, сэмплов и библиотек звуков нет: каждый звук — формула (синусоиды, шум, щипковая струна
 * Карплуса — Стронга, фильтры, ревербератор Freeverb). Поэтому музыка — оригинальная и принадлежит проекту.
 *
 * Музыка: ре мажор, 120 ударов в минуту; сетка тактов привязана к монтажу (вступление на сцене-вопросе,
 * ритм — с появлением логотипа, подъём — на сцене «было → стало», финальный аккорд — на последней сцене).
 * Звуки: щелчки мыши, касания, набор текста, вставка списка, появление действий и изображения, публикация,
 * выбор «С подсказкой», переходы между сценами, маркер на слове «небольшие», логотип.
 *
 * Вход: media/trailer/.work/timeline.json (пишет build.mjs: сцены и события в секундах ролика).
 * Выход: .work/audio.wav; при запуске отдельно — ещё и сведение с .work/video.mp4 в итоговый MP4.
 *
 * Запуск из корня репозитория: node media/trailer/src/audio.mjs
 */
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const ROOT = resolve(import.meta.dirname, '..')
const WORK = resolve(ROOT, '.work')
export const SR = 48000

/* ───── Основа: детерминированный шум, фильтры, панорама ───── */

function rng(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const rand = rng(20261205)
const noise = () => rand() * 2 - 1
const mtof = (m) => 440 * 2 ** ((m - 69) / 12)
const TAU = Math.PI * 2

/** Биквадратный фильтр (RBJ). Частоту можно менять на лету. */
class Biquad {
  constructor(type, freq, q = 0.707) {
    this.type = type
    this.q = q
    this.x1 = this.x2 = this.y1 = this.y2 = 0
    this.set(freq)
  }
  set(freq, q = this.q) {
    const w = (TAU * Math.min(freq, SR * 0.45)) / SR
    const alpha = Math.sin(w) / (2 * q)
    const cos = Math.cos(w)
    let b0, b1, b2
    if (this.type === 'lp') [b0, b1, b2] = [(1 - cos) / 2, 1 - cos, (1 - cos) / 2]
    else if (this.type === 'hp') [b0, b1, b2] = [(1 + cos) / 2, -(1 + cos), (1 + cos) / 2]
    else [b0, b1, b2] = [alpha, 0, -alpha] // bp, пик 0 дБ
    const a0 = 1 + alpha
    this.b0 = b0 / a0
    this.b1 = b1 / a0
    this.b2 = b2 / a0
    this.a1 = (-2 * cos) / a0
    this.a2 = (1 - alpha) / a0
  }
  run(x) {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2
    this.x2 = this.x1
    this.x1 = x
    this.y2 = this.y1
    this.y1 = y
    return y
  }
}

const panGains = (pan) => [Math.cos(((pan + 1) * Math.PI) / 4), Math.sin(((pan + 1) * Math.PI) / 4)]

class Bus {
  constructor(n) {
    this.L = new Float32Array(n)
    this.R = new Float32Array(n)
  }
}

/** Микшер: шины музыки (с приглушением от бочки), ударных, эффектов и посыл на реверберацию. offset — время ролика в начале буфера. */
class Mix {
  constructor(seconds, offset = 0) {
    this.offset = offset
    this.n = Math.ceil(seconds * SR)
    this.music = new Bus(this.n)
    this.drums = new Bus(this.n)
    this.sfx = new Bus(this.n)
    this.sendMusic = new Bus(this.n)
    this.sendSfx = new Bus(this.n)
    this.duck = new Float32Array(this.n).fill(1)
  }
  /** Добавляет звук: gen(i, t) → отсчёт, i — номер отсчёта от начала звука. */
  add(bus, t0, length, gen, { gain = 1, pan = 0, send = 0 } = {}) {
    const start = Math.round((t0 - this.offset) * SR)
    const count = Math.round(length * SR)
    const [gl, gr] = panGains(pan)
    const target = this[bus]
    const sendBus = bus === 'sfx' ? this.sendSfx : this.sendMusic
    for (let i = 0; i < count; i++) {
      const n = start + i
      if (n < 0) continue
      if (n >= this.n) break
      const v = gen(i, i / SR) * gain
      target.L[n] += v * gl
      target.R[n] += v * gr
      if (send) {
        sendBus.L[n] += v * send * gl
        sendBus.R[n] += v * send * gr
      }
    }
  }
  /** Приглушение музыки после удара бочки (sidechain). */
  duckAt(t0, depth = 0.3, release = 0.16) {
    const start = Math.round((t0 - this.offset) * SR)
    for (let i = 0; i < release * 5 * SR; i++) {
      const n = start + i
      if (n < 0 || n >= this.n) continue
      const k = 1 - depth * Math.exp(-i / SR / release) * Math.min(1, i / (0.004 * SR))
      this.duck[n] = Math.min(this.duck[n], k)
    }
  }
}

/** Стереоревербератор Freeverb (Jezar): 8 гребенчатых и 4 всепропускающих фильтра на канал. */
function freeverb(L, R, { room = 0.82, damp = 0.3, wet = 1 } = {}) {
  const scale = SR / 44100
  const combs = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617]
  const alls = [556, 441, 341, 225]
  const make = (spread) => ({
    combs: combs.map((d) => ({ buf: new Float32Array(Math.round((d + spread) * scale)), i: 0, store: 0 })),
    alls: alls.map((d) => ({ buf: new Float32Array(Math.round((d + spread) * scale)), i: 0 })),
  })
  const channels = [make(0), make(23)]
  const feedback = room * 0.28 + 0.7
  const outL = new Float32Array(L.length)
  const outR = new Float32Array(L.length)
  for (let n = 0; n < L.length; n++) {
    const input = (L[n] + R[n]) * 0.015
    for (let c = 0; c < 2; c++) {
      const ch = channels[c]
      let out = 0
      for (const comb of ch.combs) {
        const y = comb.buf[comb.i]
        comb.store = y * (1 - damp) + comb.store * damp
        comb.buf[comb.i] = input + comb.store * feedback
        if (++comb.i >= comb.buf.length) comb.i = 0
        out += y
      }
      for (const ap of ch.alls) {
        const b = ap.buf[ap.i]
        ap.buf[ap.i] = out + b * 0.5
        if (++ap.i >= ap.buf.length) ap.i = 0
        out = b - out
      }
      ;(c ? outR : outL)[n] = out * wet
    }
  }
  return [outL, outR]
}

/* ───── Инструменты ───── */

const env = (t, attack, length, release) =>
  t < attack ? t / attack : t > length ? Math.max(0, 1 - (t - length) / release) : 1

function polyblep(p, dt) {
  if (p < dt) {
    const x = p / dt
    return x + x - x * x - 1
  }
  if (p > 1 - dt) {
    const x = (p - 1) / dt
    return x * x + x + x + 1
  }
  return 0
}

/** Мягкий пэд: три расстроенные «пилы» без алиасинга через фильтр низких частот. cutoff(t) — в секундах ролика. */
function pad(mix, t0, length, midi, { gain = 0.05, cutoff = () => 1400, spread = 0.6 } = {}) {
  const release = 0.9
  ;[-9, 0, 8].forEach((cents, v) => {
    const f = mtof(midi) * 2 ** (cents / 1200)
    const dt = f / SR
    let p = rand()
    const lp = new Biquad('lp', 1400, 0.6)
    const hp = new Biquad('hp', 170, 0.7) // низы отдаём басу
    mix.add(
      'music',
      t0,
      length + release,
      (i, t) => {
        if (i % 64 === 0) lp.set(cutoff(t0 + t))
        p += dt
        if (p >= 1) p -= 1
        return hp.run(lp.run(2 * p - 1 - polyblep(p, dt))) * env(t, 0.35, length, release)
      },
      { gain, pan: (v - 1) * spread, send: 0.35 },
    )
  })
}

/** Щипковая струна (Карплус — Стронг) с точной подстройкой высоты всепропускающим фильтром. */
function pluck(mix, t0, midi, { gain = 0.25, pan = 0, decay = 0.9965, length = 1.6, bright = 0.55, bus = 'music', send = 0.35 } = {}) {
  const period = SR / mtof(midi)
  let L = Math.floor(period - 0.5 - 1e-6)
  let delta = period - 0.5 - L
  if (delta < 0.1) {
    L -= 1
    delta += 1
  }
  const C = (1 - delta) / (1 + delta)
  const buf = new Float32Array(L)
  let smooth = 0
  for (let i = 0; i < L; i++) buf[i] = smooth += (noise() - smooth) * bright
  let idx = 0
  let prev = 0
  let apIn = 0
  let apOut = 0
  mix.add(
    bus,
    t0,
    length,
    (i, t) => {
      const x = buf[idx]
      const avg = 0.5 * (x + prev)
      prev = x
      const y = C * avg + apIn - C * apOut
      apIn = avg
      apOut = y
      buf[idx] = y * decay
      if (++idx >= L) idx = 0
      return x * Math.min(1, (length - t) / 0.08)
    },
    { gain, pan, send },
  )
}

/** Маримба-подобный молоточковый звук. */
function mallet(mix, t0, midi, { gain = 0.3, pan = 0, length = 1.2, bus = 'music', send = 0.4 } = {}) {
  const f = mtof(midi)
  const tau = midi > 80 ? 0.32 : 0.55
  mix.add(
    bus,
    t0,
    length,
    (i, t) => {
      const a = Math.min(1, t / 0.002)
      return (
        a *
        (Math.sin(TAU * f * t) * Math.exp(-t / tau) +
          0.22 * Math.sin(TAU * 3.99 * f * t) * Math.exp(-t / (tau * 0.12)) +
          0.06 * Math.sin(TAU * 9.9 * f * t) * Math.exp(-t / 0.012))
      )
    },
    { gain, pan, send },
  )
}

/** Колокольчик / глокеншпиль: негармонические обертоны. */
function bell(mix, t0, midi, { gain = 0.2, pan = 0, length = 1.6, bus = 'sfx', send = 0.45 } = {}) {
  const f = mtof(midi)
  const partials = [
    [1, 1, 1.1],
    [2.76, 0.45, 0.45],
    [5.4, 0.22, 0.22],
    [8.93, 0.1, 0.1],
  ]
  mix.add(
    bus,
    t0,
    length,
    (i, t) =>
      Math.min(1, t / 0.0015) *
      partials.reduce((sum, [ratio, amp, tau]) => sum + amp * Math.sin(TAU * f * ratio * t) * Math.exp(-t / tau), 0),
    { gain, pan, send },
  )
}

function bass(mix, t0, midi, length, gain = 0.32) {
  const f = mtof(midi)
  mix.add(
    'music',
    t0,
    length + 0.05,
    (i, t) => {
      const a = Math.min(1, t / 0.006) * (t > length ? Math.max(0, 1 - (t - length) / 0.05) : 1) * (0.75 + 0.25 * Math.exp(-t / 0.12))
      const s = Math.sin(TAU * f * t) + 0.35 * Math.sin(TAU * 2 * f * t) + 0.12 * Math.sin(TAU * 3 * f * t)
      return Math.tanh(1.4 * s * a) * 0.8
    },
    { gain: gain * 0.8 },
  )
}

function kick(mix, t0, gain = 0.75) {
  let phase = 0
  const beater = new Biquad('bp', 3000, 0.8) // щелчок колотушки — слышен и на маленьких динамиках
  mix.add(
    'drums',
    t0,
    0.5,
    (i, t) => {
      phase += (TAU * (58 + 90 * Math.exp(-t / 0.025))) / SR
      const click = t < 0.006 ? beater.run(noise()) * (1 - t / 0.006) * 0.9 : 0
      return Math.tanh(1.2 * Math.sin(phase) * Math.exp(-t / 0.17)) + click
    },
    { gain: gain * 0.6 },
  )
  mix.duckAt(t0)
}

function clap(mix, t0, gain = 0.32, pan = 0) {
  const bp = new Biquad('bp', 1500, 0.9)
  mix.add(
    'drums',
    t0,
    0.4,
    (i, t) => {
      const bursts = [0, 0.011, 0.022].reduce((s, b) => s + (t >= b ? Math.exp(-(t - b) / 0.0055) : 0), 0)
      const tail = t >= 0.03 ? Math.exp(-(t - 0.03) / 0.11) * 0.7 : 0
      return bp.run(noise()) * (bursts + tail) * 2.2
    },
    { gain, pan, send: 0.3 },
  )
}

function hat(mix, t0, { gain = 0.1, open = false, pan = 0.25 } = {}) {
  const hp = new Biquad('hp', 7500, 0.7)
  const tau = open ? 0.16 : 0.032
  mix.add('drums', t0, tau * 6, (i, t) => hp.run(noise()) * Math.exp(-t / tau), { gain, pan, send: 0.05 })
}

function shaker(mix, t0, gain = 0.05) {
  const bp = new Biquad('bp', 6200, 1.3)
  mix.add('drums', t0, 0.12, (i, t) => bp.run(noise()) * Math.min(1, t / 0.012) * Math.exp(-t / 0.035), { gain, pan: -0.3 })
}

function crash(mix, t0, gain = 0.12) {
  const hp = new Biquad('hp', 3800, 0.6)
  const lp = new Biquad('lp', 11000, 0.6)
  mix.add('drums', t0, 2.4, (i, t) => lp.run(hp.run(noise())) * Math.exp(-t / 0.7), { gain, pan: 0.1, send: 0.25 })
}

/** Подъём шумом: полоса частот поднимается за length секунд. */
function riser(mix, t0, length, { gain = 0.12, from = 400, to = 6000, bus = 'drums' } = {}) {
  const bp = new Biquad('bp', from, 1.2)
  mix.add(
    bus,
    t0,
    length,
    (i, t) => {
      const k = t / length
      if (i % 32 === 0) bp.set(from * (to / from) ** k)
      return bp.run(noise()) * k ** 2
    },
    { gain, send: 0.2 },
  )
}

/* ───── Музыка ───── */

const CHORDS = {
  D: { root: 38, pad: [50, 57, 62, 66] },
  A: { root: 45, pad: [52, 57, 61, 64] },
  Asus: { root: 45, pad: [52, 57, 62, 64] },
  Bm: { root: 47, pad: [54, 59, 62, 66] },
  G: { root: 43, pad: [50, 55, 59, 62] },
  Em: { root: 40, pad: [52, 55, 59, 64] },
  'F#m': { root: 42, pad: [54, 57, 61, 66] },
}

/** Мелодия куплета: мотив на каждый аккорд, [доля такта, нота, длительность в долях]. */
const VERSE_MOTIF = {
  D: [[0.5, 78, 0.5], [1, 81, 0.5], [2, 78, 0.5], [2.5, 76, 1]],
  A: [[0.5, 76, 0.5], [1, 73, 0.5], [2, 76, 0.5], [2.5, 69, 1]],
  Bm: [[0.5, 74, 0.5], [1, 78, 0.5], [2, 74, 0.5], [2.5, 71, 1]],
  G: [[0.5, 71, 0.5], [1, 74, 0.5], [2, 79, 0.5], [2.5, 78, 1]],
}
const CHORUS = ['G', 'A', 'F#m', 'Bm', 'G', 'A', 'D', 'D']
const CHORUS_MELODY = [
  [[0, 71, 1], [1, 69, 0.5], [1.5, 71, 0.5], [2, 74, 1.5]],
  [[0, 73, 1], [1, 71, 0.5], [1.5, 69, 0.5], [2, 76, 1.5]],
  [[0, 78, 1], [1, 76, 0.5], [1.5, 73, 0.5], [2, 69, 1.5]],
  [[0, 71, 1], [1, 74, 0.5], [1.5, 78, 0.5], [2, 76, 1.5]],
  [[0, 74, 1], [1, 71, 0.5], [1.5, 74, 0.5], [2, 79, 1.5]],
  [[0, 78, 1], [1, 76, 0.5], [1.5, 73, 0.5], [2, 76, 1], [3, 81, 1]],
  [[0, 78, 2], [2, 76, 0.5], [2.5, 74, 1.5]],
  [[0, 69, 0.5], [0.5, 74, 3]],
]

function music(mix, timeline) {
  const BEAT = 0.5
  const BAR = 4 * BEAT
  const scene = (name) => timeline.scenes.find((s) => s.name === name)
  // Такт 4 начинается вместе с логотипом; подъём и финал — на ближайших к сценам тактах.
  const origin = scene('02-brand').start - 4 * BAR
  const barOf = (t) => Math.round((t - origin) / BAR)
  const CH = barOf(scene('08-before-after').start)
  const FIN = barOf(scene('10-final').start + 0.4)
  const at = (bar, beat = 0) => origin + bar * BAR + beat * BEAT

  /** Аккорд(ы) такта: [[доля, имя], …]. */
  const chordsOf = (bar) => {
    if (bar < 4) return [[0, ['Bm', 'G', 'Em', 'Asus'][bar]]]
    if (bar < 6) return [[0, ['D', 'A'][bar - 4]]]
    if (bar < CH - 2) return [[0, ['D', 'A', 'Bm', 'G'][(bar - 6) % 4]]]
    if (bar === CH - 2) return [[0, 'Bm']]
    if (bar === CH - 1) return [[0, 'Asus'], [2, 'A']]
    if (bar < FIN - 1) return [[0, CHORUS[(bar - CH) % 8]]]
    if (bar === FIN - 1) return [[0, 'G'], [2, 'A']]
    if (bar === FIN) return [[0, 'D']]
    if (bar === FIN + 1) return [[0, 'G']]
    return [[0, 'D']]
  }

  const LAST = FIN + 2 // финальный аккорд
  const end = timeline.duration
  const padCutoff = (t) => {
    const bar = (t - origin) / BAR
    if (bar < 4) return 800
    if (bar < 6) return 1300
    if (bar >= CH - 2 && bar < CH) return 500 * 8 ** ((bar - (CH - 2)) / 2) // фильтр открывается к подъёму
    if (bar >= CH && bar < FIN) return 2600
    return 1800
  }

  for (let bar = 0; bar <= LAST; bar++) {
    const segments = chordsOf(bar)
    segments.forEach(([beat, name], k) => {
      const chord = CHORDS[name]
      const start = at(bar, beat)
      const length = bar === LAST ? end - start - 0.6 : ((segments[k + 1]?.[0] ?? 4) - beat) * BEAT
      const verse = bar >= 6 && bar < CH - 2
      const chorus = bar >= CH && bar < FIN
      const padGain = bar < 4 ? 0.035 : chorus ? 0.05 : 0.042
      for (const note of chord.pad) pad(mix, start, length, note, { gain: padGain, cutoff: padCutoff })
      if (chorus) pad(mix, start, length, chord.pad.at(-1) + 12, { gain: 0.018, cutoff: padCutoff, spread: 0.8 })

      // Щипковое арпеджио: четверти во вступлении, восьмые дальше.
      const tones = chord.pad.map((m) => m + 12)
      const order = [0, 1, 2, 3, 1, 2, 3, 2]
      if (bar === LAST) {
        tones.forEach((m, j) => pluck(mix, start + j * 0.09, m, { gain: 0.22, pan: (j - 1.5) * 0.25, length: 4, decay: 0.9985 }))
        return
      }
      const step = bar < 4 ? 1 : 0.5
      for (let b = beat; b < beat + length / BEAT - 1e-6; b += step) {
        const j = Math.round(b / step) % order.length
        pluck(mix, at(bar, b), tones[order[j]], { gain: bar < 4 ? 0.17 : chorus ? 0.16 : 0.13, pan: j % 2 ? 0.35 : -0.35 })
      }

      // Бас.
      if (bar >= 4 && bar !== CH - 1) {
        const r = chord.root
        const pattern = chorus
          ? [[0, r], [0.5, r + 12], [1, r], [1.5, r + 12], [2, r], [2.5, r + 12], [3, r], [3.5, r + 12]].map(([b, m]) => [b, m, 0.42])
          : bar < 6 || bar === CH - 2 || bar >= FIN
            ? [[0, r, 3.6]]
            : [[0, r, 0.9], [1.5, r, 0.4], [2, r, 0.9], [3, r + 12, 0.4], [3.5, r, 0.4]]
        for (const [b, m, l] of pattern) if (b >= beat && b < beat + length / BEAT) bass(mix, at(bar, b), m, l * BEAT, chorus ? 0.28 : 0.3)
      }

      // Мелодия.
      if (verse && bar >= 14) for (const [b, m, l] of VERSE_MOTIF[name]) mallet(mix, at(bar, b), m, { gain: 0.2, pan: 0.12, length: l * BEAT + 0.6 })
      if (chorus) {
        for (const [b, m, l] of CHORUS_MELODY[(bar - CH) % 8]) {
          mallet(mix, at(bar, b), m, { gain: 0.3, pan: 0.1, length: l * BEAT + 0.8 })
          bell(mix, at(bar, b), m + 12, { gain: 0.035, pan: -0.2, length: 1, bus: 'music' })
        }
      }
    })

    // Ударные.
    const verse = bar >= 6 && bar < CH - 2
    const chorus = bar >= CH && bar < FIN
    if (bar === 3) riser(mix, at(3, 1), 3 * BEAT, { gain: 0.07, from: 300, to: 3000 })
    if (bar === 4 || bar === 5) {
      kick(mix, at(bar), 0.6)
      for (let s = 0; s < 16; s++) shaker(mix, at(bar, s / 4), s % 4 === 2 ? 0.05 : 0.025)
    }
    if (bar === 4) crash(mix, at(4), 0.08)
    if (verse) {
      for (const b of [0, 2]) kick(mix, at(bar, b), 0.7)
      kick(mix, at(bar, 2.5), 0.35)
      if (bar >= 8) for (const b of [1, 3]) clap(mix, at(bar, b), 0.26)
      for (let b = 0.5; b < 4; b += 1) hat(mix, at(bar, b), { gain: 0.09 })
      for (let s = 0; s < 16; s++) shaker(mix, at(bar, s / 4), s % 2 ? 0.022 : 0.04)
    }
    if (bar === CH - 2) for (let b = 0; b < 4; b += 1) clap(mix, at(bar, b), 0.1 + 0.03 * b)
    if (bar === CH - 1) {
      for (let s = 0; s < 8; s++) clap(mix, at(bar, s / 2), 0.13 + 0.02 * s)
      riser(mix, at(CH - 2), 2 * BAR, { gain: 0.13 })
    }
    if (chorus) {
      if (bar === CH) crash(mix, at(bar), 0.14)
      for (let b = 0; b < 4; b++) kick(mix, at(bar, b), 0.72)
      for (const b of [1, 3]) clap(mix, at(bar, b), 0.3)
      for (let b = 0.5; b < 4; b += 1) hat(mix, at(bar, b), { gain: 0.1, open: true })
      for (let s = 0; s < 16; s++) shaker(mix, at(bar, s / 4), s % 2 ? 0.025 : 0.045)
    }
    if (bar === FIN - 1) {
      kick(mix, at(bar), 0.7)
      kick(mix, at(bar, 2), 0.7)
      for (let s = 0; s < 4; s++) clap(mix, at(bar, 3 + s / 4), 0.12 + 0.04 * s)
    }
    if (bar === FIN) {
      crash(mix, at(bar), 0.12)
      kick(mix, at(bar), 0.7)
      kick(mix, at(bar, 2), 0.5)
      clap(mix, at(bar, 3), 0.22)
    }
    if (bar === FIN + 1) {
      kick(mix, at(bar), 0.6)
      clap(mix, at(bar, 3), 0.18)
    }
    if (bar === LAST) {
      kick(mix, at(bar), 0.7)
      crash(mix, at(bar), 0.1)
      bell(mix, at(bar), 74, { gain: 0.08, bus: 'music', length: 3 })
      bell(mix, at(bar), 81, { gain: 0.05, bus: 'music', length: 3 })
    }
  }
}

/* ───── Звуки интерфейса ───── */

function click(mix, t, gain = 0.32) {
  const bp = new Biquad('bp', 3400, 1.6)
  mix.add('sfx', t, 0.03, (i, s) => bp.run(noise()) * Math.exp(-s / 0.0025) * 1.6 + Math.sin(TAU * (2100 - 9000 * s) * s) * Math.exp(-s / 0.006) * 0.5, { gain, pan: 0.08 })
  const bp2 = new Biquad('bp', 2600, 1.6)
  mix.add('sfx', t + 0.075, 0.03, (i, s) => bp2.run(noise()) * Math.exp(-s / 0.002) * 1.2 + Math.sin(TAU * 1500 * s) * Math.exp(-s / 0.005) * 0.3, { gain: gain * 0.45, pan: 0.08 })
}

/** Касание: короткий «пузырёк» с подъёмом высоты. */
function pop(mix, t, { gain = 0.34, base = 420, pan = -0.05 } = {}) {
  let phase = 0
  mix.add(
    'sfx',
    t,
    0.14,
    (i, s) => {
      phase += (TAU * (base + base * 1.6 * (1 - Math.exp(-s / 0.018)))) / SR
      return Math.sin(phase) * Math.min(1, s / 0.001) * Math.exp(-s / 0.035)
    },
    { gain, pan, send: 0.12 },
  )
}

function key(mix, t, { gain = 0.13, space = false } = {}) {
  const bp = new Biquad('bp', space ? 1300 : 2000 + rand() * 1400, 1.4)
  const pan = (rand() - 0.5) * 0.3
  const g = gain * (0.75 + rand() * 0.4)
  mix.add('sfx', t, 0.04, (i, s) => bp.run(noise()) * Math.exp(-s / 0.0035) * 1.5 + Math.sin(TAU * (space ? 140 : 190) * s) * Math.exp(-s / 0.01) * 0.35, { gain: g, pan })
}

/** «Вжух»: шум с движущейся полосой и панорамой. */
function whoosh(mix, t, { length = 0.55, gain = 0.16, from = 300, to = 2200, panFrom = -0.5, panTo = 0.5 } = {}) {
  const bpL = new Biquad('bp', from, 1.1)
  const bpR = new Biquad('bp', from, 1.1)
  const start = Math.round((t - mix.offset) * SR)
  const count = Math.round(length * SR)
  for (let i = 0; i < count; i++) {
    const n = start + i
    if (n < 0 || n >= mix.n) continue
    const k = i / count
    if (i % 32 === 0) {
      const f = from * (to / from) ** k
      bpL.set(f)
      bpR.set(f)
    }
    const a = Math.sin(Math.PI * k) ** 2 * gain
    const [gl, gr] = panGains(panFrom + (panTo - panFrom) * k)
    mix.sfx.L[n] += bpL.run(noise()) * a * gl * 1.6
    mix.sfx.R[n] += bpR.run(noise()) * a * gr * 1.6
  }
}

function boom(mix, t, gain = 0.4) {
  let phase = 0
  mix.add('sfx', t, 1.2, (i, s) => {
    phase += (TAU * (60 + 40 * Math.exp(-s / 0.08))) / SR
    return Math.sin(phase) * Math.exp(-s / 0.35) * Math.min(1, s / 0.003)
  }, { gain })
}

function sparkle(mix, t, notes, { step = 0.06, gain = 0.16 } = {}) {
  notes.forEach((m, i) => bell(mix, t + i * step, m, { gain: gain * (1 - i * 0.08), pan: -0.4 + (0.8 * i) / Math.max(1, notes.length - 1) }))
}

/** Звук события; type — из timeline.cues. */
function cue(mix, { type, t }) {
  switch (type) {
    case 'click':
      return click(mix, t)
    case 'tap':
      return pop(mix, t, { base: 380 + rand() * 120 })
    case 'key':
      return key(mix, t)
    case 'space':
      return key(mix, t, { space: true })
    case 'paste':
      whoosh(mix, t, { length: 0.35, gain: 0.2, from: 600, to: 3500, panFrom: -0.2, panTo: 0.3 })
      return
    case 'steps':
      ;[74, 76, 78, 81, 83].forEach((m, i) => mallet(mix, t + 0.08 + i * 0.065, m, { gain: 0.22, bus: 'sfx', length: 0.5, pan: -0.3 + i * 0.15 }))
      return
    case 'image':
      pop(mix, t, { base: 300, gain: 0.3 })
      sparkle(mix, t + 0.06, [93, 98], { gain: 0.1 })
      return
    case 'success':
      sparkle(mix, t, [86, 90, 93, 98], { step: 0.075, gain: 0.17 })
      return
    case 'hint': {
      // «Хм?» — два мягких тона, второй с подъёмом: подсказка понадобилась (не ошибка).
      pop(mix, t, { base: 360 })
      let phase = 0
      mix.add('sfx', t + 0.16, 0.42, (i, s) => {
        const f = mtof(72) * 2 ** ((Math.min(1, s / 0.22) * 5) / 12) * (1 + 0.006 * Math.sin(TAU * 6 * s))
        phase += (TAU * f) / SR
        return Math.sin(phase) * Math.min(1, s / 0.01) * Math.exp(-s / 0.18)
      }, { gain: 0.16, pan: 0.15, send: 0.25 })
      return
    }
    case 'focus':
      return bell(mix, t, 90, { gain: 0.09, pan: -0.2 })
    case 'nav':
      return whoosh(mix, t, { length: 0.4, gain: 0.1, from: 500, to: 2500 })
    case 'transition':
      return whoosh(mix, t - 0.05, { length: 0.7, gain: 0.07, from: 250, to: 1600 })
    case 'title':
      return bell(mix, t, 86, { gain: 0.07 })
    case 'card':
      whoosh(mix, t - 0.05, { length: 0.3, gain: 0.08, from: 400, to: 1200, panFrom: 0.3, panTo: -0.1 })
      boom(mix, t + 0.1, 0.12)
      return
    case 'marker': {
      // Маркер по бумаге и вопросительное «хм?».
      const bp = new Biquad('bp', 2600, 4)
      mix.add('sfx', t, 0.45, (i, s) => {
        if (i % 32 === 0) bp.set(2300 + 500 * Math.sin(TAU * 7 * s) + 900 * s)
        return bp.run(noise()) * Math.sin((Math.PI * s) / 0.45) * 1.8
      }, { gain: 0.11, pan: -0.15 })
      mallet(mix, t + 0.55, 77, { gain: 0.16, bus: 'sfx', length: 0.6 })
      let phase = 0
      mix.add('sfx', t + 0.74, 0.5, (i, s) => {
        const f = mtof(77) * 2 ** ((Math.min(1, s / 0.25) * 7) / 12)
        phase += (TAU * f) / SR
        return Math.sin(phase) * Math.min(1, s / 0.01) * Math.exp(-s / 0.2)
      }, { gain: 0.15, send: 0.3 })
      return
    }
    case 'logo':
      sparkle(mix, t, [86, 93, 98, 102], { step: 0.07, gain: 0.15 })
      return
    case 'after':
      whoosh(mix, t - 0.1, { length: 0.4, gain: 0.08, from: 800, to: 4000 })
      sparkle(mix, t + 0.1, [86, 90, 93, 98, 102], { step: 0.065, gain: 0.16 })
      return
    case 'soft':
      return bell(mix, t, 93, { gain: 0.045, pan: 0.3 })
    case 'final':
      boom(mix, t, 0.25)
      sparkle(mix, t + 0.05, [74, 78, 81, 86, 93], { step: 0.05, gain: 0.13 })
      return
    default:
      return undefined
  }
}

/** Пиковый уровень каждого вида звука, дБ относительно полной шкалы (музыка — около −20 LUFS). */
const CUE_PEAK = {
  click: -13, tap: -12, key: -21, space: -22, paste: -16, steps: -13, image: -12, success: -9, hint: -11,
  focus: -17, nav: -19, transition: -22, title: -17, card: -16, marker: -12, logo: -11, after: -8, soft: -22, final: -9,
}

/* ───── Сведение ───── */

function writeWav(file, L, R) {
  const n = L.length
  const buf = Buffer.alloc(44 + n * 8)
  buf.write('RIFF', 0)
  buf.writeUInt32LE(36 + n * 8, 4)
  buf.write('WAVEfmt ', 8)
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(3, 20) // float
  buf.writeUInt16LE(2, 22)
  buf.writeUInt32LE(SR, 24)
  buf.writeUInt32LE(SR * 8, 28)
  buf.writeUInt16LE(8, 32)
  buf.writeUInt16LE(32, 34)
  buf.write('data', 36)
  buf.writeUInt32LE(n * 8, 40)
  for (let i = 0; i < n; i++) {
    buf.writeFloatLE(L[i], 44 + i * 8)
    buf.writeFloatLE(R[i], 48 + i * 8)
  }
  writeFileSync(file, buf)
}

/** Интегральная громкость (LUFS) по EBU R128 через FFmpeg. */
function loudness(file) {
  const run = spawnSync('ffmpeg', ['-hide_banner', '-i', file, '-af', 'loudnorm=print_format=json', '-f', 'null', '-'], { encoding: 'utf8' })
  return JSON.parse(/\{[^{}]*"input_i"[^{}]*\}/.exec(run.stderr)[0])
}

const scaleBus = (bus, g) => {
  for (let i = 0; i < bus.L.length; i++) {
    bus.L[i] *= g
    bus.R[i] *= g
  }
}

/**
 * Рендер звуковой дорожки в .work/audio.wav (48 кГц, стерео).
 * Музыка приводится к −20 LUFS, каждый звук интерфейса — к своему пику (CUE_PEAK); итог — к −16 LUFS,
 * пик не выше −1,5 dBTP.
 */
export function renderAudio(timeline) {
  const mix = new Mix(timeline.duration)
  music(mix, timeline)
  // Каждый звук сначала рендерится отдельно и приводится к своему пику, затем добавляется в общую шину.
  for (const c of timeline.cues) {
    const lead = 0.3
    const local = new Mix(4, c.t - lead)
    cue(local, c)
    let peak = 0
    for (let i = 0; i < local.n; i++) peak = Math.max(peak, Math.abs(local.sfx.L[i]), Math.abs(local.sfx.R[i]))
    if (!peak) continue
    const g = 10 ** ((CUE_PEAK[c.type] ?? -18) / 20) / peak
    const start = Math.round((c.t - lead) * SR)
    for (let i = 0; i < local.n; i++) {
      const n = start + i
      if (n < 0 || n >= mix.n) continue
      mix.sfx.L[n] += local.sfx.L[i] * g
      mix.sfx.R[n] += local.sfx.R[i] * g
      mix.sendSfx.L[n] += local.sendSfx.L[i] * g
      mix.sendSfx.R[n] += local.sendSfx.R[i] * g
    }
  }
  // Реверберация без низов — меньше «каши».
  for (const bus of [mix.sendMusic, mix.sendSfx])
    for (const ch of [bus.L, bus.R]) {
      const hp = new Biquad('hp', 260, 0.7)
      for (let i = 0; i < ch.length; i++) ch[i] = hp.run(ch[i])
    }

  // Музыка: сухая шина с приглушением от бочки + ударные + реверберация.
  const [rl, rr] = freeverb(mix.sendMusic.L, mix.sendMusic.R, { room: 0.84, damp: 0.35 })
  const musicBus = new Bus(mix.n)
  for (let i = 0; i < mix.n; i++) {
    musicBus.L[i] = mix.music.L[i] * mix.duck[i] + mix.drums.L[i] + rl[i] * 0.9
    musicBus.R[i] = mix.music.R[i] * mix.duck[i] + mix.drums.R[i] + rr[i] * 0.9
  }
  const [sl, sr] = freeverb(mix.sendSfx.L, mix.sendSfx.R, { room: 0.7, damp: 0.4 })
  for (let i = 0; i < mix.n; i++) {
    mix.sfx.L[i] += sl[i] * 0.8
    mix.sfx.R[i] += sr[i] * 0.8
  }

  const stem = (name, bus) => {
    const file = resolve(WORK, `stem-${name}.wav`)
    writeWav(file, bus.L, bus.R)
    return file
  }
  const musicLufs = Number(loudness(stem('music', musicBus)).input_i)
  scaleBus(musicBus, 10 ** ((-20 - musicLufs) / 20))
  stem('music', musicBus)
  stem('sfx', mix.sfx)

  const L = new Float32Array(mix.n)
  const R = new Float32Array(mix.n)
  const fadeIn = 0.4 * SR
  const fadeOut = 0.8 * SR
  // Срез ниже 35 Гц: убирает постоянную составляющую и инфразвук, которого не воспроизводят динамики.
  const hpL = new Biquad('hp', 35, 0.7)
  const hpR = new Biquad('hp', 35, 0.7)
  for (let i = 0; i < mix.n; i++) {
    const g = Math.min(1, i / fadeIn, (mix.n - i) / fadeOut)
    L[i] = hpL.run(musicBus.L[i] + mix.sfx.L[i]) * g
    R[i] = hpR.run(musicBus.R[i] + mix.sfx.R[i]) * g
  }
  const raw = resolve(WORK, 'audio-raw.wav')
  writeWav(raw, L, R)

  // Двухпроходная нормализация громкости.
  const m = loudness(raw)
  const out = resolve(WORK, 'audio.wav')
  const run = spawnSync(
    'ffmpeg',
    [
      '-hide_banner', '-loglevel', 'error', '-y', '-i', raw, '-af',
      `loudnorm=I=-16:TP=-1.5:LRA=11:measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}:measured_thresh=${m.input_thresh}:offset=${m.target_offset}:linear=true,aresample=48000`,
      '-c:a', 'pcm_s16le', out,
    ],
    { stdio: 'inherit' },
  )
  if (run.status !== 0) throw new Error('loudnorm не удался')
  return out
}

/** Сведение звука с готовым видео без перекодирования картинки. */
export function muxAudio(video, audio, output) {
  const run = spawnSync(
    'ffmpeg',
    [
      '-hide_banner', '-loglevel', 'error', '-y', '-i', video, '-i', audio,
      '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '160k', '-ar', '48000',
      '-shortest', '-movflags', '+faststart', '-metadata', 'title=Ясно на деле — трейлер', output,
    ],
    { stdio: 'inherit' },
  )
  if (run.status !== 0) throw new Error('сведение не удалось')
}

if (import.meta.main) {
  const timeline = JSON.parse(readFileSync(resolve(WORK, 'timeline.json'), 'utf8'))
  const audio = renderAudio(timeline)
  const output = resolve(ROOT, 'yasno-na-dele-trailer.mp4')
  muxAudio(resolve(WORK, 'video.mp4'), audio, output)
  console.log('звук:', audio, '→', output)
}
