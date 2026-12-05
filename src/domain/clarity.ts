import { fnv1a64 } from './checksum'
import { normalizeText } from './draft'

/**
 * Подсказки по формулировкам — детерминированные локальные правила для редактора.
 *
 * Алгоритм не понимает смысл текста: он ищет слова из словаря (регулярные выражения) и считает
 * простые признаки (глаголы в повелительном наклонении, условия, длину). Это не оценка инструкции
 * и не доказательство её непонятности: правила замечают формулировки, которые *могут* вызвать
 * вопрос при выполнении. Отсутствие подсказок тоже ничего не гарантирует — понятность проверяется
 * только испытанием. Текст никуда не отправляется, анализ — чистые функции без зависимостей от интерфейса.
 */

export type ClarityCategory = 'quantity' | 'size' | 'manner' | 'context' | 'complexity' | 'term'

export type ClarityRuleId =
  | 'vague-quantity'
  | 'vague-size'
  | 'vague-place'
  | 'vague-manner'
  | 'vague-condition'
  | 'missing-context'
  | 'several-actions'
  | 'several-conditions'
  | 'many-details'
  | 'long-step'
  | 'term'

/**
 * Насколько настойчиво предлагать: `consider` — стоит перечитать; `notice` — на заметку,
 * часто бывает уместно. Никаких «процентов уверенности».
 */
export type ClarityStrength = 'consider' | 'notice'

export type ClarityHint = {
  /** Ключ формулировки: правило + текст шага + фрагмент. Меняется вместе с текстом шага. */
  key: string
  ruleId: ClarityRuleId
  category: ClarityCategory
  stepId: string
  /** Позиции фрагмента в исходном тексте шага (как в поле ввода). */
  start: number
  end: number
  /** Что показать в списке подсказок. */
  quote: string
  message: string
  suggestion?: string
  strength: ClarityStrength
}

export const CLARITY_CATEGORY_LABELS: Record<ClarityCategory, string> = {
  quantity: 'Количество',
  size: 'Размер и место',
  manner: 'Способ действия',
  context: 'Нужен контекст',
  complexity: 'Сложное действие',
  term: 'Слово может потребовать пояснения',
}

const RULE_CATEGORY: Record<ClarityRuleId, ClarityCategory> = {
  'vague-quantity': 'quantity',
  'vague-size': 'size',
  'vague-place': 'size',
  'vague-manner': 'manner',
  'vague-condition': 'manner',
  'missing-context': 'context',
  'several-actions': 'complexity',
  'several-conditions': 'complexity',
  'many-details': 'complexity',
  'long-step': 'complexity',
  term: 'term',
}

/* ───────────── Словарь формулировок ───────────── */

type LexiconEntry = {
  ruleId: ClarityRuleId
  /** Регулярное выражение в нижнем регистре, «ё» записывается как «е». Границы слова добавляются сами. */
  pattern: string
  message: string
  suggestion?: string
  strength?: ClarityStrength
}

/** Окончания прилагательных: «небольш» + ой/ая/ое/ие/ого/ую/им/ими/их/ом/ей; краткие и наречие на -о. */
const ADJ_SOFT = '(?:ой|ий|ая|ое|ие|ого|ую|им|ими|их|ом|ей|ему|о)'
const ADJ_HARD = '(?:ый|ой|ая|ое|ые|ого|ую|ым|ыми|ых|ом|ей|ому|о)'

const QUANTITY_HINT = 'Количество не указано. Если оно важно для действия, назовите его.'
const QUANTITY_EXAMPLE = 'Например: «2 столовые ложки», «половину стакана».'

