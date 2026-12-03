import {
  ANTI_SPOOF_TOO_FAST_MS,
  SCORING_CHALLENGE_COMPLETION_WEIGHT,
  SCORING_CONFIDENCE_THRESHOLD,
  SCORING_ENVIRONMENT_WEIGHT,
  SCORING_FACE_CONTINUITY_WEIGHT,
  SCORING_NATURAL_MOTION_WEIGHT,
  SCORING_RESPONSE_LATENCY_WEIGHT,
  SCORING_UNNATURAL_BLINK_PENALTY,
} from './config.ts'
import { getChallengeTimeoutMs } from './challengeTimeout.ts'
import type { AntiSpoofFlag, AntiSpoofReport } from './antiSpoof'
import type { SessionChallenge } from './challengeEngine'

export type ScoringMetric =
  | 'challengeCompletion'
  | 'responseLatency'
  | 'faceContinuity'
  | 'naturalMotion'
  | 'environmentQuality'

export interface ScoringBreakdownItem {
  score: number
  weight: number
  contribution: number
}

export type ScoringBreakdown = Record<ScoringMetric, ScoringBreakdownItem>

export interface ScoringChallengeResult {
  index: number
  challenge: SessionChallenge
  latencyMs: number
  result: {
    passed?: boolean
    recognizedDigits?: string
    evidence?: Record<string, number>
  }
}

export interface SessionScore {
  confidence: number
  breakdown: ScoringBreakdown
  verdict: 'PASS' | 'FAIL'
  failReason: string | null
  flags: AntiSpoofFlag[]
}

function clampScore(value: number): number {
  return Math.max(0, Math.min(100, value))
}

export function isChallengeResultVerified(
  challenge: SessionChallenge,
  result:
    | {
        passed?: boolean
        recognizedDigits?: string
        evidence?: Record<string, number>
      }
    | undefined,
): boolean {
  if (result?.passed !== true) {
    return false
  }

  if (challenge.type !== 'READ_DIGITS') {
    return true
  }

  return (
    result.recognizedDigits === challenge.targetDigits &&
    result.evidence?.speechMatchPercent === 100 &&
    result.evidence.audioEvidence === 1 &&
    result.evidence.mouthActivity === 1 &&
    result.evidence.audioVisualSync === 1
  )
}

function roundToOneDecimal(value: number): number {
  return Math.round(value * 10) / 10
}

function getLatencyQuality(
  latencyMs: number,
  challenge: SessionChallenge,
): number {
  const latency = Math.max(0, latencyMs)
  if (latency < ANTI_SPOOF_TOO_FAST_MS) {
    return clampScore((latency / ANTI_SPOOF_TOO_FAST_MS) * 100)
  }

  const timeoutMs = getChallengeTimeoutMs(challenge)
  const usableLatencyRange = timeoutMs - ANTI_SPOOF_TOO_FAST_MS
  return clampScore(
    ((timeoutMs - latency) / usableLatencyRange) * 100,
  )
}

export function scoreSession(
  challenges: readonly SessionChallenge[],
  results: readonly ScoringChallengeResult[],
  antiSpoofReport: AntiSpoofReport,
  sessionError?: string,
): SessionScore {
  const passedCount = challenges.reduce((count, _challenge, index) => {
    const result = results.find((entry) => entry.index === index)
    return count + (isChallengeResultVerified(_challenge, result?.result) ? 1 : 0)
  }, 0)
  const allChallengesPassed =
    challenges.length > 0 && passedCount === challenges.length
  const completionScore =
    challenges.length === 0 ? 0 : (passedCount / challenges.length) * 100

  // Very slow responders receive a lower latency score.
  const latencies = results.map((entry) =>
    getLatencyQuality(entry.latencyMs, entry.challenge),
  )
  const responseLatencyScore =
    latencies.length === 0
      ? 0
      : latencies.reduce((sum, score) => sum + score, 0) / latencies.length

  const sessionDurationMs = antiSpoofReport.sessionDurationMs
  const invalidFaceDurationMs =
    antiSpoofReport.faceLostDurationMs +
    antiSpoofReport.multiFaceDurationMs
  const faceContinuityScore =
    sessionDurationMs <= 0
      ? 100
      : clampScore(
          100 * (1 - invalidFaceDurationMs / sessionDurationMs),
        )
  const naturalMotionScore =
    sessionDurationMs <= 0
      ? 0
      : clampScore(
          (antiSpoofReport.motionDurationMs / sessionDurationMs) * 100 -
            (antiSpoofReport.flags.some(
              (flag) => flag.code === 'UNNATURAL_BLINK',
            )
              ? SCORING_UNNATURAL_BLINK_PENALTY
              : 0),
        )
  const environmentPenaltyMs =
    antiSpoofReport.lowLightDurationMs + antiSpoofReport.glareDurationMs
  const environmentQualityScore =
    sessionDurationMs <= 0
      ? antiSpoofReport.flags.some(
          (flag) => flag.code === 'LOW_LIGHT' || flag.code === 'GLARE',
        )
        ? 0
        : 100
      : clampScore(
          100 * (1 - environmentPenaltyMs / sessionDurationMs),
        )

  const breakdown: ScoringBreakdown = {
    challengeCompletion: {
      score: roundToOneDecimal(clampScore(completionScore)),
      weight: SCORING_CHALLENGE_COMPLETION_WEIGHT,
      contribution: 0,
    },
    responseLatency: {
      score: roundToOneDecimal(clampScore(responseLatencyScore)),
      weight: SCORING_RESPONSE_LATENCY_WEIGHT,
      contribution: 0,
    },
    faceContinuity: {
      score: roundToOneDecimal(faceContinuityScore),
      weight: SCORING_FACE_CONTINUITY_WEIGHT,
      contribution: 0,
    },
    naturalMotion: {
      score: roundToOneDecimal(naturalMotionScore),
      weight: SCORING_NATURAL_MOTION_WEIGHT,
      contribution: 0,
    },
    environmentQuality: {
      score: roundToOneDecimal(environmentQualityScore),
      weight: SCORING_ENVIRONMENT_WEIGHT,
      contribution: 0,
    },
  }

  let weightedConfidence = 0
  for (const metric of Object.values(breakdown)) {
    const contribution = (metric.score * metric.weight) / 100
    metric.contribution = roundToOneDecimal(contribution)
    weightedConfidence += contribution
  }
  const confidence = roundToOneDecimal(weightedConfidence)
  const criticalFlags = antiSpoofReport.flags.filter(
    (flag) => flag.severity === 'critical',
  )
  const verdict =
    allChallengesPassed &&
    confidence >= SCORING_CONFIDENCE_THRESHOLD &&
    criticalFlags.length === 0 &&
    !sessionError
      ? 'PASS'
      : 'FAIL'

  const reasons: string[] = []
  if (sessionError) {
    reasons.push(sessionError)
  }
  if (!allChallengesPassed) {
    reasons.push(
      `${passedCount} of ${challenges.length} challenges passed.`,
    )
  }
  if (criticalFlags.length > 0) {
    reasons.push(
      `Critical anti-spoof flags: ${criticalFlags.map((flag) => flag.message).join(' ')}`,
    )
  }
  if (confidence < SCORING_CONFIDENCE_THRESHOLD) {
    reasons.push(
      `Confidence ${confidence}% is below the ${SCORING_CONFIDENCE_THRESHOLD}% pass threshold.`,
    )
  }

  return {
    confidence,
    breakdown,
    verdict,
    failReason: reasons.length > 0 ? reasons.join(' ') : null,
    flags: antiSpoofReport.flags,
  }
}
