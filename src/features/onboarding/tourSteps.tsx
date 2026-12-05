import type { ReactNode } from 'react'
import { paths } from '../../app/router'
import { compareVersions } from '../../domain/compare'
import { isDifficulty, outcomeLabel, type TrialSession } from '../../domain/trial'
import type { Instruction, InstructionVersion } from '../../domain/types'
import type { LibrarySnapshot } from '../../db/repository'

/** Шаг примера, на котором строится рассказ: в версии 1 он вызывал затруднения у всех. */
export const TOUR_STEP_NUMBER = 3

/** Данные вымышленного примера, нужные знакомству. Всё читается из базы, ничего не записывается. */
export type TourData = {
  instruction: Instruction
  v1: Readonly<InstructionVersion>
  v2: Readonly<InstructionVersion>
  /** Шаг, о котором рассказ (id записи, одинаковый в версиях 1 и 2). */
  stepId: string
  /** Завершённое испытание версии 1 с затруднением на шаге 3 — показывается только для чтения. */
  trialId: string | null
  /** Что наставник отметил на шаге в этом испытании: «С подсказкой», «С помощью»… */
  trialOutcome: string | null
  textV1: string
  textV2: string
  /** В версии 2 к шагу добавлено изображение (в примере, созданном старой версией приложения, его нет). */
  imageV2: boolean
  /** Сколько затруднений на шаге 3 в завершённых испытаниях: [затруднения, проверки]. */
  counts: { v1: [number, number]; v2: [number, number] } | null
  /**
   * В примере есть всё, о чём рассказывают этапы: испытание версии 1 с затруднением на шаге 3
   * и испытания обеих версий. Нет — испытания удалены или пример загружен старой версией приложения.
   */
  complete: boolean
}

export function tourDataOf(snapshot: LibrarySnapshot | null): TourData | null {
  if (!snapshot) return null
  const instruction = snapshot.instructions.find((i) => i.origin === 'demo')
  if (!instruction) return null
  const versions = snapshot.versions.filter((v) => v.instructionId === instruction.id).sort((a, b) => a.number - b.number)
  const v1 = versions.find((v) => v.number === 1)
  const v2 = versions.find((v) => v.number === 2)
  const step1 = v1?.steps[TOUR_STEP_NUMBER - 1]
  const step2 = v2?.steps.find((s) => s.stepId === step1?.stepId)
  if (!v1 || !v2 || !step1 || !step2) return null
  const finished = snapshot.sessions.filter(
    (s): s is TrialSession => s.instructionId === instruction.id && s.status === 'finished' && !snapshot.corruptSessionIds.has(s.id),
  )
  const trial = finished.find(
    (s) =>
      s.instructionVersionId === v1.id &&
      s.observations.some((o) => o.stepId === step1.stepId && isDifficulty(o.outcome) && o.note.trim() !== ''),
  )
  const observed = trial?.observations.find((o) => o.stepId === step1.stepId)
  const row = compareVersions(v1, v2, finished).rows.find((r) => r.stepId === step1.stepId)
  const counts: TourData['counts'] =
    row?.from && row.to ? { v1: [row.from.difficulty, row.from.tested], v2: [row.to.difficulty, row.to.tested] } : null
  return {
    instruction,
    v1,
    v2,
    stepId: step1.stepId,
    trialId: trial?.id ?? null,
    trialOutcome: observed?.outcome ? outcomeLabel(observed.outcome) : null,
    textV1: step1.text,
    textV2: step2.text,
    imageV2: Boolean(step2.image),
    counts,
    complete: trial !== undefined && counts !== null && counts.v1[0] > 0 && counts.v2[1] > 0,
  }
}

export type TourStep = {
  /** Устойчивое имя этапа (для тестов и аналитики не используется — только для ключей). */
  id: string
  title: string
  /** Экран этапа: реальная страница приложения с вымышленными данными примера. */
  href: (data: TourData) => string
  /**
   * Что подсвечивается: селекторы по атрибутам `data-tour` и id записей примера — не по классам
   * оформления и не по видимому тексту. Несколько — в порядке предпочтения (берётся первый видимый).
   * null — у этапа нет отдельного элемента.
   */
  target: (data: TourData) => string | ReadonlyArray<string> | null
  body: (data: TourData) => ReactNode
}

const quote = (text: string) => `«${text.replace(/[.!]$/, '')}»`
const versionStep = (d: TourData) => `[data-tour="version-step"][data-step-id="${d.stepId}"]`
const issueCard = (d: TourData) =>
  `[data-tour="issue-card"][data-version-id="${d.v1.id}"][data-step-id="${d.stepId}"]`