const LEXICON: LexiconEntry[] = [
  // Неопределённые количества
  {
    ruleId: 'vague-quantity',
    pattern: `небольш${ADJ_SOFT}\\s+количеств(?:о|а|ом|е)`,
    message: QUANTITY_HINT,
    suggestion: QUANTITY_EXAMPLE,
  },
  { ruleId: 'vague-quantity', pattern: 'чуть-чуть|чуточку|чуть', message: QUANTITY_HINT, suggestion: QUANTITY_EXAMPLE },
  { ruleId: 'vague-quantity', pattern: 'немного|немножко|немножечко', message: QUANTITY_HINT, suggestion: QUANTITY_EXAMPLE },
  {
    ruleId: 'vague-quantity',
    pattern: 'нескольк(?:о|их|им|ими)',
    message: 'Не сказано, сколько именно. Если число важно, укажите его.',
    suggestion: 'Например: «3 раза», «2 кусочка».',
  },
  { ruleId: 'vague-quantity', pattern: 'много', message: QUANTITY_HINT, suggestion: QUANTITY_EXAMPLE, strength: 'notice' },
  {
    ruleId: 'vague-quantity',
    pattern: 'достаточн(?:о|ое|ого|ом)(?:\\s+количеств(?:о|а|ом|е))?',
    message: 'Не сказано, сколько это — «достаточно». Если важно, назовите количество или признак, что хватит.',
  },
  {
    ruleId: 'vague-quantity',
    pattern: 'по\\s+вкусу',
    message: '«По вкусу» предполагает, что человек уже знает нужный вкус. Если это важно, укажите количество.',
    suggestion: 'Например: «щепотку соли — двумя пальцами».',
  },
  { ruleId: 'vague-quantity', pattern: 'в\\s+меру', message: QUANTITY_HINT, suggestion: QUANTITY_EXAMPLE },
  {
    ruleId: 'vague-quantity',
    pattern: 'сколько\\s+(?:нужно|надо|потребуется|понадобится|захочется)',
    message: QUANTITY_HINT,
    suggestion: QUANTITY_EXAMPLE,
  },

  // Неопределённые размеры
  {
    ruleId: 'vague-size',
    pattern: `небольш${ADJ_SOFT}`,
    message: 'Размер не указан. Если он важен для действия, уточните его.',
    suggestion: 'Например: сравните с известным предметом — «кусочки размером с ноготь».',
  },
  {
    ruleId: 'vague-size',
    pattern: `маленьк${ADJ_SOFT}`,
    message: 'Размер не указан. Если он важен для действия, уточните его.',
    suggestion: 'Например: сравните с известным предметом — «размером с ноготь».',
    strength: 'notice',
  },
  {
    ruleId: 'vague-size',
    pattern: `крупн${ADJ_HARD}(?!\\s+сол)`,
    message: 'Не сказано, насколько крупно. Если размер важен, уточните его.',
    suggestion: 'Например: «кусочки размером с грецкий орех».',
  },
  {
    ruleId: 'vague-size',
    pattern: `мелк${ADJ_SOFT}(?!\\s+тарел)`,
    message: 'Не сказано, насколько мелко. Если размер важен, уточните его.',
    suggestion: 'Например: «кусочки размером с горошину».',
  },
  {
    ruleId: 'vague-size',
    pattern: `тонк${ADJ_SOFT}`,
    message: 'Толщина не указана. Если она важна, уточните её.',
    suggestion: 'Например: «толщиной с монету».',
  },
  {
    ruleId: 'vague-size',
    pattern: `толст${ADJ_HARD}`,
    message: 'Толщина не указана. Если она важна, уточните её.',
    suggestion: 'Например: «толщиной в палец».',
  },

  // Неопределённые расстояния и места
  {
    ruleId: 'vague-place',
    // «рядом с плитой» уже называет ориентир — подсказка только для «рядом» без него.
    pattern: 'рядом(?!\\s+со?(?![\\p{L}]))',
    message: 'Не сказано, рядом с чем. Если место важно, назовите ориентир.',
    suggestion: 'Например: «справа от плиты».',
  },
  {
    ruleId: 'vague-place',
    pattern: 'недалеко|поблизости|неподалеку|поближе|подальше',
    message: 'Расстояние не указано. Если оно важно, назовите конкретное место или расстояние.',
    suggestion: 'Например: «на краю стола», «на расстоянии ладони».',
  },

  // Неопределённые способы выполнения
  {
    ruleId: 'vague-manner',
    pattern: 'аккуратн(?:о|ее)|осторожн(?:о|ее)',
    message: 'Слово не говорит, что именно делать. Если это важно, опишите действие.',
    suggestion: 'Например: «держите миску двумя руками».',
  },
  {
    ruleId: 'vague-manner',
    pattern: 'тщательн(?:о|ее)|хорошенько|хорошо',
    message: 'Не сказано, когда остановиться. Укажите признак результата.',
    suggestion: 'Например: «перемешайте, пока не исчезнут комочки».',
  },
  {
    ruleId: 'vague-manner',
    // «немедленно» не входит: это понятный критерий («сразу»), а не расплывчатый способ.
    pattern: 'быстро|медленно|слегка',
    message: 'Нет понятного критерия. Если важно, назовите время или признак.',
    suggestion: 'Например: «за 5 секунд», «пока считаете до трёх».',
    strength: 'notice',
  },
  {
    ruleId: 'vague-manner',
    pattern: 'правильн(?:о|ым\\s+образом)|как\\s+следует|как\\s+надо|как\\s+нужно|как\\s+положено',
    message: 'Не сказано, как это выглядит «правильно». Опишите результат или способ.',
  },
  {
    ruleId: 'vague-manner',
    pattern: 'как\\s+обычно|как\\s+всегда',
    message: 'Предполагает привычный для человека порядок. Опишите действие прямо.',
  },
  {
    ruleId: 'vague-manner',
    pattern: '(?:любым\\s+)?удобным\\s+способом|как\\s+удобно|как\\s+получится',
    message: 'Выбор способа остаётся за человеком. Если способ важен, назовите один.',
    strength: 'notice',
  },
  {
    ruleId: 'vague-condition',
    pattern: 'при\\s+необходимости|по\\s+необходимости|если\\s+(?:нужно|надо|необходимо|потребуется)|по\\s+желанию',
    message: 'Не сказано, как понять, что это нужно. Назовите признак.',
    suggestion: 'Например: «если тесто липнет к рукам».',
  },

  // Отсутствие конкретики, зависимость от контекста
  {
    ruleId: 'missing-context',
    pattern: '(?:все|всё)\\s+(?:необходимое|нужное|остальное)|необходимые\\s+(?:предметы|продукты|принадлежности|ингредиенты)',
    message: 'Что именно нужно, не перечислено. Назовите предметы прямо — на листе их больше негде увидеть.',
  },
  {
    ruleId: 'missing-context',
    pattern: 'как\\s+(?:показано|на\\s+(?:картинке|фото|фотографии|рисунке|видео)|в\\s+прошлый\\s+раз|раньше|описано\\s+выше)',
    message: 'Здесь есть отсылка к тому, чего у выполняющего может не быть перед глазами. Опишите действие словами.',
  },
  {
    ruleId: 'missing-context',
    pattern: 'предыдущ(?:ие|ий|ее|ую|его|их|им|ими)\\s+(?:действи\\p{L}*|шаг\\p{L}*)|то\\s+же\\s+самое|см\\.\\s*выше|вышеуказанн\\p{L}*',
    message: 'Здесь есть отсылка к другим действиям. Если их нужно повторить, перечислите, какие именно.',
  },

  // Слова, которые могут потребовать пояснения (небольшой расширяемый словарь)
  ...[
    'консистенци\\p{L}*',
    'эмульси\\p{L}*',
    'соотношени\\p{L}*',
    'пропорци\\p{L}*',
    'бланшир\\p{L}*',
    'пассер\\p{L}*',
    'карамелиз\\p{L}*',
    'фламбир\\p{L}*',
    'темперир\\p{L}*',
    'температурн\\p{L}*\\s+режим\\p{L}*',
    'дуршлаг\\p{L}*',
    'сотейник\\p{L}*',
    'гомогенн\\p{L}*',
  ].map(
    (pattern): LexiconEntry => ({
      ruleId: 'term',
      pattern,
      message:
        'Это слово знают не все. Если не уверены, что его поймут, добавьте короткое пояснение или замените простым словом.',
      strength: 'notice',
    }),
  ),
]

