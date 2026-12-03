import {
  matchSpokenDigits,
  normalizeSpokenDigits,
} from './speechDigits.ts'
import { SPEECH_RECOGNITION_LANGUAGE } from '../config.ts'

export {
  mergeSpokenDigitSegments,
  matchSpokenDigits,
  normalizeSpokenDigits,
} from './speechDigits.ts'

export type SpeechRecognitionStatus =
  | 'idle'
  | 'listening'
  | 'matched'
  | 'unavailable'
  | 'denied'

export type SpeechProvider = 'on-device' | 'browser'

export interface SpeechRecognitionState {
  status: SpeechRecognitionStatus
  transcript: string
  normalizedTranscript: string
  matchPercentage: number
  message?: string
}

interface RecognitionAlternative {
  transcript: string
}

interface RecognitionResult {
  0: RecognitionAlternative
  length: number
}

interface RecognitionResultList {
  [index: number]: RecognitionResult
  length: number
}

interface RecognitionResultEvent {
  results: RecognitionResultList
}

interface RecognitionErrorEvent {
  error: string
}

interface BrowserSpeechRecognition {
  lang: string
  continuous: boolean
  interimResults: boolean
  onresult: ((event: RecognitionResultEvent) => void) | null
  onerror: ((event: RecognitionErrorEvent) => void) | null
  onend: (() => void) | null
  start(): void
  abort(): void
}

interface BrowserSpeechRecognitionConstructor {
  new (): BrowserSpeechRecognition
}

interface SpeechRecognitionWindow extends Window {
  SpeechRecognition?: BrowserSpeechRecognitionConstructor
  webkitSpeechRecognition?: BrowserSpeechRecognitionConstructor
}

const INITIAL_SPEECH_STATE: SpeechRecognitionState = {
  status: 'idle',
  transcript: '',
  normalizedTranscript: '',
  matchPercentage: 0,
}

export function calculateMatchPercentage(
  targetDigits: string,
  spokenDigits: string,
): number {
  if (!targetDigits || !spokenDigits) {
    return 0
  }

  const previousRow = Array.from(
    { length: spokenDigits.length + 1 },
    (_, index) => index,
  )

  for (let targetIndex = 1; targetIndex <= targetDigits.length; targetIndex += 1) {
    const currentRow = [targetIndex]
    for (
      let spokenIndex = 1;
      spokenIndex <= spokenDigits.length;
      spokenIndex += 1
    ) {
      const substitutionCost =
        targetDigits[targetIndex - 1] === spokenDigits[spokenIndex - 1] ? 0 : 1
      currentRow[spokenIndex] = Math.min(
        currentRow[spokenIndex - 1] + 1,
        previousRow[spokenIndex] + 1,
        previousRow[spokenIndex - 1] + substitutionCost,
      )
    }
    previousRow.splice(0, previousRow.length, ...currentRow)
  }

  const editDistance = previousRow[spokenDigits.length]
  const comparisonLength = Math.max(targetDigits.length, spokenDigits.length)
  return Math.round((1 - editDistance / comparisonLength) * 100)
}

