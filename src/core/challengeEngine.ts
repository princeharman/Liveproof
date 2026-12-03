import {
  DEFAULT_SESSION_DIFFICULTY,
  PRECHECK_BRIGHTNESS_MAX,
  PRECHECK_BRIGHTNESS_MIN,
  PRECHECK_FACE_CENTER_TOLERANCE,
  PRECHECK_FACE_MIN_HEIGHT,
  READ_DIGITS_LENGTH,
} from './config'
import { createBlinkDetector } from './detectors/blink'
import { createHeadTurnDetector } from './detectors/headTurn'
import { createReadDigitsDetector } from './detectors/readDigits'
import { createSmileDetector } from './detectors/smile'
import type { Detector } from './detectors/types'
import type { SpeechRecognitionState } from './detectors/speech'
import { secureDigits, secureShuffle } from './random'
import type { Signals } from '../types'
export { getChallengeTimeoutMs } from './challengeTimeout'

export type SessionChallenge =
  | { type: 'BLINK_2' }
  | { type: 'TURN_LEFT' }
  | { type: 'TURN_RIGHT' }
  | { type: 'READ_DIGITS'; targetDigits: string }
  | { type: 'SMILE' }

const CHALLENGE_TYPES: SessionChallenge['type'][] = [
  'BLINK_2',
  'TURN_LEFT',
  'TURN_RIGHT',
  'READ_DIGITS',
  'SMILE',
]

let previousChallengeSequence = ''

export function generateSession(
  difficulty = DEFAULT_SESSION_DIFFICULTY,
): SessionChallenge[] {
  if (
    !Number.isSafeInteger(difficulty) ||
    difficulty < 1 ||
    difficulty > CHALLENGE_TYPES.length
  ) {
    throw new RangeError(
      `difficulty must be an integer from 1 to ${CHALLENGE_TYPES.length}.`,
    )
  }

  const shuffledTypes = secureShuffle(CHALLENGE_TYPES)
  const selectedTypes = shuffledTypes.slice(0, difficulty)
  let sequence = selectedTypes.join(',')

  if (sequence === previousChallengeSequence) {
    if (difficulty === CHALLENGE_TYPES.length) {
      selectedTypes.push(selectedTypes[0])
      selectedTypes.shift()
    } else {
      selectedTypes[difficulty - 1] = shuffledTypes[difficulty]
    }
    sequence = selectedTypes.join(',')
  }

  previousChallengeSequence = sequence

  return selectedTypes.map((type) =>
    type === 'READ_DIGITS'
      ? { type, targetDigits: secureDigits(READ_DIGITS_LENGTH) }
      : { type },
  )
}

export function isPrecheckSatisfied(signals: Signals): boolean {
  const { faceCenterX, faceCenterY, faceHeight } = signals
  if (
    faceCenterX === undefined ||
    faceCenterY === undefined ||
    faceHeight === undefined
  ) {
    return false
  }

  return (
    signals.faceCount === 1 &&
    signals.brightness >= PRECHECK_BRIGHTNESS_MIN &&
    signals.brightness <= PRECHECK_BRIGHTNESS_MAX &&
    Math.abs(faceCenterX - 0.5) <= PRECHECK_FACE_CENTER_TOLERANCE &&
    Math.abs(faceCenterY - 0.5) <= PRECHECK_FACE_CENTER_TOLERANCE &&
    faceHeight >= PRECHECK_FACE_MIN_HEIGHT
  )
}

export function createChallengeDetector(
  challenge: SessionChallenge,
  onSpeechStateChange?: (state: SpeechRecognitionState) => void,
  speechProvider?: 'on-device' | 'browser',
): Detector {
  switch (challenge.type) {
    case 'BLINK_2': {
      const detector = createBlinkDetector()
      detector.reset({ type: 'blink' })
      return detector
    }
    case 'TURN_LEFT': {
      const detector = createHeadTurnDetector()
      detector.reset({ type: 'headTurn', direction: 'left' })
      return detector
    }
    case 'TURN_RIGHT': {
      const detector = createHeadTurnDetector()
      detector.reset({ type: 'headTurn', direction: 'right' })
      return detector
    }
    case 'READ_DIGITS': {
      const detector = createReadDigitsDetector(
        onSpeechStateChange,
        speechProvider,
      )
      detector.reset({
        type: 'readDigits',
        targetDigits: challenge.targetDigits,
      })
      return detector
    }
    case 'SMILE': {
      const detector = createSmileDetector()
      detector.reset({ type: 'smile' })
      return detector
    }
  }
}

export function getChallengeInstruction(challenge: SessionChallenge): string {
  switch (challenge.type) {
    case 'BLINK_2':
      return 'Blink twice'
    case 'TURN_LEFT':
      return 'Turn your head to the left'
    case 'TURN_RIGHT':
      return 'Turn your head to the right'
    case 'READ_DIGITS':
      return `Read each digit aloud, one by one: ${challenge.targetDigits}`
    case 'SMILE':
      return 'Smile and hold it'
  }
}