const BEFORE = '(?<![\\p{L}\\p{N}])'
const AFTER = '(?![\\p{L}\\p{N}])'

const COMPILED = LEXICON.map((entry) => ({ entry, re: new RegExp(`${BEFORE}(?:${entry.pattern})${AFTER}`, 'gu') }))

/* ───────────── Эвристики сложных шагов ───────────── */

/** Пороги «длинного шага». Опубликовать можно до 300 символов, подсказка появляется раньше. */
export const LONG_STEP_CHARS = 160
export const LONG_STEP_WORDS = 24

/**
 * Повелительное наклонение вежливой формы: «возьмите», «добавьте», «нарежьте», «помойте».
 * Существительные с тем же окончанием («на плите», «в сите») исключены.
 */
const IMPERATIVE = /(?<![\p{L}\p{N}])(\p{L}{2,}(?:ите|йте|ьте)(?:сь)?)(?![\p{L}\p{N}])/gu
const NOT_VERBS = new Set([
  'плите',
  'сите',
  'защите',
  'орбите',
  'элите',
  'обите',
  'граните',
  'ките',
  'ните',
  'гибите',
  // «на сайте» — существительное на -йте, а не глагол.
  'сайте',
])
const CONDITION = /(?<![\p{L}\p{N}])(если|когда|пока|как\s+только|при\s+условии|в\s+случае)(?![\p{L}\p{N}])/gu

