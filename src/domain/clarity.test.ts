import { describe, expect, it } from 'vitest'
import { analyzeStep, analyzeSteps, clarityKey, countHints, type ClarityRuleId } from './clarity'

const rules = (text: string) => analyzeStep('s', text).map((h) => h.ruleId)
const quotes = (text: string, ruleId?: ClarityRuleId) =>
  analyzeStep('s', text)
    .filter((h) => !ruleId || h.ruleId === ruleId)
    .map((h) => h.quote)

describe('проверка ясности: неопределённые слова', () => {
  it('пример из ТЗ: «небольшие кусочки» — размер', () => {
    const [hint] = analyzeStep('s', 'Разделите банан на небольшие кусочки.')
    expect(hint).toMatchObject({ ruleId: 'vague-size', category: 'size', quote: 'небольшие', start: 19, end: 28 })
    expect(hint!.message).toContain('Если он важен для действия')
  })

  it('пример из ТЗ: аккуратно, быстро, немного и два действия', () => {
    const text = 'Аккуратно возьмите миску и быстро добавьте немного йогурта.'
    const found = rules(text)
    expect(found).toEqual(['vague-manner', 'several-actions', 'vague-manner', 'vague-quantity'])
    expect(quotes(text)).toEqual(['Аккуратно', 'возьмите … добавьте', 'быстро', 'немного'])
  })

  it('находит словоформы и не зависит от регистра и «ё»', () => {
    for (const text of [
      'Положите небольшой кусок.',
      'Возьмите небольшую миску.',
      'Выложите небольшими порциями.',
      'НЕБОЛЬШОЕ блюдце поставьте ближе.',
      'Нарежьте мелко.',
      'Нарежьте тонкими ломтиками.',
      'Нарежьте крупно.',
    ]) {
      expect(rules(text), text).toContain('vague-size')
    }
    expect(rules('Добавьте чуть-чуть соли.')).toEqual(['vague-quantity'])
    expect(quotes('Добавьте чуть-чуть соли.')).toEqual(['чуть-чуть'])
    expect(rules('Посолите по вкусу.')).toEqual(['vague-quantity'])
    expect(rules('Положите несколько ягод.')).toEqual(['vague-quantity'])
    expect(rules('Сделайте всё необходимое.')).toEqual(['missing-context'])
    expect(rules('Сделайте все необходимое.')).toEqual(['missing-context'])
  })

  it('не находит слово внутри другого слова', () => {
    expect(rules('Посчитайте немногочисленные ягоды.')).toEqual([])
    expect(rules('Высыпьте быстрорастворимый кофе в чашку.')).toEqual([])
    expect(rules('Возьмите тонкостенный стакан.')).toEqual([])
    expect(rules('Поставьте кастрюлю на плиту.')).toEqual([])
    expect(rules('Добавьте недостаточно — нельзя.')).not.toContain('vague-quantity')
  })

  it('длинная формулировка важнее короткой: «небольшое количество» — одна подсказка про количество', () => {
    const hints = analyzeStep('s', 'Добавьте небольшое количество молока.')
    expect(hints.map((h) => [h.ruleId, h.quote])).toEqual([['vague-quantity', 'небольшое количество']])
  })

  it('«рядом с …» уже называет ориентир', () => {
    expect(rules('Поставьте миску рядом с плитой.')).toEqual([])
    expect(rules('Поставьте миску рядом.')).toEqual(['vague-place'])
  })

  it('«немедленно» — понятный критерий, а не расплывчатый способ', () => {
    expect(rules('Немедленно снимите кастрюлю с огня.')).toEqual([])
    expect(rules('Перемешайте быстро.')).toEqual(['vague-manner'])
  })

  it('«мелкая тарелка» и «крупная соль» — названия предметов, а не размер', () => {
    expect(rules('Возьмите мелкую тарелку.')).toEqual([])
    expect(rules('Посыпьте крупной солью.')).toEqual([])
  })

  it('короткие конкретные шаги без подсказок', () => {
    for (const text of [
      'Поставьте пустую миску на стол.',
      'Очистите банан.',
      'Налейте 200 мл воды в чайник.',
      'Положите 2 столовые ложки йогурта в миску.',
      'Нарежьте банан кружками толщиной с монету.',
      'Выключите плиту.',
    ]) {
      expect(analyzeStep('s', text), text).toEqual([])
    }
  })

  it('слова, которые могут потребовать пояснения, — только «на заметку»', () => {
    const [hint] = analyzeStep('s', 'Доведите до нужной консистенции.')
    expect(hint).toMatchObject({ ruleId: 'term', strength: 'notice', quote: 'консистенции' })
    expect(hint!.message).not.toMatch(/непонятн|ошибк/i)
  })

  it('отсылки к отсутствующему контексту', () => {
    expect(rules('Сделайте как показано.')).toEqual(['missing-context'])
    expect(rules('Повторите предыдущие действия.')).toEqual(['missing-context'])
    expect(rules('Подготовьте всё необходимое.')).toEqual(['missing-context'])
  })
})

