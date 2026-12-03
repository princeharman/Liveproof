import { useEffect, useState } from 'react'
import type { AntiSpoofFlag } from '../core/antiSpoof'
import {
  getChallengeInstruction,
  type SessionChallenge,
} from '../core/challengeEngine'
import {
  isChallengeResultVerified,
  type SessionScore,
  type ScoringMetric,
} from '../core/scoring'
import type { SpeechProvider } from '../core/detectors/speech'
import { ShinyButton } from './ui/shiny-button'
import threatModelUrl from '../../docs/THREAT_MODEL.md?url&no-inline'

interface ResultCardProps {
  challenges: readonly SessionChallenge[]
  results: readonly {
    index: number
    latencyMs: number
    result: {
      passed?: boolean
      recognizedDigits?: string
      evidence?: Record<string, number>
    }
  }[]
  scoringResult: SessionScore
  speechProvider: SpeechProvider
  onRetry: () => void
}

const METRIC_LABELS: Record<ScoringMetric, string> = {
  challengeCompletion: 'Challenge completion',
  responseLatency: 'Response latency quality',
  faceContinuity: 'Face continuity',
  naturalMotion: 'Natural motion',
  environmentQuality: 'Environment quality',
}

const SCORING_METRICS: ScoringMetric[] = [
  'challengeCompletion',
  'responseLatency',
  'faceContinuity',
  'naturalMotion',
  'environmentQuality',
]

const GAUGE_RADIUS = 50
const GAUGE_CIRCUMFERENCE = 2 * Math.PI * GAUGE_RADIUS

function getFlagClassName(flag: AntiSpoofFlag): string {
  return flag.severity === 'critical' ? 'text-red-700' : 'text-amber-800'
}