type Span = { start: number; end: number }

/** Начала условных придаточных: от «если/когда/пока» до ближайшей запятой. */
function conditionalSpans(lower: string): Span[] {
  const spans: Span[] = []
  for (const match of lower.matchAll(CONDITION)) {
    const start = match.index
    const comma = lower.indexOf(',', start)
    spans.push({ start, end: comma < 0 ? lower.length : comma })
  }
  return spans
}

function actionVerbs(lower: string): Span[] {
  const conditions = conditionalSpans(lower)
  const verbs: Span[] = []
  for (const match of lower.matchAll(IMPERATIVE)) {
    const word = match[1]!
    const start = match.index
    if (NOT_VERBS.has(word)) continue
    // «не трогайте» — ограничение, а не отдельное действие.
    if (/(?:^|[^\p{L}])не\s+$/u.test(lower.slice(Math.max(0, start - 4), start))) continue
    // «если увидите пузыри» — часть условия, а не действие.
    if (conditions.some((c) => start > c.start && start < c.end)) continue
    verbs.push({ start, end: start + word.length })
  }
  return verbs
}

function words(text: string): number {
  return text.match(/[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*/gu)?.length ?? 0
}

/** Уточняющие части: группы в скобках и части между запятыми/тире длиной от трёх слов. */
function detailParts(text: string): { parentheses: number; clauses: number } {
  const parentheses = text.match(/\([^)]*\)/g)?.length ?? 0
  const clauses = text
    .replace(/\([^)]*\)/g, ' ')
    .split(/[,;:]|\s[—–-]\s/)
    .filter((part) => words(part) >= 3).length
  return { parentheses, clauses }
}

function excerpt(text: string, max = 48): string {
  const clean = normalizeText(text)
  return clean.length <= max ? clean : `${clean.slice(0, max - 1).trimEnd()}…`
}

/* ───────────── Анализ ───────────── */

type RawHint = Omit<ClarityHint, 'key' | 'category' | 'stepId'>

function lexiconHints(text: string, lower: string): RawHint[] {
  const found: RawHint[] = []
  for (const { entry, re } of COMPILED) {
    re.lastIndex = 0
    for (const match of lower.matchAll(re)) {
      found.push({
        ruleId: entry.ruleId,
        start: match.index,
        end: match.index + match[0].length,
        quote: text.slice(match.index, match.index + match[0].length),
        message: entry.message,
        suggestion: entry.suggestion,
        strength: entry.strength ?? 'consider',
      })
    }
  }
  // Пересечения: оставляем более длинную формулировку («небольшое количество», а не «небольшое»).
  found.sort((a, b) => a.start - b.start || b.end - b.start - (a.end - a.start))
  const accepted: RawHint[] = []
  for (const hint of found) {
    if (accepted.some((other) => hint.start < other.end && other.start < hint.end)) continue
    accepted.push(hint)
  }
  return accepted
}

