import { useCallback, useEffect, useRef, useState } from 'react'
import { CameraView } from './CameraView'
import { withBasePath } from '../core/routes'
import {
  READ_DIGITS_TEST_TARGET,
} from '../core/config'
import { createBlinkDetector } from '../core/detectors/blink'
import { createHeadTurnDetector } from '../core/detectors/headTurn'
import { createReadDigitsDetector } from '../core/detectors/readDigits'
import { createSmileDetector } from '../core/detectors/smile'
import type { SpeechRecognitionState } from '../core/detectors/speech'
import type {
  Detector,
  DetectorChallenge,
  DetectorUpdate,
  HeadTurnDirection,
} from '../core/detectors/types'
import type { Signals } from '../types'

type DetectorName = DetectorChallenge['type']

function isDetectorName(value: string): value is DetectorName {
  return (
    value === 'blink' ||
    value === 'headTurn' ||
    value === 'smile' ||
    value === 'readDigits'
  )
}

function isHeadTurnDirection(value: string): value is HeadTurnDirection {
  return value === 'left' || value === 'right'
}

function createDetector(
  name: DetectorName,
  direction: HeadTurnDirection,
  onSpeechStateChange: (state: SpeechRecognitionState) => void,
): Detector {
  if (name === 'blink') {
    const detector = createBlinkDetector()
    detector.reset({ type: 'blink' })
    return detector
  }

  if (name === 'headTurn') {
    const detector = createHeadTurnDetector()
    detector.reset({ type: 'headTurn', direction })
    return detector
  }

  if (name === 'smile') {
    const detector = createSmileDetector()
    detector.reset({ type: 'smile' })
    return detector
  }

  const detector = createReadDigitsDetector(onSpeechStateChange)
  detector.reset({
    type: 'readDigits',
    targetDigits: READ_DIGITS_TEST_TARGET,
  })
  return detector
}

const INITIAL_RESULT: DetectorUpdate = { done: false, progress: 0 }