describe('проверка ясности: сложные шаги', () => {
  it('одно действие с условием — не «несколько действий»', () => {
    expect(rules('Перемешивайте, пока не исчезнут комочки.')).toEqual([])
    expect(rules('Если увидите пузыри, выключите плиту.')).not.toContain('several-actions')
    expect(rules('Возьмите нож, не трогайте лезвие.')).not.toContain('several-actions')
    expect(rules('Поставьте кастрюлю на плите.')).not.toContain('several-actions')
  })

  it('«на сайте» — существительное, а не второе действие', () => {
    expect(rules('Зарегистрируйтесь на сайте.')).toEqual([])
  })

  it('эвристика не утверждает, а предполагает: «Похоже, здесь …»', () => {
    const [actions] = analyzeStep('s', 'Налейте воду в чайник и включите его.')
    expect(actions!.message.startsWith('Похоже, здесь два действия')).toBe(true)
    const conditions = analyzeStep('s', 'Если тесто липнет, добавьте муки, а когда оно станет гладким, накройте его.').find(
      (h) => h.ruleId === 'several-conditions',
    )
    expect(conditions!.message.startsWith('Похоже,')).toBe(true)
  })

  it('несколько действий: два — на заметку, три — стоит перечитать', () => {
    const two = analyzeStep('s', 'Налейте воду в чайник и включите его.').find((h) => h.ruleId === 'several-actions')
    expect(two?.strength).toBe('notice')
    const three = analyzeStep('s', 'Возьмите миску, положите банан и добавьте йогурт.').find(
      (h) => h.ruleId === 'several-actions',
    )
    expect(three?.strength).toBe('consider')
    expect(three?.message).toContain('три действия')
  })

  it('несколько условий', () => {
    expect(rules('Если тесто липнет, добавьте муки, а когда оно станет гладким, накройте его.')).toContain(
      'several-conditions',
    )
  })

  it('длинный шаг', () => {
    const text =
      'Возьмите большую миску, которая стоит на верхней полке шкафа рядом с холодильником, протрите её сухим полотенцем изнутри и снаружи и поставьте на середину стола так, чтобы до неё было удобно дотянуться.'
    const long = analyzeStep('s', text).find((h) => h.ruleId === 'long-step')
    expect(long).toBeDefined()
    expect(long!.start).toBe(0)
    expect(long!.end).toBe(text.length)
    expect(long!.quote.endsWith('…')).toBe(true)
  })

  it('много уточнений в скобках', () => {
    expect(rules('Возьмите миску (стеклянную) и ложку (чайную).')).toContain('many-details')
  })

  it('несколько подсказок в одном шаге идут по порядку текста, позиции совпадают с исходным текстом', () => {
    const text = '  Немного  подождите, затем тщательно перемешайте.'
    const hints = analyzeStep('s', text)
    for (const hint of hints) {
      if (hint.ruleId !== 'several-actions') expect(text.slice(hint.start, hint.end)).toBe(hint.quote)
    }
    expect(hints.map((h) => h.start)).toEqual([...hints.map((h) => h.start)].sort((a, b) => a - b))
  })
})