export function ResultCard({
  challenges,
  results,
  scoringResult,
  speechProvider,
  onRetry,
}: ResultCardProps) {
  const isPass = scoringResult.verdict === 'PASS'
  const [hasAnimated, setHasAnimated] = useState(false)

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => setHasAnimated(true))
    return () => window.cancelAnimationFrame(frame)
  }, [scoringResult.confidence])

  const displayedConfidence = hasAnimated ? scoringResult.confidence : 0
  const gaugeOffset =
    GAUGE_CIRCUMFERENCE * (1 - displayedConfidence / 100)

  return (
    <section
      aria-label="Verification result"
      className={`result-card-enter w-full overflow-hidden rounded-3xl border bg-white shadow-xl shadow-[#0b293b]/10 ${
        isPass
          ? 'result-pass border-teal-200'
          : 'result-fail border-red-200'
      }`}
    >
      <header className="grid gap-6 bg-[#0b2638] p-5 text-white sm:p-8 md:grid-cols-[1fr_auto] md:items-center md:p-10">
        <div>
          <div
            className={`result-badge-icon inline-flex items-center gap-3 rounded-2xl border px-4 py-3 ${
              isPass
                ? 'border-teal-300/30 bg-teal-300/10 text-teal-200'
                : 'border-red-300/30 bg-red-300/10 text-red-200'
            }`}
          >
            <span
              className={`flex h-11 w-11 items-center justify-center rounded-full ${
                isPass ? 'bg-teal-300 text-[#082b34]' : 'bg-red-300 text-[#3d1118]'
              }`}
            >
              {isPass ? (
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  fill="none"
                  className="h-6 w-6"
                >
                  <path
                    d="m5 12.5 4.5 4.5L19 7"
                    stroke="currentColor"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              ) : (
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  fill="none"
                  className="h-6 w-6"
                >
                  <path
                    d="m7 7 10 10M17 7 7 17"
                    stroke="currentColor"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                  />
                </svg>
              )}
            </span>
            <span>
              <span className="block text-[11px] font-semibold uppercase tracking-[0.18em] opacity-80">
                Liveness result
              </span>
              <span className="block text-3xl font-extrabold tracking-wide sm:text-4xl">
                {scoringResult.verdict}
              </span>
            </span>
          </div>

          <h2 className="mt-5 text-xl font-bold sm:text-2xl">
            {isPass ? 'You’re verified.' : 'Verification not passed'}
          </h2>
          <p
            className={`mt-2 max-w-xl text-sm leading-6 ${
              isPass ? 'text-slate-300' : 'text-red-100'
            }`}
            role={isPass ? undefined : 'alert'}
          >
            {scoringResult.failReason ??
              'Your liveness checks were completed successfully on this device.'}
          </p>
        </div>

        <div className="flex items-center justify-start gap-4 md:justify-end">
          <div
            role="progressbar"
            aria-label="Confidence score"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={displayedConfidence}
            aria-valuetext={`${displayedConfidence.toFixed(1)} percent`}
            className="relative h-36 w-36 shrink-0 sm:h-40 sm:w-40"
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 120 120"
              className="h-full w-full -rotate-90"
            >
              <circle
                cx="60"
                cy="60"
                r={GAUGE_RADIUS}
                fill="none"
                stroke="rgba(255,255,255,0.12)"
                strokeWidth="8"
              />
              <circle
                cx="60"
                cy="60"
                r={GAUGE_RADIUS}
                fill="none"
                stroke={isPass ? '#5eead4' : '#fca5a5'}
                strokeWidth="8"
                strokeLinecap="round"
                strokeDasharray={GAUGE_CIRCUMFERENCE}
                strokeDashoffset={gaugeOffset}
                className="transition-[stroke-dashoffset] duration-1000 ease-out motion-reduce:transition-none"
              />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              <span className="font-mono text-3xl font-bold tabular-nums text-white sm:text-4xl">
                {displayedConfidence.toFixed(1)}
              </span>
              <span className="mt-0.5 text-xs font-medium text-slate-300">
                confidence
              </span>
            </div>
          </div>
        </div>
      </header>

      <div className="space-y-8 p-5 sm:p-8">
        <section aria-label="Confidence breakdown">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-teal-700">
                Score details
              </p>
              <h3 className="mt-1 text-lg font-bold text-[#102a3a]">
                Confidence breakdown
              </h3>
            </div>
            <span className="text-xs text-slate-500">
              Weighted contribution to final score
            </span>
          </div>
          <dl className="mt-5 space-y-4">
            {SCORING_METRICS.map((metric) => {
              const details = scoringResult.breakdown[metric]
              return (
                <div key={metric}>
                  <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm">
                    <dt className="font-semibold text-[#294455]">
                      {METRIC_LABELS[metric]}
                    </dt>
                    <dd className="font-mono text-xs text-slate-600 sm:text-sm">
                      {details.score}% score · {details.weight}% weight ·{' '}
                      {details.contribution}% added
                    </dd>
                  </div>
                  <div
                    role="progressbar"
                    aria-label={`${METRIC_LABELS[metric]} score`}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={details.score}
                    className="mt-2 h-2.5 overflow-hidden rounded-full bg-[#e7eff1]"
                  >
                    <div
                      className={`h-full rounded-full transition-[width] duration-700 ease-out motion-reduce:transition-none ${
                        metric === 'challengeCompletion'
                          ? 'bg-[#0d3545]'
                          : 'bg-teal-500'
                      }`}
                      style={{
                        width: `${hasAnimated ? details.score : 0}%`,
                      }}
                    />
                  </div>
                </div>
              )
            })}
          </dl>
        </section>

        <section aria-label="Challenge checklist">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-teal-700">
              Session steps
            </p>
            <h3 className="mt-1 text-lg font-bold text-[#102a3a]">
              Challenge checklist
            </h3>
          </div>
          <ul className="mt-4 grid gap-3 sm:grid-cols-2">
            {challenges.map((challenge, index) => {
              const result = results.find((entry) => entry.index === index)
              const passed = isChallengeResultVerified(
                challenge,
                result?.result,
              )

              return (
                <li
                  key={`${challenge.type}-${index}`}
                  className={`flex min-w-0 items-center gap-3 rounded-2xl border p-4 ${
                    passed
                      ? 'border-teal-100 bg-teal-50/60'
                      : result
                        ? 'border-red-100 bg-red-50/60'
                        : 'border-slate-200 bg-[#f7f9fa]'
                  }`}
                >
                  <span
                    aria-label={
                      passed
                        ? 'Passed'
                        : result
                          ? 'Failed'
                          : 'Not completed'
                    }
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-bold ${
                      passed
                        ? 'bg-teal-500 text-white'
                        : result
                          ? 'bg-red-100 text-red-700'
                          : 'bg-slate-200 text-slate-600'
                    }`}
                  >
                    {passed ? '✓' : result ? '×' : '–'}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-[#183648]">
                      {getChallengeInstruction(challenge)}
                    </span>
                    <span className="mt-1 block text-xs text-slate-500">
                      {passed
                        ? `Passed in ${((result?.latencyMs ?? 0) / 1000).toFixed(1)}s`
                        : result
                          ? 'Not completed'
                          : 'Not reached'}
                    </span>
                  </span>
                </li>
              )
            })}
          </ul>
        </section>

        {challenges.some((challenge) => challenge.type === 'READ_DIGITS') && (
          <p className="text-sm font-semibold text-[#294455]">
            Speech:{' '}
            {speechProvider === 'on-device'
              ? 'on-device (Whisper)'
              : 'browser service (not on-device)'}
          </p>
        )}

        {scoringResult.flags.length > 0 && (
          <section aria-label="Anti-spoof flags">
            <h3 className="text-lg font-bold text-[#102a3a]">
              Signals noted
            </h3>
            <ul className="mt-3 space-y-2">
              {scoringResult.flags.map((flag) => (
                <li
                  key={flag.code}
                  className={`rounded-xl px-4 py-3 text-sm ${
                    flag.severity === 'critical'
                      ? 'bg-red-50'
                      : 'bg-amber-50'
                  } ${getFlagClassName(flag)}`}
                >
                  {flag.severity === 'critical' ? 'Critical' : 'Warning'}:{' '}
                  {flag.message}
                </li>
              ))}
            </ul>
          </section>
        )}

        <div className="flex flex-col-reverse gap-3 border-t border-[#e7eff1] pt-6 sm:flex-row sm:items-center sm:justify-between">
          <div className="text-xs leading-5 text-slate-500">
            <p>Your verification result was calculated locally in this browser.</p>
            <p>
              Limitations:{' '}
              <a
                href={threatModelUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold text-teal-800 underline underline-offset-2"
              >
                review the threat model
              </a>
              .
            </p>
          </div>
          <ShinyButton
            onClick={onRetry}
          >
            Retry verification
            <svg
              aria-hidden="true"
              viewBox="0 0 20 20"
              fill="none"
              className="h-4 w-4"
            >
              <path
                d="M16.5 10a6.5 6.5 0 1 1-1.8-4.5M16.5 3.5v4h-4"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </ShinyButton>
        </div>
      </div>
    </section>
  )
}