function complexityHints(text: string, lower: string): RawHint[] {
  const hints: RawHint[] = []
  const verbs = actionVerbs(lower)
  if (verbs.length >= 2) {
    const first = verbs[0]!
    const last = verbs.at(-1)!
    const named = verbs.slice(0, 4).map((v) => `«${text.slice(v.start, v.end)}»`)
    hints.push({
      ruleId: 'several-actions',
      start: first.start,
      end: last.end,
      quote: verbs.map((v) => text.slice(v.start, v.end)).join(' … '),
      message: `Похоже, здесь ${verbs.length === 2 ? 'два действия' : verbs.length === 3 ? 'три действия' : verbs.length === 4 ? 'четыре действия' : `${verbs.length} действий`}: ${named.join(', ')}. Если их выполняют по очереди, подумайте, не разделить ли их.`,
      strength: verbs.length >= 3 ? 'consider' : 'notice',
    })
  }

  const conditions = [...lower.matchAll(CONDITION)]
  if (conditions.length >= 2) {
    const first = conditions[0]!
    const last = conditions.at(-1)!
    hints.push({
      ruleId: 'several-conditions',
      start: first.index,
      end: last.index + last[0].length,
      quote: conditions.map((c) => text.slice(c.index, c.index + c[0].length)).join(' … '),
      message: 'Похоже, в действии несколько условий. Их легко перепутать во время выполнения. Возможно, его стоит разделить.',
      strength: 'consider',
    })
  }

  const trimmedStart = text.length - text.trimStart().length
  const trimmedEnd = text.trimEnd().length
  const length = normalizeText(text).length
  const count = words(text)
  if (length > LONG_STEP_CHARS || count > LONG_STEP_WORDS) {
    hints.push({
      ruleId: 'long-step',
      start: trimmedStart,
      end: trimmedEnd,
      quote: excerpt(text),
      message: `Длинное действие: ${count} ${plural(count, 'слово', 'слова', 'слов')}. Его труднее удержать в голове во время выполнения. Подумайте, можно ли сократить или разделить его.`,
      strength: 'consider',
    })
  } else {
    const { parentheses, clauses } = detailParts(text)
    if (parentheses >= 2 || clauses >= 4) {
      hints.push({
        ruleId: 'many-details',
        start: trimmedStart,
        end: trimmedEnd,
        quote: excerpt(text),
        message: 'В действии много уточнений. Главное может потеряться. Проверьте, все ли они нужны здесь.',
        strength: 'notice',
      })
    }
  }
  return hints
}

/** Ключ скрытия: правило, текст шага (как он будет опубликован) и фрагмент. */
export function clarityKey(ruleId: ClarityRuleId, text: string, quote: string): string {
  return fnv1a64(`${ruleId}\u0000${normalizeText(text).toLowerCase()}\u0000${normalizeText(quote).toLowerCase()}`)
}

/** Подсказки для одного шага, по порядку в тексте. Текст не меняется. */
export function analyzeStep(stepId: string, text: string): ClarityHint[] {
  if (text.trim() === '') return []
  // Строчные буквы и «е» вместо «ё» — длина строки не меняется, позиции совпадают с исходным текстом.
  const lower = text.toLowerCase().replace(/ё/g, 'е')
  const raw = [...lexiconHints(text, lower), ...complexityHints(text, lower)]
  raw.sort((a, b) => a.start - b.start || a.end - b.end)
  return raw.map((hint) => ({
    ...hint,
    key: clarityKey(hint.ruleId, text, hint.quote),
    category: RULE_CATEGORY[hint.ruleId],
    stepId,
  }))
}

export type StepClarity = { stepId: string; index: number; hints: ClarityHint[] }

/** Подсказки по всем шагам; шаги без подсказок не включаются. */
export function analyzeSteps(
  steps: ReadonlyArray<{ stepId: string; text: string }>,
  dismissed: ReadonlySet<string> = new Set(),
): StepClarity[] {
  const result: StepClarity[] = []
  steps.forEach((step, index) => {
    const hints = analyzeStep(step.stepId, step.text).filter((hint) => !dismissed.has(hint.key))
    if (hints.length > 0) result.push({ stepId: step.stepId, index, hints })
  })
  return result
}

export function countHints(groups: ReadonlyArray<StepClarity>): number {
  return groups.reduce((sum, group) => sum + group.hints.length, 0)
}

function plural(n: number, one: string, few: string, many: string): string {
  const mod10 = n % 10
  const mod100 = n % 100
  if (mod10 === 1 && mod100 !== 11) return one
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few
  return many
}

/** Короткий чек-лист хорошей инструкции — справка, а не обязательная форма. */
export const GOOD_INSTRUCTION_CHECKLIST = [
  'Одно действие — одна понятная операция.',
  'Используются конкретные слова, а не «аккуратно» или «как обычно».',
  'Количество и размер указаны там, где это важно.',
  'Не предполагаются неочевидные знания.',
  'Действия идут в том порядке, в котором их выполняют.',
  'Инструкция проверена на практике — подсказки этого не заменяют.',
] as const