describe('проверка ясности: ключи и шаги', () => {
  it('ключ зависит от формулировки: изменение текста шага — новая подсказка', () => {
    const before = analyzeStep('s', 'Положите немного соли.')[0]!
    const same = analyzeStep('other', '  Положите   немного соли. ')[0]!
    const after = analyzeStep('s', 'Положите немного сахара.')[0]!
    expect(same.key).toBe(before.key)
    expect(after.key).not.toBe(before.key)
    expect(clarityKey('vague-quantity', 'Положите немного соли.', 'немного')).toBe(before.key)
  })

  it('скрытые подсказки не показываются; шаги без подсказок не включаются', () => {
    const steps = [
      { stepId: 'a', text: 'Очистите банан.' },
      { stepId: 'b', text: 'Разделите банан на небольшие кусочки.' },
      { stepId: 'c', text: 'Положите немного йогурта.' },
    ]
    const all = analyzeSteps(steps)
    expect(all.map((g) => [g.stepId, g.index])).toEqual([
      ['b', 1],
      ['c', 2],
    ])
    expect(countHints(all)).toBe(2)
    const hidden = new Set([all[0]!.hints[0]!.key])
    expect(analyzeSteps(steps, hidden).map((g) => g.stepId)).toEqual(['c'])
  })

  it('не меняет входные данные', () => {
    const steps = Object.freeze([Object.freeze({ stepId: 'a', text: 'Положите немного соли.' })])
    expect(() => analyzeSteps(steps)).not.toThrow()
    expect(steps[0]!.text).toBe('Положите немного соли.')
  })

  it('детерминированность: тот же текст — те же подсказки (анализ при каждом вводе даёт стабильный результат)', () => {
    const text = 'Аккуратно возьмите миску и быстро добавьте немного йогурта.'
    expect(analyzeStep('s', text)).toEqual(analyzeStep('s', text))
    // Пересчёт после правки: добавленное слово находится, удалённое — исчезает.
    expect(quotes('Очистите банан.')).toEqual([])
    expect(quotes('Очистите банан как обычно.')).toEqual(['как обычно'])
    expect(quotes('Очистите банан ножом.')).toEqual([])
  })

  it('ни одно сообщение не обещает понимания смысла и не называет текст ошибкой', () => {
    const text =
      'Аккуратно возьмите небольшую миску, положите в неё немного йогурта, затем тщательно перемешайте и, если нужно, добавьте по вкусу чуть-чуть мёда, когда масса станет однородной, как показано.'
    for (const hint of analyzeStep('s', text)) {
      expect(hint.message, hint.ruleId).not.toMatch(/ошибк|неправильн|непонятн|понял|смысл/i)
    }
  })

  it('пустой шаг — без подсказок', () => {
    expect(analyzeStep('s', '   ')).toEqual([])
  })

  it('30 длинных шагов анализируются быстро', () => {
    const text =
      'Аккуратно возьмите небольшую миску, положите в неё немного йогурта, затем тщательно перемешайте и, если нужно, добавьте по вкусу чуть-чуть мёда, когда масса станет однородной.'
    const steps = Array.from({ length: 30 }, (_, i) => ({ stepId: `s${i}`, text: `${text} ${i}` }))
    analyzeSteps(steps)
    // Лучший из 10 прогонов: тесты идут параллельно, и среднее зависит от загрузки процессора соседями.
    let best = Infinity
    for (let round = 0; round < 10; round += 1) {
      const started = performance.now()
      analyzeSteps(steps)
      best = Math.min(best, performance.now() - started)
    }
    expect(best).toBeLessThan(25)
  })
})
