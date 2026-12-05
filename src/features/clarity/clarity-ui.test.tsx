import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { stickyTopFor } from '../../components/layout/stickyTop'
import { analyzeStep, analyzeSteps, countHints } from '../../domain/clarity'
import type { DraftStep } from '../../domain/types'
import { ClarityPanel } from './ClarityPanel'
import { claritySummary, hintsLabel } from './format'
import { StepClarityHints } from './StepClarityHints'
import { useClarity, type ClarityState } from './useClarity'

afterEach(cleanup)
beforeEach(() => window.localStorage.clear())

function stateFor(steps: Array<{ stepId: string; text: string }>): ClarityState {
  const groups = analyzeSteps(steps)
  return {
    groups,
    byStep: new Map(groups.map((g) => [g.stepId, g.hints])),
    count: countHints(groups),
    hiddenKeys: [],
    hasText: steps.some((s) => s.text.trim() !== ''),
    dismiss: vi.fn(),
    restoreHidden: vi.fn(),
  }
}

describe('сводка подсказок по формулировкам', () => {
  it('без подсказок — «замечаний по известным правилам нет» и оговорка, что это не гарантия', () => {
    const text = claritySummary(stateFor([{ stepId: 'a', text: 'Налейте 200 мл воды в чайник.' }]))
    expect(text).toMatch(/^Замечаний по известным правилам нет\./)
    expect(text).toContain('не гарантирует, что инструкция понятна')
    expect(text).not.toMatch(/Подсказок нет/)
  })

  it('пустые действия и найденные места', () => {
    expect(claritySummary(stateFor([{ stepId: 'a', text: '  ' }]))).toBe('Подсказки появятся, когда в действиях будет текст.')
    expect(claritySummary(stateFor([{ stepId: 'a', text: 'Положите немного соли.' }]))).toBe(
      '1 место стоит перечитать: в 1 действии. Подсказки — под этими действиями.',
    )
  })

  it('склонение числа подсказок', () => {
    expect([1, 2, 5, 11, 21, 22].map(hintsLabel)).toEqual([
      '1 подсказка',
      '2 подсказки',
      '5 подсказок',
      '11 подсказок',
      '21 подсказка',
      '22 подсказки',
    ])
  })
})

describe('закреплённая панель публикации без своей прокрутки', () => {
  it('помещается — отступ сверху; выше окна — низ остаётся в окне', () => {
    expect(stickyTopFor(400, 900)).toBe(24)
    expect(stickyTopFor(1000, 900)).toBe(-124)
  })
})

describe('подсказки под действием', () => {
  const text = 'Аккуратно возьмите миску и быстро добавьте немного йогурта.'
  const hints = analyzeStep('s1', text)

  it('свёрнуты в одну строку; раскрываются по кнопке с aria-expanded', () => {
    const onOpenChange = vi.fn()
    const { rerender } = render(
      <StepClarityHints stepId="s1" number={4} hints={hints} open={false} onOpenChange={onOpenChange} onSelect={vi.fn()} onDismiss={vi.fn()} />,
    )
    const toggle = screen.getByRole('button', { name: /4 подсказки\s*по формулировкам в действии 4/ })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(toggle.textContent).toContain('«Аккуратно», «возьмите … добавьте» …')
    expect(screen.queryByRole('list')).toBeNull()
    fireEvent.click(toggle)
    expect(onOpenChange).toHaveBeenCalledWith(true)

    rerender(
      <StepClarityHints stepId="s1" number={4} hints={hints} open onOpenChange={onOpenChange} onSelect={vi.fn()} onDismiss={vi.fn()} />,
    )
    const list = screen.getByRole('list', { name: 'Подсказки к действию 4' })
    expect(within(list).getAllByRole('listitem')).toHaveLength(4)
    expect(list.textContent).toContain('Похоже, здесь два действия')
  })

  it('«Выделить в тексте» и «Понятно» только сообщают о выборе; последняя подсказка — `last`', () => {
    const onSelect = vi.fn()
    const onDismiss = vi.fn()
    const one = analyzeStep('s2', 'Положите немного соли.')
    render(<StepClarityHints stepId="s2" number={2} hints={one} open onOpenChange={vi.fn()} onSelect={onSelect} onDismiss={onDismiss} />)
    fireEvent.click(screen.getByRole('button', { name: 'Выделить в тексте действия 2: «немного»' }))
    expect(onSelect).toHaveBeenCalledWith(one[0])
    fireEvent.click(screen.getByRole('button', { name: 'Понятно, скрыть подсказку «немного» в действии 2' }))
    expect(onDismiss).toHaveBeenCalledWith(one[0], true)
  })

  it('без подсказок ничего не выводит', () => {
    const { container } = render(
      <StepClarityHints stepId="s" number={1} hints={[]} open onOpenChange={vi.fn()} onSelect={vi.fn()} onDismiss={vi.fn()} />,
    )
    expect(container.innerHTML).toBe('')
  })
})

