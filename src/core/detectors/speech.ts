import {
  SPEECH_MATCH_THRESHOLD_PERCENT,
  SPEECH_RECOGNITION_LANGUAGE,
} from '../config'

export type SpeechRecognitionStatus =
  | 'idle'
  | 'listening'
  | 'matched'
  | 'unavailable'
  | 'denied'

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

const SPOKEN_DIGITS: Record<string, string> = {
  zero: '0',
  oh: '0',
  o: '0',
  one: '1',
  won: '1',
  two: '2',
  to: '2',
  too: '2',
  three: '3',
  four: '4',
  for: '4',
  fore: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  ate: '8',
  nine: '9',
}

const INITIAL_SPEECH_STATE: SpeechRecognitionState = {
  status: 'idle',
  transcript: '',
  normalizedTranscript: '',
  matchPercentage: 0,
}

export function normalizeSpokenDigits(transcript: string): string {
  const tokens = transcript.toLowerCase().match(/[a-z]+|\d+/g) ?? []
  return tokens
    .map((token) => SPOKEN_DIGITS[token] ?? (/^\d+$/.test(token) ? token : ''))
    .join('')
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

  function stop() {
    const currentRecognition = recognition
    const shouldAbort = isRunning
    isRunning = false
    recognition = null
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
          'Speech recognition is not supported in this browser. You can still pass by speaking with visible mouth movement; evidence weight is reduced.',
      })
      return
    }

    let nextRecognition: BrowserSpeechRecognition
    try {
      nextRecognition = new Recognition()
    } catch (error) {
      onStateChange({
        ...INITIAL_SPEECH_STATE,
        status: 'unavailable',
        message: `Speech recognition could not start: ${error instanceof Error ? error.message : String(error)}. Mouth movement will be used with reduced evidence weight.`,
      })
      return
    }

    nextRecognition.lang = SPEECH_RECOGNITION_LANGUAGE
    nextRecognition.continuous = true
    nextRecognition.interimResults = true
    recognition = nextRecognition
    isRunning = true
    let latestMatchPercentage = 0

    nextRecognition.onresult = (event) => {
      const transcript = Array.from(
        { length: event.results.length },
        (_, index) => event.results[index][0]?.transcript ?? '',
      )
        .join(' ')
        .trim()
      const normalizedTranscript = normalizeSpokenDigits(transcript)
      latestMatchPercentage = calculateMatchPercentage(
        normalizedTarget,
        normalizedTranscript,
      )

      onStateChange({
        status:
          latestMatchPercentage >= SPEECH_MATCH_THRESHOLD_PERCENT
            ? 'matched'
            : 'listening',
        transcript,
        normalizedTranscript,
        matchPercentage: latestMatchPercentage,
      })
    }

    nextRecognition.onerror = (event) => {
      if (event.error === 'no-speech') {
        return
      }

      isRunning = false
      recognition = null
      const denied =
        event.error === 'not-allowed' || event.error === 'service-not-allowed'
      onStateChange({
        status: denied ? 'denied' : 'unavailable',
        transcript: '',
        normalizedTranscript: '',
        matchPercentage: latestMatchPercentage,
        message: denied
          ? 'Speech recognition permission was denied. You can still pass by speaking with visible mouth movement; evidence weight is reduced.'
          : event.error === 'aborted'
            ? 'Speech recognition stopped unexpectedly. You can continue with visible mouth movement and reduced evidence weight.'
            : `Speech recognition is unavailable (${event.error}). You can continue with visible mouth movement and reduced evidence weight.`,
      })
    }

    nextRecognition.onend = () => {
      if (!isRunning) {
        return
      }

      isRunning = false
      recognition = null
      if (latestMatchPercentage < SPEECH_MATCH_THRESHOLD_PERCENT) {
        onStateChange({
          status: 'unavailable',
          transcript: '',
          normalizedTranscript: '',
          matchPercentage: latestMatchPercentage,
          message:
            'Speech recognition ended before matching the digits. Continue with visible mouth movement; evidence weight is reduced.',
        })
      }
    }

    try {
      nextRecognition.start()
      onStateChange({
        ...INITIAL_SPEECH_STATE,
        status: 'listening',
      })
    } catch (error) {
      isRunning = false
      recognition = null
      const errorName = error instanceof Error ? error.name : ''
      const denied =
        errorName === 'NotAllowedError' || errorName === 'SecurityError'
      onStateChange({
        ...INITIAL_SPEECH_STATE,
        status: denied ? 'denied' : 'unavailable',
        message: denied
          ? 'Speech recognition permission was denied. You can still pass by speaking with visible mouth movement; evidence weight is reduced.'
          : `Speech recognition could not start: ${error instanceof Error ? error.message : String(error)}. Mouth movement will be used with reduced evidence weight.`,
      })
    }
  }

  return { start, stop }
}