export function DetectorTestPage() {
  const [detectorName, setDetectorName] = useState<DetectorName>('blink')
  const [direction, setDirection] = useState<HeadTurnDirection>('left')
  const [result, setResult] = useState<DetectorUpdate>(INITIAL_RESULT)
  const [speechState, setSpeechState] =
    useState<SpeechRecognitionState | null>(null)
  const handleSpeechState = useCallback((state: SpeechRecognitionState) => {
    setSpeechState(state)
  }, [])
  const detectorRef = useRef<Detector>(
    createDetector('blink', 'left', handleSpeechState),
  )

  function chooseDetector(name: DetectorName) {
    detectorRef.current.dispose?.()
    setDetectorName(name)
    setResult(INITIAL_RESULT)
    setSpeechState(null)
    detectorRef.current = createDetector(name, direction, handleSpeechState)
  }

  function chooseDirection(nextDirection: HeadTurnDirection) {
    detectorRef.current.dispose?.()
    setDirection(nextDirection)
    setResult(INITIAL_RESULT)
    detectorRef.current = createDetector(
      detectorName,
      nextDirection,
      handleSpeechState,
    )
  }

  function retrySpeechRecognition() {
    setResult(INITIAL_RESULT)
    detectorRef.current.retrySpeechRecognition?.()
  }

  const handleSignals = useCallback((signals: Signals) => {
    setResult(detectorRef.current.update(signals))
  }, [])

  useEffect(
    () => () => {
      detectorRef.current.dispose?.()
    },
    [],
  )

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-3xl flex-col items-center gap-8 px-4 py-12 text-slate-900">
      <header className="w-full text-center">
        <a
          href={withBasePath('/')}
          className="text-sm font-semibold uppercase tracking-[0.2em] text-teal-100 drop-shadow-[0_1px_5px_rgba(0,0,0,0.9)]"
        >
          LiveProof
        </a>
        <h1 className="mt-3 text-3xl font-bold tracking-tight text-white drop-shadow-[0_2px_6px_rgba(0,0,0,0.85)] sm:text-4xl">
          Detector test
        </h1>
        <p className="mt-2 text-slate-100 drop-shadow-[0_1px_5px_rgba(0,0,0,0.9)]">
          Choose a challenge, start the camera, and follow its progress.
        </p>
      </header>

      <section className="w-full max-w-xl rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="flex flex-col gap-2 text-sm font-medium text-slate-700">
            Detector
            <select
              value={detectorName}
              onChange={(event) => {
                if (isDetectorName(event.target.value)) {
                  chooseDetector(event.target.value)
                }
              }}
              className="min-h-11 rounded-lg border border-slate-300 bg-white px-3"
            >
              <option value="blink">Blink twice</option>
              <option value="headTurn">Turn head</option>
              <option value="smile">Smile</option>
              <option value="readDigits">Read these digits</option>
            </select>
          </label>

          {detectorName === 'headTurn' && (
            <label className="flex flex-col gap-2 text-sm font-medium text-slate-700">
              Direction
              <select
                value={direction}
                onChange={(event) => {
                  if (isHeadTurnDirection(event.target.value)) {
                    chooseDirection(event.target.value)
                  }
                }}
                className="min-h-11 rounded-lg border border-slate-300 bg-white px-3"
              >
                <option value="left">Left</option>
                <option value="right">Right</option>
              </select>
            </label>
          )}
        </div>

        {detectorName === 'readDigits' && (
          <div className="mt-4 rounded-lg bg-blue-50 px-4 py-3 text-sm text-blue-900">
            <p>
              Read these digits aloud:{' '}
              <span className="font-mono text-lg font-bold tracking-widest">
                {READ_DIGITS_TEST_TARGET.split('').join(' ')}
              </span>
            </p>
            <p className="mt-2 text-xs text-blue-800">
              Your voice is processed on this device. Say each digit
              separately, for example, “one two three four,” with a short
              pause between digits.
            </p>
          </div>
        )}

        {detectorName === 'readDigits' && speechState && (
          <div className="mt-3 text-sm">
            {speechState.status === 'unavailable' ||
            speechState.status === 'denied' ? (
              <p className="text-amber-800" role="alert">
                {speechState.message}
              </p>
            ) : (
              <p className="text-slate-600" role="status">
                {speechState.status === 'matched'
                  ? `Speech match: ${speechState.matchPercentage}%`
                  : speechState.status === 'listening'
                    ? `Listening — match ${speechState.matchPercentage}%`
                    : 'Speech recognition is ready.'}
                {speechState.transcript && (
                  <span className="mt-1 block">
                    Heard: {speechState.transcript}
                  </span>
                )}
              </p>
            )}
          </div>
        )}

        <div className="mt-5">
          <div className="mb-2 flex items-center justify-between text-sm">
            <span className="font-semibold">
              {result.done && result.passed
                ? 'Passed'
                : detectorName === 'readDigits' &&
                    (speechState?.status === 'unavailable' ||
                      speechState?.status === 'denied')
                  ? 'Blocked — microphone or speech access needed'
                  : 'In progress'}
            </span>
            <span className="font-mono">
              {Math.round(result.progress * 100)}%
            </span>
          </div>
          <div
            className="h-2 overflow-hidden rounded-full bg-slate-100"
            role="progressbar"
            aria-label="Detector progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(result.progress * 100)}
          >
            <div
              className="h-full rounded-full bg-blue-700 transition-[width]"
              style={{ width: `${Math.min(result.progress * 100, 100)}%` }}
            />
          </div>
        </div>

        {result.evidence && (
          <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
            {Object.entries(result.evidence).map(([key, value]) => (
              <div key={key}>
                <dt className="text-slate-500">{key}</dt>
                <dd className="font-mono font-medium">{value.toFixed(2)}</dd>
              </div>
            ))}
          </dl>
        )}
        {result.flags?.includes('SPEECH_UNAVAILABLE') && (
          <p className="mt-3 text-xs font-semibold text-amber-800" role="status">
            Speech verification is blocked. Lip movement alone cannot pass.
          </p>
        )}
        {detectorName === 'readDigits' &&
          (speechState?.status === 'unavailable' ||
            speechState?.status === 'denied') && (
            <button
              type="button"
              onClick={retrySpeechRecognition}
              className="mt-3 min-h-11 rounded-lg bg-amber-100 px-4 py-2 text-sm font-semibold text-amber-950 hover:bg-amber-200"
            >
              Try listening again
            </button>
          )}
      </section>

      <CameraView onSignals={handleSignals} />
    </main>
  )
}
