import { create } from 'zustand'
import {
  AntiSpoofMonitor,
  type AntiSpoofFlag,
  type AntiSpoofReport,
} from '../core/antiSpoof'
import {
  PRECHECK_HOLD_MS,
  PRECHECK_MAX_SIGNAL_GAP_MS,
  SESSION_CHALLENGE_TIMEOUT_MS,
} from '../core/config'
import {
  createChallengeDetector,
  generateSession,
  getChallengeTimeoutMs,
  isPrecheckSatisfied,
  type SessionChallenge,
} from '../core/challengeEngine'
import {
  isChallengeResultVerified,
  scoreSession,
  type SessionScore,
} from '../core/scoring'
import type {
  Detector,
  DetectorUpdate,
} from '../core/detectors/types'
import type {
  SpeechProvider,
  SpeechRecognitionState,
} from '../core/detectors/speech'
import type { Signals } from '../types'
import type { AttemptInput } from './db'

export type SessionStatus =
  | 'IDLE'
  | 'PRECHECK'
  | 'RUNNING'
  | 'SCORING'
  | 'DONE'
  | 'FAILED'

export interface ChallengeResultRecord {
  index: number
  challenge: SessionChallenge
  latencyMs: number
  result: DetectorUpdate
}

interface SessionState {
  sessionId: number
  sessionStartedAt: number | null
  status: SessionStatus
  challenges: SessionChallenge[]
  currentChallengeIndex: number
  challengeProgress: number
  precheckElapsedMs: number
  precheckReady: boolean
  precheckStartedAt: number | null
  precheckLastSignalAt: number | null
  challengeStartedAt: number | null
  challengeDeadlineAt: number | null
  results: ChallengeResultRecord[]
  antiSpoofFlags: AntiSpoofFlag[]
  scoringResult: SessionScore | null
  attemptSaveStatus: 'idle' | 'saving' | 'saved' | 'error'
  attemptSaveError: string | null
  failReason: string | null
  speechState: SpeechRecognitionState | null
  speechProvider: SpeechProvider
  startSession: (difficulty?: number) => void
  retrySpeechRecognition: (provider?: SpeechProvider) => void
  updateSignals: (signals: Signals) => void
  failSession: (reason: string) => void
}

let activeDetector: Detector | null = null
let challengeTimeoutId: number | null = null
let visibilityListener: (() => void) | null = null
let antiSpoofMonitor: AntiSpoofMonitor | null = null
let sessionIdSequence = 0

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function areFlagsEqual(
  first: readonly AntiSpoofFlag[],
  second: readonly AntiSpoofFlag[],
): boolean {
  return (
    first.length === second.length &&
    first.every(
      (flag, index) =>
        flag.code === second[index].code &&
        flag.severity === second[index].severity &&
        flag.message === second[index].message,
    )
  )
}