export function createSpeechMatcher() {
  let recognition: BrowserSpeechRecognition | null = null
  let isRunning = false
  let generation = 0
  let restartTimeoutId: number | null = null

  function clearRestartTimeout() {
    if (restartTimeoutId !== null) {
      window.clearTimeout(restartTimeoutId)
      restartTimeoutId = null
    }
  }

  function stop() {
    const currentRecognition = recognition
    const shouldAbort = isRunning
    isRunning = false
    generation += 1
    recognition = null
    clearRestartTimeout()
    if (!currentRecognition) {
      return
    }

    currentRecognition.onresult = null
    currentRecognition.onerror = null
    currentRecognition.onend = null
    if (shouldAbort) {
      try {
        currentRecognition.abort()
      } catch (error) {
        if (!(error instanceof Error && error.name === 'InvalidStateError')) {
          throw error
        }
      }
    }
  }

  function start(
    targetDigits: string,
    onStateChange: (state: SpeechRecognitionState) => void,
  ) {
    stop()
    const normalizedTarget = normalizeSpokenDigits(targetDigits)
    if (!/^\d+$/.test(normalizedTarget)) {
      throw new Error('The read-digits challenge must contain digits.')
    }

    const speechWindow = window as SpeechRecognitionWindow
    const Recognition =
      speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition
    if (!Recognition) {
      onStateChange({
        ...INITIAL_SPEECH_STATE,
        status: 'unavailable',
        message:
          'Browser speech recognition is unavailable. Try on-device speech recognition, check browser support, then retry.',
      })
      return
    }
    const RecognitionConstructor = Recognition

    const activeGeneration = generation
    isRunning = true
    let latestMatchPercentage = 0
    let latestTranscript = ''
    let latestNormalizedTranscript = ''
    let noSpeechDetected = false

    function fail(
      status: 'denied' | 'unavailable',
      message: string,
    ) {
      if (activeGeneration !== generation || !isRunning) return
      stop()
      onStateChange({
        status,
        transcript: latestTranscript,
        normalizedTranscript: latestNormalizedTranscript,
        matchPercentage: latestMatchPercentage,
        message,
      })
    }

    function startRecognition() {
      if (activeGeneration !== generation || !isRunning) return

      let nextRecognition: BrowserSpeechRecognition
      try {
        nextRecognition = new RecognitionConstructor()
      } catch (error) {
        fail(
          'unavailable',
          `Speech recognition could not start: ${error instanceof Error ? error.message : String(error)}. Check microphone access or try again.`,
        )
        return
      }

      nextRecognition.lang = SPEECH_RECOGNITION_LANGUAGE
      nextRecognition.continuous = true
      nextRecognition.interimResults = true
      recognition = nextRecognition

      nextRecognition.onresult = (event) => {
        if (activeGeneration !== generation || !isRunning) return
        noSpeechDetected = false
        latestTranscript = Array.from(
          { length: event.results.length },
          (_, index) => event.results[index][0]?.transcript ?? '',
        )
          .join(' ')
          .trim()
        latestNormalizedTranscript = normalizeSpokenDigits(latestTranscript)
        const matched = matchSpokenDigits(latestTranscript, normalizedTarget)
        latestMatchPercentage = matched
          ? 100
          : calculateMatchPercentage(normalizedTarget, latestNormalizedTranscript)

        onStateChange({
          status: matched ? 'matched' : 'listening',
          transcript: latestTranscript,
          normalizedTranscript: latestNormalizedTranscript,
          matchPercentage: latestMatchPercentage,
        })

        if (matched) stop()
      }

      nextRecognition.onerror = (event) => {
        if (activeGeneration !== generation || !isRunning) return
        if (event.error === 'no-speech') {
          noSpeechDetected = true
          onStateChange({
            status: 'listening',
            transcript: latestTranscript,
            normalizedTranscript: latestNormalizedTranscript,
            matchPercentage: latestMatchPercentage,
            message: 'No speech detected yet. Keep speaking; listening continues.',
          })
          return
        }

        const denied =
          event.error === 'not-allowed' ||
          event.error === 'service-not-allowed'
        const errorMessages: Record<string, string> = {
          'not-allowed':
            'Microphone access was denied. Allow microphone access for this site, then choose Try listening again.',
          'service-not-allowed':
            'The browser blocked its speech service. Check browser permissions, then choose Try listening again.',
          aborted:
            'Speech recognition was stopped before the digits were heard. Choose Try listening again.',
          network:
            'The browser speech service could not connect. Check your internet connection, then choose Try listening again.',
          'audio-capture':
            'No microphone is available to the browser. Connect or enable a microphone, then retry.',
          'language-not-supported':
            'The browser does not support English speech recognition. Try Chrome or Edge.',
        }
        fail(
          denied ? 'denied' : 'unavailable',
          errorMessages[event.error] ??
            `Speech recognition failed (${event.error}). Local on-device recognition can be used instead.`,
        )
      }

      nextRecognition.onend = () => {
        if (
          activeGeneration !== generation ||
          !isRunning ||
          recognition !== nextRecognition
        ) {
          return
        }

        recognition = null
        if (matchSpokenDigits(latestTranscript, normalizedTarget)) {
          isRunning = false
          return
        }

        onStateChange({
          status: 'listening',
          transcript: latestTranscript,
          normalizedTranscript: latestNormalizedTranscript,
          matchPercentage: latestMatchPercentage,
          message: noSpeechDetected
            ? 'No speech detected yet. Reconnecting; keep speaking.'
            : 'Speech input paused. Reconnecting to listen for the digits…',
        })

        if (restartTimeoutId === null) {
          restartTimeoutId = window.setTimeout(() => {
            restartTimeoutId = null
            startRecognition()
          }, 300)
        }
      }

      try {
        nextRecognition.start()
        noSpeechDetected = false
        onStateChange({
          status: 'listening',
          transcript: latestTranscript,
          normalizedTranscript: latestNormalizedTranscript,
          matchPercentage: latestMatchPercentage,
          message: `Listening… say ${normalizedTarget.split('').join(' ')}`,
        })
      } catch (error) {
        const errorName = error instanceof Error ? error.name : ''
        const denied =
          errorName === 'NotAllowedError' || errorName === 'SecurityError'
        fail(
          denied ? 'denied' : 'unavailable',
          denied
            ? 'Microphone access for speech recognition was denied. Allow microphone access for this site, then choose Try listening again.'
            : `Speech recognition could not start: ${error instanceof Error ? error.message : String(error)}. Check microphone access or try again.`,
        )
      }
    }

    startRecognition()
  }

  function isSupported(): boolean {
    const speechWindow = window as SpeechRecognitionWindow
    return Boolean(
      speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition,
    )
  }

  return { start, stop, isSupported }
}