describe('боковая панель', () => {
  const steps = [
    { stepId: 'a', text: 'Очистите банан.' },
    { stepId: 'b', text: 'Разделите банан на небольшие кусочки.' },
  ]

  it('называется «Подсказки по формулировкам», свёрнута; список — переходы к действиям', () => {
    const onGoTo = vi.fn()
    const onExpandedChange = vi.fn()
    const state = stateFor(steps)
    const ref = { current: null }
    const { rerender } = render(
      <ClarityPanel clarity={state} expanded={false} onExpandedChange={onExpandedChange} onGoTo={onGoTo} headingRef={ref} />,
    )
    expect(screen.getByRole('heading', { name: 'Подсказки по формулировкам' })).toBeTruthy()
    expect(screen.queryByText('Чек-лист хорошей инструкции')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Показать все подсказки' }))
    expect(onExpandedChange).toHaveBeenCalledWith(true)

    rerender(<ClarityPanel clarity={state} expanded onExpandedChange={onExpandedChange} onGoTo={onGoTo} headingRef={ref} />)
    expect(screen.getByRole('button', { name: 'Свернуть' }).getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText(/Смысл текста алгоритм не понимает/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Перейти к действию 2: «небольшие»' }))
    expect(onGoTo).toHaveBeenCalledWith(state.groups[0]!.hints[0], 2)
  })

  it('без подсказок — честная сводка и кнопка «Как работает проверка»', () => {
    const state = stateFor([{ stepId: 'a', text: 'Включите чайник.' }])
    render(<ClarityPanel clarity={state} expanded={false} onExpandedChange={vi.fn()} onGoTo={vi.fn()} headingRef={{ current: null }} />)
    expect(screen.getByText(/^Замечаний по известным правилам нет/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Как работает проверка' }).getAttribute('aria-expanded')).toBe('false')
  })
})

/** Поле действия + проверка, как в редакторе: подсказки следуют за вводом, текст не меняется. */
function Harness() {
  const [steps, setSteps] = useState<DraftStep[]>([{ stepId: 'a', text: '' }])
  const clarity = useClarity(steps)
  const step = steps[0]!
  return (
    <>
      <textarea aria-label="Действие 1" value={step.text} onChange={(e) => setSteps([{ stepId: 'a', text: e.target.value }])} />
      <p data-testid="summary">{claritySummary(clarity)}</p>
      <StepClarityHints
        stepId="a"
        number={1}
        hints={clarity.byStep.get('a') ?? []}
        open
        onOpenChange={() => {}}
        onSelect={() => {}}
        onDismiss={(hint) => clarity.dismiss(hint.key)}
      />
    </>
  )
}

describe('обновление при вводе', () => {
  it('подсказки появляются и исчезают вслед за текстом; текст поля не меняется', async () => {
    render(<Harness />)
    const field = screen.getByRole('textbox', { name: 'Действие 1' }) as HTMLTextAreaElement
    const summary = screen.getByTestId('summary')
    expect(summary.textContent).toBe('Подсказки появятся, когда в действиях будет текст.')

    await act(async () => fireEvent.change(field, { target: { value: 'Добавьте немного соли.' } }))
    expect(await screen.findByRole('list', { name: 'Подсказки к действию 1' })).toBeTruthy()
    expect(summary.textContent).toMatch(/^1 место стоит перечитать/)
    expect(field.value).toBe('Добавьте немного соли.')

    await act(async () => fireEvent.change(field, { target: { value: 'Добавьте 1 чайную ложку соли.' } }))
    expect(summary.textContent).toMatch(/^Замечаний по известным правилам нет/)
    expect(screen.queryByRole('list')).toBeNull()
    expect(field.value).toBe('Добавьте 1 чайную ложку соли.')

    // «Понятно» скрывает подсказку, но тоже не трогает текст.
    await act(async () => fireEvent.change(field, { target: { value: 'Добавьте немного соли.' } }))
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /^Понятно/ })))
    expect(field.value).toBe('Добавьте немного соли.')
    expect(screen.queryByRole('list')).toBeNull()
  })
})
