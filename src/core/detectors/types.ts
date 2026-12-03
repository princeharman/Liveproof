import type { Signals } from '../../types'

export type HeadTurnDirection = 'left' | 'right'

export type DetectorChallenge =
  | { type: 'blink' }
  | { type: 'headTurn'; direction: HeadTurnDirection }
  | { type: 'smile' }
  | { type: 'readDigits'; targetDigits: string }

export type DetectorFlag = 'SPEECH_UNAVAILABLE'

export interface DetectorUpdate {
  done: boolean
  progress: number
  passed?: boolean
  recognizedDigits?: string
  evidence?: Record<string, number>
  flags?: DetectorFlag[]
}

export interface Detector {
  reset(challenge: DetectorChallenge): void
  update(signals: Signals): DetectorUpdate
  retrySpeechRecognition?(provider?: 'on-device' | 'browser'): void
  dispose?(): void
}
