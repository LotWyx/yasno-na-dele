import { useMemo } from 'react'
import { buildProblemCards } from '../../domain/issues'
import { summarize, type InstructionSummary } from '../../domain/summary'
import type { TrialSession } from '../../domain/trial'
import { useLibrary } from '../../stores/libraryStore'

export type InstructionSection = 'overview' | 'trials' | 'issues' | 'compare' | 'export'

/** Сводка по инструкции для заголовка и вкладок: считается один раз из снимка библиотеки. */
export type InstructionContext = {
  summary: InstructionSummary
  sessions: TrialSession[]
  finished: number
  running: TrialSession | undefined
  problemSteps: number
  openTasks: number
}

export function useInstructionContext(id: string): InstructionContext | null {
  const snapshot = useLibrary((s) => s.snapshot)
  return useMemo(() => {
    const instruction = snapshot?.instructions.find((i) => i.id === id)
    if (!snapshot || !instruction) return null
    const summary = summarize(instruction, snapshot.versions, snapshot.drafts, snapshot.tamperedVersionIds, snapshot.mediaMissingVersionIds)
    const sessions = snapshot.sessions.filter((s) => s.instructionId === id)
    const healthy = sessions.filter((s) => !snapshot.corruptSessionIds.has(s.id))
    const cards = buildProblemCards(
      summary.versions,
      sessions,
      snapshot.issues.filter((i) => i.instructionId === id),
      snapshot.corruptSessionIds,
    )
    return {
      summary,
      sessions,
      finished: healthy.filter((s) => s.status === 'finished').length,
      running: healthy.find((s) => s.status === 'in_progress' && s.instructionVersionId === summary.latest?.id),
      problemSteps: cards.length,
      openTasks: cards.filter((c) => c.issue && c.issue.status !== 'fixed').length,
    }
  }, [snapshot, id])
}

