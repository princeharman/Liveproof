import { useCallback, useEffect, useRef, useState } from 'react'
import {
  PRECHECK_HOLD_MS,
  SESSION_CHALLENGE_TIMEOUT_MS,
} from '../core/config'
import {
  getChallengeInstruction,
  getChallengeTimeoutMs,
} from '../core/challengeEngine'
import { withBasePath } from '../core/routes'
import type { Signals } from '../types'
import { CameraView } from './CameraView'
import { ConstellationPanelEffect } from './ConstellationPanelEffect'
import { ResultCard } from './ResultCard'
import { ShinyButton } from './ui/shiny-button'
import { useSession } from '../store/useSession'

function formatCountdown(milliseconds: number, precision = 0): string {
  return Math.max(0, milliseconds / 1000).toFixed(precision)
}

export function ChallengePanel() {
  const status = useSession((state) => state.status)
  const challenges = useSession((state) => state.challenges)
  const currentChallengeIndex = useSession(
    (state) => state.currentChallengeIndex,
  )
  const challengeProgress = useSession((state) => state.challengeProgress)
  const precheckElapsedMs = useSession((state) => state.precheckElapsedMs)
  const precheckReady = useSession((state) => state.precheckReady)
  const challengeDeadlineAt = useSession((state) => state.challengeDeadlineAt)
  const results = useSession((state) => state.results)
  const antiSpoofFlags = useSession((state) => state.antiSpoofFlags)
  const scoringResult = useSession((state) => state.scoringResult)
  const attemptSaveStatus = useSession((state) => state.attemptSaveStatus)
  const attemptSaveError = useSession((state) => state.attemptSaveError)
  const speechState = useSession((state) => state.speechState)
  const speechProvider = useSession((state) => state.speechProvider)
  const startSession = useSession((state) => state.startSession)
  const retrySpeechRecognition = useSession(
    (state) => state.retrySpeechRecognition,
  )
  const updateSignals = useSession((state) => state.updateSignals)
  const failSession = useSession((state) => state.failSession)
  const [now, setNow] = useState(0)
  const [isHowItWorksOpen, setIsHowItWorksOpen] = useState(false)
  const [microphoneAccess, setMicrophoneAccess] = useState<
    'idle' | 'requesting' | 'ready' | 'error'
  >('idle')
  const [microphoneMessage, setMicrophoneMessage] = useState<string | null>(
    null,
  )
  const microphoneRequestRef = useRef(0)
  const howItWorksButtonRef = useRef<HTMLButtonElement>(null)
  const howItWorksCloseRef = useRef<HTMLButtonElement>(null)
  const howItWorksDialogRef = useRef<HTMLElement>(null)
  const isActive = status === 'PRECHECK' || status === 'RUNNING'
  const activeChallenge = challenges[currentChallengeIndex]

  useEffect(
    () => () => {
      microphoneRequestRef.current += 1
    },
    [],
  )

  useEffect(() => {
    if (!isActive) {
      return
    }

    const intervalId = window.setInterval(() => setNow(Date.now()), 100)
    return () => window.clearInterval(intervalId)
  }, [isActive])

  useEffect(
    () => () => {
      const session = useSession.getState()
      if (
        session.status === 'PRECHECK' ||
        session.status === 'RUNNING' ||
        session.status === 'SCORING'
      ) {
        session.failSession(
          'Verification was interrupted because the page was closed or changed.',
        )
      }
    },
    [],
  )

  useEffect(() => {
    if (!isHowItWorksOpen) {
      return
    }

    const previousFocus =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    howItWorksCloseRef.current?.focus()

    function handleModalKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setIsHowItWorksOpen(false)
        return
      }

      if (event.key !== 'Tab') {
        return
      }

      const focusableElements =
        howItWorksDialogRef.current?.querySelectorAll<HTMLElement>(
          'button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
        )
      if (!focusableElements?.length) {
        return
      }

      const firstElement = focusableElements[0]
      const lastElement = focusableElements[focusableElements.length - 1]
      if (event.shiftKey && document.activeElement === firstElement) {
        event.preventDefault()
        lastElement.focus()
      } else if (!event.shiftKey && document.activeElement === lastElement) {
        event.preventDefault()
        firstElement.focus()
      }
    }

    window.addEventListener('keydown', handleModalKeyDown)
    return () => {
      window.removeEventListener('keydown', handleModalKeyDown)
      document.body.style.overflow = previousOverflow
      if (previousFocus?.isConnected) {
        previousFocus.focus()
      }
    }
  }, [isHowItWorksOpen])

  const handleSignals = useCallback(
    (signals: Signals) => updateSignals(signals),
    [updateSignals],
  )
  const handleFatalError = useCallback(
    (message: string) => failSession(message),
    [failSession],
  )

  async function enableMicrophone() {
    const requestId = ++microphoneRequestRef.current
    setMicrophoneAccess('requesting')
    setMicrophoneMessage(null)

    if (!navigator.mediaDevices?.getUserMedia) {
      setMicrophoneAccess('error')
      setMicrophoneMessage(
        'Microphone access is unavailable here. Open LiveProof on localhost or HTTPS in a supported browser.',
      )
      return
    }

    let stream: MediaStream | null = null
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: false,
      })
      if (requestId !== microphoneRequestRef.current) {
        return
      }

      setMicrophoneAccess('ready')
      setMicrophoneMessage(
        'Microphone access is ready. The test stream has been stopped; audio is only requested for spoken-digit verification.',
      )
    } catch (error) {
      if (requestId !== microphoneRequestRef.current) {
        return
      }

      const errorName = error instanceof Error ? error.name : ''
      setMicrophoneAccess('error')
      setMicrophoneMessage(
        errorName === 'NotAllowedError' ||
          errorName === 'PermissionDeniedError' ||
          errorName === 'SecurityError'
          ? 'Microphone permission was denied. Allow microphone access for localhost in your browser settings, then try again.'
          : errorName === 'NotFoundError' ||
              errorName === 'DevicesNotFoundError'
            ? 'No microphone was found. Connect or enable a microphone, then try again.'
            : errorName === 'NotReadableError' ||
                errorName === 'TrackStartError'
              ? 'The microphone is busy or could not be read. Close other apps using it, then try again.'
              : `Microphone access failed: ${error instanceof Error ? error.message : String(error)}.`,
      )
    } finally {
      stream?.getTracks().forEach((track) => track.stop())
    }
  }

  const challengeTimeoutMs = activeChallenge
    ? getChallengeTimeoutMs(activeChallenge)
    : SESSION_CHALLENGE_TIMEOUT_MS
  const speechTarget =
    activeChallenge?.type === 'READ_DIGITS'
      ? activeChallenge.targetDigits.split('').join(' ')
      : ''
  const countdownMs =
    status === 'PRECHECK'
      ? PRECHECK_HOLD_MS - precheckElapsedMs
      : status === 'RUNNING' && challengeDeadlineAt !== null
        ? Math.min(challengeTimeoutMs, challengeDeadlineAt - now)
        : 0
  const countdown =
    status === 'PRECHECK'
      ? formatCountdown(countdownMs, 1)
      : formatCountdown(countdownMs)
  const progress =
    status === 'PRECHECK'
      ? Math.min(precheckElapsedMs / PRECHECK_HOLD_MS, 1)
      : challengeProgress
  const instruction =
    status === 'PRECHECK'
      ? 'Center your face in the camera'
      : activeChallenge
        ? activeChallenge.type === 'BLINK_2'
          ? `Blink twice (${Math.round(challengeProgress * 2)}/2)`
          : getChallengeInstruction(activeChallenge)
        : ''
  const ringProgress =
    status === 'PRECHECK'
      ? progress
      : status === 'RUNNING'
        ? 1 -
          Math.max(0, Math.min(countdownMs, challengeTimeoutMs)) /
            challengeTimeoutMs
        : 0

  return (
    <main className="app-page mx-auto flex min-h-[calc(100vh-64px)] w-full max-w-6xl flex-col gap-7 px-4 py-8 text-[#102a3a] sm:py-10">
      {status === 'IDLE' && (
        <section
          className="liveproof-hero relative isolate overflow-hidden rounded-[2rem] bg-[#071b2c] px-6 py-10 text-white shadow-2xl shadow-[#0b293b]/15 sm:px-10 sm:py-14 lg:px-14 lg:py-16"
        >
          <ConstellationPanelEffect />
          <div
            aria-hidden="true"
            className="absolute -right-28 -top-32 -z-10 h-96 w-96 rounded-full bg-teal-400/10 blur-3xl"
          />
          <div className="liveproof-hero__content relative z-10 grid items-center gap-8 md:grid-cols-[1.15fr_0.85fr] lg:gap-10">
            <div className="liveproof-hero__copy max-w-2xl">
              <span className="inline-flex items-center gap-2 rounded-full border border-teal-300/25 bg-teal-300/10 px-3.5 py-2 text-xs font-semibold tracking-wide text-teal-100">
                <svg
                  aria-hidden="true"
                  viewBox="0 0 20 20"
                  fill="none"
                  className="h-4 w-4"
                >
                  <path
                    d="M10 2.5 16 5v4.3c0 3.8-2.5 6.7-6 8.2-3.5-1.5-6-4.4-6-8.2V5l6-2.5Z"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinejoin="round"
                  />
                  <path
                    d="m7.5 9.8 1.7 1.7 3.5-3.7"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
                Video never leaves your device
              </span>
              <p className="liveproof-hero__eyebrow mt-8 text-xs font-semibold uppercase tracking-[0.22em] text-teal-300">
                Private, on-device verification
              </p>
              <h1 className="liveproof-hero__title mt-3 text-5xl font-bold tracking-tight sm:text-6xl">
                LiveProof
              </h1>
              <p className="liveproof-hero__tagline mt-4 text-xl font-medium text-slate-200 sm:text-2xl">
                Prove you&apos;re human. Privately.
              </p>
              <p className="liveproof-hero__description mt-5 max-w-lg text-sm leading-7 text-slate-300 sm:text-base">
                Complete a few quick liveness checks. Your camera is used only
                to verify you in this browser—frames are never uploaded.
              </p>
              <div className="liveproof-hero__actions mt-8 flex flex-wrap items-center gap-3">
                <ShinyButton className="liveproof-hero__primary-action" onClick={() => startSession()}>
                  Start verification
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 20 20"
                    fill="none"
                    className="h-5 w-5"
                  >
                    <path
                      d="M4 10h12m-5-5 5 5-5 5"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </ShinyButton>
                <ShinyButton
                  size="sm"
                  variant="primary"
                  className="liveproof-hero__secondary-action"
                  onClick={() => setIsHowItWorksOpen(true)}
                >
                  How it works
                </ShinyButton>
              </div>
              <div className="liveproof-microphone">
                <ShinyButton
                  size="sm"
                  variant="secondary"
                  className="liveproof-microphone__button"
                  onClick={() => void enableMicrophone()}
                  disabled={microphoneAccess === 'requesting'}
                >
                  {microphoneAccess === 'requesting'
                    ? 'Checking microphone...'
                    : microphoneAccess === 'ready'
                      ? 'Check microphone again'
                      : 'Enable microphone access'}
                </ShinyButton>
                <p
                  className={`liveproof-microphone__status${microphoneAccess === 'error' ? ' is-error' : microphoneAccess === 'ready' ? ' is-ready' : ''}`}
                  role={microphoneAccess === 'error' ? 'alert' : 'status'}
                  aria-live="polite"
                >
                  {microphoneMessage ??
                    'Optional. Enable access now so spoken-digit prompts can use your microphone.'}
                </p>
              </div>
              <p className="liveproof-hero__footnote mt-4 text-xs text-slate-400">
                No account required · No video upload
              </p>
            </div>

            <div
              aria-hidden="true"
              className="liveproof-visual relative mx-auto flex aspect-square w-full max-w-sm items-center justify-center"
            >
              <div className="liveproof-visual__grid absolute inset-0" />
              <div className="liveproof-visual__orbit liveproof-visual__orbit--outer absolute inset-5 rounded-full" />
              <div className="liveproof-visual__orbit liveproof-visual__orbit--middle absolute inset-12 rounded-full" />
              <div className="liveproof-visual__orbit liveproof-visual__orbit--inner absolute inset-[4.5rem] rounded-full" />
              <div className="liveproof-visual__globe relative flex h-48 w-48 items-center justify-center rounded-full border border-teal-200/20 bg-gradient-to-br from-teal-300/15 to-sky-400/5 shadow-[0_0_80px_rgba(45,212,191,0.12)]">
                <div className="liveproof-visual__globe-shine" />
                <div className="liveproof-visual__globe-lines" />
                <svg
                  viewBox="0 0 120 120"
                  fill="none"
                  className="liveproof-visual__face h-28 w-28 text-teal-200"
                >
                  <path
                    d="M60 13c-16.5 0-30 13.5-30 30v5c-5.5 3.5-9 9.5-9 16.5V87c0 5 4 9 9 9h60c5 0 9-4 9-9V64.5c0-7-3.5-13-9-16.5v-5c0-16.5-13.5-30-30-30Z"
                    stroke="currentColor"
                    strokeWidth="2"
                  />
                  <path
                    d="M45 55h.1M75 55h.1M47 74c7 6 19 6 26 0"
                    stroke="currentColor"
                    strokeWidth="3"
                    strokeLinecap="round"
                  />
                  <path
                    d="M60 13c16.5 0 30 13.5 30 30v5c5.5 3.5 9 9.5 9 16.5V87c0 5-4 9-9 9"
                    stroke="#5eead4"
                    strokeWidth="2"
                  />
                </svg>
              </div>
              <div className="liveproof-visual__status absolute bottom-7 right-0 flex items-center gap-2 rounded-2xl border border-white/10 bg-[#102b3e]/90 px-4 py-3 shadow-xl backdrop-blur">
                <span className="h-2 w-2 rounded-full bg-teal-300 shadow-[0_0_12px_rgba(94,234,212,0.8)]" />
                <span className="text-xs font-semibold text-slate-100">
                  Processed on device
                </span>
              </div>
            </div>
          </div>
        </section>
      )}

      {status === 'IDLE' && (
        <section className="liveproof-steps" aria-label="Verification overview">
          {[
            ['01', 'A fresh challenge', 'Randomized prompts keep each check unique.'],
            ['02', 'Processed locally', 'Camera signals stay inside this browser.'],
            ['03', 'A clear result', 'See your score and signals when you finish.'],
          ].map(([number, title, description]) => (
            <article className="liveproof-step" key={number}>
              <span className="liveproof-step__number">{number}</span>
              <div>
                <h2>{title}</h2>
                <p>{description}</p>
              </div>
              <span className="liveproof-step__arrow" aria-hidden="true">
                ↗
              </span>
            </article>
          ))}
        </section>
      )}

      {(status === 'PRECHECK' || status === 'RUNNING') && (
        <>
          <section
            key={`banner-${status === 'PRECHECK' ? 'precheck' : currentChallengeIndex}`}
            aria-live="polite"
            className="challenge-transition rounded-3xl bg-[#0b2638] px-5 py-6 text-white shadow-xl shadow-[#0b293b]/10 sm:px-8 sm:py-7"
          >
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-teal-300">
              {status === 'PRECHECK'
                ? 'Camera precheck'
                : `Liveness check · ${currentChallengeIndex + 1} of ${challenges.length}`}
            </p>
            <h1 className="mt-2 text-2xl font-bold tracking-tight sm:text-3xl">
              {instruction}
            </h1>
            <p className="mt-2 text-sm text-slate-300">
              {status === 'PRECHECK'
                ? 'Center your face in the guide and hold still for a moment.'
                : 'Follow the instruction before the timer runs out.'}
            </p>
          </section>

          <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.25fr)_minmax(300px,0.75fr)]">
            <CameraView
              autoStart
              onSignals={handleSignals}
              onFatalError={handleFatalError}
            />

            <section
              key={`progress-${status === 'PRECHECK' ? 'precheck' : currentChallengeIndex}`}
              className="challenge-transition w-full rounded-3xl border border-[#dce7eb] bg-white p-5 shadow-xl shadow-[#0b293b]/10 sm:p-7"
            >
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.18em] text-teal-700">
                    {status === 'PRECHECK' ? 'Get ready' : 'Verification'}
                  </p>
                  <h2 className="mt-1 text-lg font-bold text-[#102a3a]">
                    {status === 'PRECHECK'
                      ? 'Position your face'
                      : `Challenge ${currentChallengeIndex + 1}`}
                  </h2>
                </div>
                <span className="rounded-full bg-[#eef7f6] px-3 py-1.5 text-xs font-semibold text-teal-800">
                  On device
                </span>
              </div>

              <div className="mt-6 flex flex-col items-center">
                <div
                  role="progressbar"
                  aria-label={
                    status === 'PRECHECK'
                      ? 'Camera precheck timer'
                      : 'Challenge countdown'
                  }
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(ringProgress * 100)}
                  className="relative h-40 w-40"
                >
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 120 120"
                    className="h-full w-full -rotate-90"
                  >
                    <circle
                      cx="60"
                      cy="60"
                      r="51"
                      fill="none"
                      stroke="#e7eff1"
                      strokeWidth="7"
                    />
                    <circle
                      cx="60"
                      cy="60"
                      r="51"
                      fill="none"
                      stroke="#14b8a6"
                      strokeWidth="7"
                      strokeLinecap="round"
                      strokeDasharray={2 * Math.PI * 51}
                      strokeDashoffset={2 * Math.PI * 51 * (1 - ringProgress)}
                      className="transition-[stroke-dashoffset] duration-200"
                    />
                  </svg>
                  <div className="absolute inset-0 flex flex-col items-center justify-center">
                    <span className="font-mono text-4xl font-bold tabular-nums text-[#102a3a]">
                      {countdown}
                    </span>
                    <span className="mt-1 text-xs font-medium text-slate-500">
                      {status === 'PRECHECK' ? 'seconds to center' : 'seconds left'}
                    </span>
                  </div>
                </div>

                <div
                  aria-label="Challenge progress"
                  className="mt-6 flex items-center justify-center gap-3"
                >
                  {challenges.map((challenge, index) => {
                    const result = results.find((entry) => entry.index === index)
                    const isCurrent =
                      status === 'RUNNING' && index === currentChallengeIndex
                    const dotClass = result?.result.passed
                      ? 'bg-teal-500 ring-4 ring-teal-100'
                      : isCurrent
                        ? 'bg-teal-600 ring-4 ring-teal-100'
                        : 'bg-slate-200'

                    return (
                      <span
                        key={`${challenge.type}-${index}`}
                        title={getChallengeInstruction(challenge)}
                        aria-label={`Challenge ${index + 1}${
                          result?.result.passed
                            ? ' passed'
                            : isCurrent
                              ? ' active'
                              : ''
                        }`}
                        className={`h-3 w-3 rounded-full transition-colors ${dotClass}`}
                      />
                    )
                  })}
                </div>

                {status === 'RUNNING' && (
                  <div className="mt-6 w-full">
                    <div className="mb-2 flex items-center justify-between text-xs font-medium text-slate-500">
                      <span>Action progress</span>
                      <span>{Math.round(progress * 100)}%</span>
                    </div>
                    <div
                      role="progressbar"
                      aria-label="Current challenge progress"
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={Math.round(progress * 100)}
                      className="h-2 overflow-hidden rounded-full bg-[#e7eff1]"
                    >
                      <div
                        className="h-full rounded-full bg-teal-500 transition-[width]"
                        style={{ width: `${Math.round(progress * 100)}%` }}
                      />
                    </div>
                  </div>
                )}
              </div>

              {status === 'PRECHECK' && (
                <p
                  className={`mt-6 rounded-2xl px-4 py-3 text-sm ${
                    precheckReady
                      ? 'bg-teal-50 font-medium text-teal-800'
                      : 'bg-[#f3f7f8] text-slate-600'
                  }`}
                  role="status"
                >
                  {precheckReady
                    ? 'Face and lighting look good. Hold still.'
                    : 'Center your face and adjust the lighting to continue.'}
                </p>
              )}

              {antiSpoofFlags.length > 0 && (
                <ul
                  aria-label="Anti-spoof warnings"
                  className="mt-5 space-y-2"
                >
                  {antiSpoofFlags.map((flag) => (
                    <li
                      key={flag.code}
                      className={`rounded-xl px-3 py-2 text-sm ${
                        flag.severity === 'critical'
                          ? 'bg-red-50 text-red-800'
                          : 'bg-amber-50 text-amber-800'
                      }`}
                    >
                      {flag.severity === 'critical' ? 'Critical' : 'Warning'}:{' '}
                      {flag.message}
                    </li>
                  ))}
                </ul>
              )}

              {status === 'RUNNING' &&
                activeChallenge?.type === 'READ_DIGITS' && (
                <div
                  className={`mt-4 rounded-xl px-3 py-2 text-sm ${
                    speechState?.status === 'denied' ||
                    speechState?.status === 'unavailable'
                      ? 'bg-amber-50 text-amber-800'
                      : 'bg-teal-50 text-teal-900'
                  }`}
                >
                  <p className="mb-1 text-xs font-semibold">
                    Speech:{' '}
                    {speechProvider === 'on-device'
                      ? 'on-device (Whisper)'
                      : 'browser service (not on-device)'}
                  </p>
                  <p
                    role={
                      speechState?.status === 'denied' ||
                      speechState?.status === 'unavailable'
                        ? 'alert'
                        : 'status'
                    }
                  >
                    {speechState?.message ??
                      (speechState?.status === 'matched'
                        ? 'Digits recognized.'
                        : `Listening… say ${speechTarget}`)}
                  </p>
                  {speechState?.transcript && (
                    <p className="mt-1 text-xs" aria-live="polite">
                      Heard: “{speechState.transcript}” (
                      {speechState.matchPercentage}% match)
                    </p>
                  )}
                  {(speechState?.status === 'denied' ||
                    speechState?.status === 'unavailable' ||
                    (speechState?.status === 'listening' &&
                      Boolean(speechState.transcript))) && (
                    <ShinyButton
                      size="sm"
                      variant="warning"
                      onClick={() => retrySpeechRecognition()}
                      className="mt-2"
                    >
                      Try listening again
                    </ShinyButton>
                  )}
                  {speechProvider === 'on-device' &&
                    speechState?.status !== 'matched' && (
                      <ShinyButton
                        size="sm"
                        variant="warning"
                        aria-label="Use browser speech service instead of on-device Whisper"
                        onClick={() => retrySpeechRecognition('browser')}
                        className="mt-2"
                      >
                        Use browser speech service (not on-device)
                      </ShinyButton>
                    )}
                  {speechProvider === 'browser' && (
                    <ShinyButton
                      size="sm"
                      variant="warning"
                      onClick={() => retrySpeechRecognition('on-device')}
                      className="mt-2"
                    >
                      Switch back to on-device Whisper
                    </ShinyButton>
                  )}
                </div>
              )}
            </section>
          </div>
        </>
      )}

      {(status === 'DONE' || status === 'FAILED') && (
        <section
          aria-live="polite"
          className="flex flex-col items-start justify-between gap-5 rounded-3xl bg-[#0b2638] p-6 text-white shadow-xl shadow-[#0b293b]/10 sm:flex-row sm:items-center sm:p-8"
        >
          <div>
            <p
              className={`text-xs font-semibold uppercase tracking-[0.18em] ${
                status === 'DONE' ? 'text-teal-300' : 'text-red-300'
              }`}
            >
              {status === 'DONE' ? 'Verification complete' : 'Verification stopped'}
            </p>
            <h1 className="mt-2 text-2xl font-bold">
              {status === 'DONE'
                ? 'You’re all set.'
                : 'Let’s try that again.'}
            </h1>
            <p
              className={`mt-2 text-sm ${
                status === 'DONE' ? 'text-slate-300' : 'text-red-100'
              }`}
            >
              {status === 'DONE'
                ? `All ${results.length} challenges passed.`
                : 'Review the score details below and retry when ready.'}
            </p>
          </div>
        </section>
      )}

      {status === 'SCORING' && (
        <section className="flex flex-col items-center gap-4 rounded-3xl bg-white p-10 text-center shadow-xl shadow-[#0b293b]/10">
          <div className="h-10 w-10 animate-spin rounded-full border-4 border-[#dce7eb] border-t-teal-500" />
          <h1 className="text-2xl font-bold text-[#102a3a]">
            Scoring verification
          </h1>
          <p className="text-sm text-slate-600">
            Evaluating your liveness signals locally on this device.
          </p>
        </section>
      )}

      {(status === 'IDLE' || status === 'DONE' || status === 'FAILED') &&
        scoringResult && (
          <div className="flex flex-col gap-4">
            {attemptSaveStatus === 'saving' && (
              <p role="status" className="text-sm text-slate-600">
                Saving this attempt to local browser storage...
              </p>
            )}
            {attemptSaveStatus === 'saved' && (
              <p role="status" className="text-sm font-medium text-teal-800">
                Attempt saved on this device.
              </p>
            )}
            {attemptSaveStatus === 'error' && (
              <p role="alert" className="text-sm text-red-700">
                {attemptSaveError}
              </p>
            )}
          </div>
        )}

      {scoringResult && (
        <ResultCard
          challenges={challenges}
          results={results}
          scoringResult={scoringResult}
          speechProvider={speechProvider}
          onRetry={() => startSession()}
        />
      )}

      <section
        aria-labelledby="honest-limitations-heading"
        className="rounded-3xl border border-[#dce7eb] bg-white p-5 shadow-lg shadow-[#0b293b]/5 sm:p-7"
      >
        <div className="flex flex-col gap-5 md:flex-row md:items-start md:justify-between">
          <div className="max-w-3xl">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-teal-700">
              Transparency first
            </p>
            <h2
              id="honest-limitations-heading"
              className="mt-1 text-lg font-bold text-[#102a3a]"
            >
              Honest limitations
            </h2>
            <p className="mt-2 text-sm leading-6 text-slate-600">
              LiveProof is a liveness demo, not identity proof or a guarantee
              against every spoof. Camera quality, lighting, and browser support
              can affect results; sophisticated replay or synthetic media may
              still fool basic checks.
            </p>
            <p className="mt-2 text-sm leading-6 text-slate-600">
              Spoken digits are processed only by your browser&apos;s built-in
              speech-recognition service; LiveProof does not record or upload
              audio. Browser support and accuracy vary, and this prototype is
              not a substitute for high-assurance verification.
            </p>
          </div>
          <div className="flex shrink-0 flex-col gap-3 sm:flex-row md:flex-col">
            {status !== 'IDLE' && (
              <ShinyButton
                ref={howItWorksButtonRef}
                size="sm"
                variant="primary"
                onClick={() => setIsHowItWorksOpen(true)}
              >
                How it works
              </ShinyButton>
            )}
            {import.meta.env.DEV && (
              <a
                href={withBasePath('/test-detectors')}
                className="inline-flex min-h-11 items-center justify-center rounded-xl border border-[#dce7eb] px-4 py-2.5 text-sm font-semibold text-teal-800 transition hover:bg-[#f3f7f8] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600"
              >
                Test detectors
              </a>
            )}
          </div>
        </div>
      </section>

      {isHowItWorksOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#04111d]/70 p-4 backdrop-blur-sm"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              setIsHowItWorksOpen(false)
            }
          }}
        >
          <section
            ref={howItWorksDialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="how-it-works-heading"
            aria-describedby="how-it-works-description"
            tabIndex={-1}
            className="max-h-[calc(100vh-2rem)] w-full max-w-lg overflow-y-auto rounded-3xl border border-white/10 bg-white p-5 shadow-2xl sm:p-7"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-teal-700">
                  Private by design
                </p>
                <h2
                  id="how-it-works-heading"
                  className="mt-1 text-2xl font-bold text-[#102a3a]"
                >
                  How it works
                </h2>
              </div>
              <ShinyButton
                ref={howItWorksCloseRef}
                size="icon"
                variant="secondary"
                onClick={() => setIsHowItWorksOpen(false)}
                aria-label="Close How it works"
                className="shrink-0"
              >
                <svg
                  aria-hidden="true"
                  viewBox="0 0 20 20"
                  fill="none"
                  className="h-5 w-5"
                >
                  <path
                    d="m5 5 10 10M15 5 5 15"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                  />
                </svg>
              </ShinyButton>
            </div>
            <p
              id="how-it-works-description"
              className="mt-3 text-sm leading-6 text-slate-600"
            >
              LiveProof uses your camera to check for a live face. Video frames
              are processed in this browser and are never uploaded.
            </p>
            <ol className="mt-5 space-y-3">
              {[
                {
                  title: 'Center your face',
                  text: 'The camera checks framing and lighting before the session.',
                },
                {
                  title: 'Follow the prompts',
                  text: 'Complete a short random set of blink, turn, smile, or read-aloud challenges.',
                },
                {
                  title: 'See your result',
                  text: 'A local score combines challenge completion with face, motion, and environment signals.',
                },
              ].map(({ title, text }, index) => (
                <li
                  key={title}
                  className="flex gap-3 rounded-2xl bg-[#f3f7f8] p-4"
                >
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-teal-100 text-sm font-bold text-teal-800">
                    {index + 1}
                  </span>
                  <span>
                    <span className="block text-sm font-semibold text-[#183648]">
                      {title}
                    </span>
                    <span className="mt-1 block text-sm leading-5 text-slate-600">
                      {text}
                    </span>
                  </span>
                </li>
              ))}
            </ol>
            <p className="mt-4 rounded-xl border border-teal-100 bg-teal-50 px-4 py-3 text-xs leading-5 text-teal-900">
              This is a liveness prototype, not a guarantee of identity or
              protection against every spoof.
            </p>
          </section>
        </div>
      )}
    </main>
  )
}