export const TOUR_STEPS: ReadonlyArray<TourStep> = [
  {
    id: 'original-step',
    title: 'Почему это действие непонятно?',
    href: (d) => paths.instruction(d.instruction.id, 1),
    target: versionStep,
    body: (d) => (
      <>
        <p>
          {quote(d.textV1)} звучит просто. Но не сказано, какого размера должны быть кусочки и чем их резать.
        </p>
        <p>Испытание проверяет понятность формулировки, а не способности человека.</p>
      </>
    ),
  },
  {
    id: 'trial-observation',
    title: 'Как наставник отмечает затруднение',
    href: (d) => (d.trialId ? paths.trial(d.trialId) : paths.trials(d.instruction.id)),
    target: (d) => (d.trialId ? `[data-tour="trial-observation"][data-step-id="${d.stepId}"]` : null),
    body: (d) => (
      <>
        <p>
          Это итоги завершённого вымышленного испытания версии 1. После каждого действия наставник выбирает, как оно
          прошло{d.trialOutcome ? <>, здесь — «{d.trialOutcome}»</> : null}. Причину и заметку можно добавить по желанию.
        </p>
        <p>Итоги открыты только для чтения: пример не меняется.</p>
      </>
    ),
  },
  {
    id: 'issue-card',
    title: 'Затруднение повторяется',
    href: (d) => paths.issues(d.instruction.id),
    // Карточка шага целиком выше экрана (в ней все заметки) — подсвечивается её сводка: шаг и «N из M».
    target: (d) => [`${issueCard(d)} [data-tour="issue-evidence"]`, issueCard(d)],
    body: (d) => (
      <p>
        {d.counts
          ? `В версии 1 затруднение с этим действием было в ${d.counts.v1[0]} из ${d.counts.v1[1]} испытаний. `
          : 'Замечания собираются из завершённых испытаний. '}
        Если разные люди затрудняются в одном месте, возможно, неоднозначна формулировка. Это не оценка людей.
      </p>
    ),
  },
  {
    id: 'issue-task',
    title: 'Задача редактору',
    href: (d) => paths.issues(d.instruction.id),
    target: (d) => `${issueCard(d)} [data-tour="issue-task"]`,
    body: () => (
      <p>
        Редактор записывает, что уточнить. Задача хранит ссылки на наблюдения и своё состояние. Кнопка «Внести правку»
        открывает черновик следующей версии сразу на этом действии.
      </p>
    ),
  },
  {
    id: 'updated-step',
    title: 'Формулировка уточнена',
    href: (d) => paths.instruction(d.instruction.id, 2),
    target: versionStep,
    body: (d) => (
      <>
        <p>
          В версии 2 действие звучит так: {quote(d.textV2)}.
          {d.imageV2 && ' К нему добавлено изображение: кружочки нужной толщины.'}
        </p>
        <p>Версия 1 не изменилась: испытания по ней привязаны к прежнему тексту.</p>
      </>
    ),
  },
  {
    id: 'comparison-step',
    title: 'Что показала повторная проверка',
    href: (d) => paths.compare(d.instruction.id, 1, 2),
    target: (d) => `[data-tour="comparison-step"][data-step-id="${d.stepId}"]`,
    body: (d) => (
      <>
        <p>
          В версии 1 формулировка была менее конкретной. После испытания редактор уточнил действие
          {d.imageV2 ? ' и добавил изображение' : ''}. Версия 1 и её наблюдения остались прежними.
        </p>
        <p>
          {d.counts &&
            `Затруднение: в версии 1 — в ${d.counts.v1[0]} из ${d.counts.v1[1]} проверок, в версии 2 — в ${d.counts.v2[0]} из ${d.counts.v2[1]}. `}
          Испытания вымышленные: это наблюдения, а не доказательство.
        </p>
      </>
    ),
  },
  {
    id: 'create-instruction',
    title: 'Ваша очередь',
    href: () => paths.library(),
    // Сначала крупная кнопка на странице, на узком экране без неё — кнопка в шапке.
    target: () => ['main [data-tour="create-instruction"]', '[data-tour="create-instruction"]'],
    body: () => (
      <p>
        Создайте свою инструкцию, опубликуйте версию и проведите испытание: на этом устройстве или передав файл
        наставнику. Пример останется в библиотеке.
      </p>
    ),
  },
]