export const useSession = create<SessionState>((set, get) => {
  function persistAttempt() {
    const state = get()
    if (!state.scoringResult || state.sessionStartedAt === null) {
      set({
        attemptSaveStatus: 'error',
        attemptSaveError:
          'The attempt could not be saved because its result is incomplete.',
      })
      return
    }

    const attempt: AttemptInput = {
      startedAt: state.sessionStartedAt,
      durationMs: Math.max(0, Date.now() - state.sessionStartedAt),
      challenges: state.challenges.map((challenge, index) => {
        const result = state.results.find((entry) => entry.index === index)
        return {
          challenge,
          outcome:
            isChallengeResultVerified(challenge, result?.result)
              ? 'passed'
              : result
                ? 'failed'
                : 'not completed',
          latencyMs: result?.latencyMs ?? null,
        }
      }),
      flags: state.scoringResult.flags,
      confidence: state.scoringResult.confidence,
      breakdown: state.scoringResult.breakdown,
      verdict: state.scoringResult.verdict,
      failReason: state.scoringResult.failReason,
    }
    const sessionId = state.sessionId

    set({ attemptSaveStatus: 'saving', attemptSaveError: null })
    void import('./db')
      .then(({ db }) => db.attempts.add(attempt))
      .then(() => {
        if (get().sessionId === sessionId) {
          set({ attemptSaveStatus: 'saved', attemptSaveError: null })
        }
      })
      .catch((error: unknown) => {
        if (get().sessionId === sessionId) {
          set({
            attemptSaveStatus: 'error',
            attemptSaveError: `The attempt could not be saved locally: ${getErrorMessage(error)}`,
          })
        }
      })
  }

  function getAntiSpoofReport(): AntiSpoofReport {
    return (
      antiSpoofMonitor?.getReport() ?? {
        flags: [],
        sessionDurationMs: 0,
        faceLostDurationMs: 0,
        multiFaceDurationMs: 0,
        lowLightDurationMs: 0,
        glareDurationMs: 0,
        motionDurationMs: 0,
      }
    )
  }

  function clearChallengeTimeout() {
    if (challengeTimeoutId !== null) {
      window.clearTimeout(challengeTimeoutId)
      challengeTimeoutId = null
    }
  }

  function disposeActiveDetector() {
    const detector = activeDetector
    activeDetector = null
    detector?.dispose?.()
  }

  function removeVisibilityListener() {
    if (visibilityListener) {
      document.removeEventListener('visibilitychange', visibilityListener)
      visibilityListener = null
    }
  }

  function failSession(reason: string) {
    const state = get()
    if (
      state.status !== 'PRECHECK' &&
      state.status !== 'RUNNING' &&
      state.status !== 'SCORING'
    ) {
      return
    }

    clearChallengeTimeout()
    disposeActiveDetector()
    removeVisibilityListener()

    let results = state.results
    if (
      state.status === 'RUNNING' &&
      state.challenges[state.currentChallengeIndex] &&
      !state.results.some(
        (result) => result.index === state.currentChallengeIndex,
      )
    ) {
      const failedChallenge = state.challenges[state.currentChallengeIndex]
      const timeoutMs = failedChallenge
        ? getChallengeTimeoutMs(failedChallenge)
        : SESSION_CHALLENGE_TIMEOUT_MS
      const elapsedMs =
        state.challengeDeadlineAt === null
          ? 0
          : timeoutMs -
            Math.max(0, state.challengeDeadlineAt - Date.now())
      results = [
        ...results,
        {
          index: state.currentChallengeIndex,
          challenge: state.challenges[state.currentChallengeIndex],
          latencyMs: Math.min(
            timeoutMs,
            Math.max(0, elapsedMs),
          ),
          result: {
            done: true,
            progress: state.challengeProgress,
            passed: false,
          },
        },
      ]
    }

    const report = getAntiSpoofReport()
    const scoringResult = scoreSession(
      state.challenges,
      results,
      report,
      reason,
    )
    antiSpoofMonitor = null
    set({
      status: 'FAILED',
      results,
      antiSpoofFlags: report.flags,
      scoringResult,
      failReason: scoringResult.failReason ?? reason,
      challengeDeadlineAt: null,
      precheckReady: false,
    })
    persistAttempt()
  }

  function beginChallenge(index: number, timestamp: number) {
    const state = get()
    const challenge = state.challenges[index]

    if (!challenge) {
      clearChallengeTimeout()
      disposeActiveDetector()
      set({
        status: 'SCORING',
        challengeDeadlineAt: null,
        precheckReady: false,
      })
      const report = getAntiSpoofReport()
      const scoringResult = scoreSession(
        state.challenges,
        state.results,
        report,
      )
      removeVisibilityListener()
      antiSpoofMonitor = null
      set({
        status: scoringResult.verdict === 'PASS' ? 'DONE' : 'FAILED',
        challengeDeadlineAt: null,
        precheckReady: false,
        antiSpoofFlags: report.flags,
        scoringResult,
        failReason: scoringResult.failReason,
      })
      persistAttempt()
      return
    }

    clearChallengeTimeout()
    disposeActiveDetector()

    const challengeTimeoutMs = getChallengeTimeoutMs(challenge)
    const deadlineAt = Date.now() + challengeTimeoutMs
    set({
      status: 'RUNNING',
      currentChallengeIndex: index,
      challengeProgress: 0,
      challengeStartedAt: timestamp,
      challengeDeadlineAt: deadlineAt,
      precheckReady: false,
      speechState: null,
    })

    try {
      activeDetector = createChallengeDetector(
        challenge,
        (speechState) => {
          set({ speechState })
        },
        get().speechProvider,
      )
      challengeTimeoutId = window.setTimeout(
        () => failSession('Challenge timed out. Please try again.'),
        challengeTimeoutMs,
      )
    } catch (error) {
      failSession(`Challenge could not start: ${getErrorMessage(error)}`)
    }
  }

  function updateSignals(signals: Signals) {
    const state = get()
    if (state.status === 'PRECHECK' || state.status === 'RUNNING') {
      const flags = antiSpoofMonitor?.update(signals) ?? []
      if (!areFlagsEqual(state.antiSpoofFlags, flags)) {
        set({ antiSpoofFlags: flags })
      }
    }

    if (state.status === 'PRECHECK') {
      const currentlyReady = isPrecheckSatisfied(signals)
      if (!currentlyReady) {
        set({
          precheckElapsedMs: 0,
          precheckReady: false,
          precheckStartedAt: null,
          precheckLastSignalAt: null,
        })
        return
      }

      const previousSignalAt = state.precheckLastSignalAt
      const hasSignalGap =
        previousSignalAt !== null &&
        signals.t - previousSignalAt > PRECHECK_MAX_SIGNAL_GAP_MS
      const startedAt =
        state.precheckStartedAt === null || hasSignalGap
          ? signals.t
          : state.precheckStartedAt
      const elapsedMs = Math.max(0, signals.t - startedAt)

      if (elapsedMs >= PRECHECK_HOLD_MS) {
        set({
          precheckElapsedMs: PRECHECK_HOLD_MS,
          precheckReady: true,
          precheckStartedAt: startedAt,
          precheckLastSignalAt: signals.t,
        })
        beginChallenge(0, signals.t)
      } else {
        set({
          precheckElapsedMs: elapsedMs,
          precheckReady: true,
          precheckStartedAt: startedAt,
          precheckLastSignalAt: signals.t,
        })
      }
      return
    }

    if (state.status !== 'RUNNING') {
      return
    }

    if (
      state.challengeDeadlineAt !== null &&
      Date.now() >= state.challengeDeadlineAt
    ) {
      failSession('Challenge timed out. Please try again.')
      return
    }

    const challenge = state.challenges[state.currentChallengeIndex]
    if (!challenge || !activeDetector) {
      failSession('The active challenge is unavailable. Please try again.')
      return
    }

    let detectorUpdate: DetectorUpdate
    try {
      detectorUpdate = activeDetector.update(signals)
    } catch (error) {
      failSession(`Challenge detection failed: ${getErrorMessage(error)}`)
      return
    }

    if (state.challengeProgress !== detectorUpdate.progress) {
      set({ challengeProgress: detectorUpdate.progress })
    }
    if (!detectorUpdate.done) {
      return
    }

    clearChallengeTimeout()
    disposeActiveDetector()
    const latencyMs = Math.max(
      0,
      signals.t - (state.challengeStartedAt ?? signals.t),
    )
    const resultRecord: ChallengeResultRecord = {
      index: state.currentChallengeIndex,
      challenge,
      latencyMs,
      result: detectorUpdate,
    }
    const results = [...state.results, resultRecord]

    if (!isChallengeResultVerified(challenge, detectorUpdate)) {
      set({ results })
      failSession('A challenge was not completed.')
      return
    }

    antiSpoofMonitor?.recordChallengeCompletion(latencyMs, signals.t)
    set({
      results,
      antiSpoofFlags: antiSpoofMonitor?.getFlags() ?? [],
    })
    beginChallenge(state.currentChallengeIndex + 1, signals.t)
  }

  function retrySpeechRecognition(provider?: SpeechProvider) {
    const state = get()
    if (state.status !== 'RUNNING') return
    const challenge = state.challenges[state.currentChallengeIndex]
    if (challenge?.type !== 'READ_DIGITS') return
    if (provider) {
      set({ speechProvider: provider })
    }
    activeDetector?.retrySpeechRecognition?.(provider)
  }

  return {
    sessionId: 0,
    sessionStartedAt: null,
    status: 'IDLE',
    challenges: [],
    currentChallengeIndex: 0,
    challengeProgress: 0,
    precheckElapsedMs: 0,
    precheckReady: false,
    precheckStartedAt: null,
    precheckLastSignalAt: null,
    challengeStartedAt: null,
    challengeDeadlineAt: null,
    results: [],
    antiSpoofFlags: [],
    scoringResult: null,
    attemptSaveStatus: 'idle',
    attemptSaveError: null,
    failReason: null,
    speechState: null,
    speechProvider: 'on-device',

    startSession(difficulty) {
      const state = get()
      if (
        state.status === 'PRECHECK' ||
        state.status === 'RUNNING' ||
        state.status === 'SCORING'
      ) {
        return
      }

      clearChallengeTimeout()
      disposeActiveDetector()
      removeVisibilityListener()
      const sessionId = ++sessionIdSequence
      const sessionStartedAt = Date.now()

      try {
        const challenges = generateSession(difficulty)
        antiSpoofMonitor = new AntiSpoofMonitor()
        set({
          sessionId,
          sessionStartedAt,
          status: 'PRECHECK',
          challenges,
          currentChallengeIndex: 0,
          challengeProgress: 0,
          precheckElapsedMs: 0,
          precheckReady: false,
          precheckStartedAt: null,
          precheckLastSignalAt: null,
          challengeStartedAt: null,
          challengeDeadlineAt: null,
          results: [],
          antiSpoofFlags: [],
          scoringResult: null,
          attemptSaveStatus: 'idle',
          attemptSaveError: null,
          failReason: null,
          speechState: null,
          speechProvider: 'on-device',
        })
      } catch (error) {
        const reason = `Secure challenge generation failed: ${getErrorMessage(error)}`
        antiSpoofMonitor = new AntiSpoofMonitor()
        const scoringResult = scoreSession(
          [],
          [],
          getAntiSpoofReport(),
          reason,
        )
        antiSpoofMonitor = null
        set({
          sessionId,
          sessionStartedAt,
          status: 'FAILED',
          failReason: scoringResult.failReason,
          challenges: [],
          results: [],
          antiSpoofFlags: [],
          scoringResult,
          attemptSaveStatus: 'idle',
          attemptSaveError: null,
          speechProvider: 'on-device',
        })
        persistAttempt()
        return
      }

      visibilityListener = () => {
        if (document.visibilityState === 'hidden') {
          failSession('Verification stopped because this tab became hidden.')
        }
      }
      document.addEventListener('visibilitychange', visibilityListener)
    },

    retrySpeechRecognition,
    updateSignals,

    failSession,
  }
})
