import {
  MOUTH_ACTIVITY_WINDOW_SIZE,
  READ_DIGITS_AV_SYNC_WINDOW_MS,
  READ_DIGITS_MIN_SYNCED_AUDIO_SAMPLES,
  READ_DIGITS_SYNC_LOOKBACK_MS,
} from '../config.ts'
import type { Signals } from '../../types'
import {
  createAudioEvidenceMonitor,
  type MicrophoneState,
} from './audioEvidence.ts'
import { createLocalSpeechMatcher } from './localSpeech.ts'
import { createMouthDetector } from './mouth.ts'
import {
  createSpeechMatcher,
  matchSpokenDigits,
  type SpeechProvider,
  type SpeechRecognitionState,
} from './speech.ts'
import type {
  Detector,
  DetectorChallenge,
  DetectorUpdate,
} from './types'

const INITIAL_SPEECH_STATE: SpeechRecognitionState = {
  status: 'idle',
  transcript: '',
  normalizedTranscript: '',
  matchPercentage: 0,
}

function countSynchronizedAudioSamples(
  audioTimestamps: readonly number[],
  mouthTimestamps: readonly number[],
  matchedAt: number,
): number {
  const earliestRelevantTime = matchedAt - READ_DIGITS_SYNC_LOOKBACK_MS
  const latestRelevantTime = matchedAt + READ_DIGITS_AV_SYNC_WINDOW_MS
  let mouthIndex = 0
  let synchronizedSamples = 0

  for (const audioTimestamp of audioTimestamps) {
    if (
      audioTimestamp < earliestRelevantTime ||
      audioTimestamp > latestRelevantTime
    ) {
      continue
    }

    while (
      mouthIndex < mouthTimestamps.length &&
      mouthTimestamps[mouthIndex] <
        audioTimestamp - READ_DIGITS_AV_SYNC_WINDOW_MS
    ) {
      mouthIndex += 1
    }

    if (
      mouthIndex < mouthTimestamps.length &&
      mouthTimestamps[mouthIndex] <=
        audioTimestamp + READ_DIGITS_AV_SYNC_WINDOW_MS &&
      mouthTimestamps[mouthIndex] >= earliestRelevantTime &&
      mouthTimestamps[mouthIndex] <= latestRelevantTime
    ) {
      synchronizedSamples += 1
    }
  }

  return synchronizedSamples
}

export function createReadDigitsDetector(
  onSpeechStateChange?: (state: SpeechRecognitionState) => void,
  initialSpeechProvider: SpeechProvider = 'on-device',
): Detector {
  const mouthDetector = createMouthDetector()
  let speechMatcher: ReturnType<typeof createSpeechMatcher> | null = null
  const localSpeechMatcher = createLocalSpeechMatcher()
  const audioEvidenceMonitor = createAudioEvidenceMonitor()
  let recognitionState = INITIAL_SPEECH_STATE
  let microphoneState: MicrophoneState = { status: 'pending' }
  let passed = false
  let targetDigits: string | null = null
  let mouthActivityTimestamps: number[] = []
  let matchedAt: number | null = null
  let speechProvider = initialSpeechProvider
  let localRecognizerStarted = false

  function getBrowserSpeechMatcher() {
    speechMatcher ??= createSpeechMatcher()
    return speechMatcher
  }

  function publishSpeechState() {
    if (
      microphoneState.status === 'denied' ||
      microphoneState.status === 'unavailable'
    ) {
      onSpeechStateChange?.({
        ...recognitionState,
        status: microphoneState.status,
        message: microphoneState.message,
      })
      return
    }
    onSpeechStateChange?.(recognitionState)
  }

  function handleSpeechStateChange(nextState: SpeechRecognitionState) {
    recognitionState = nextState
    if (nextState.status === 'matched') {
      matchedAt = performance.now()
    } else if (
      nextState.status === 'unavailable' ||
      nextState.status === 'denied'
    ) {
      audioEvidenceMonitor.stop()
      localSpeechMatcher.stop()
      microphoneState = {
        status: nextState.status,
        message: nextState.message ??
          'On-device speech verification is blocked. Check microphone access and retry.',
      }
    }
    publishSpeechState()
  }

  function startLocalSpeechWhenReady() {
    if (
      speechProvider !== 'on-device' ||
      localRecognizerStarted ||
      microphoneState.status !== 'ready' ||
      !microphoneState.stream ||
      targetDigits === null
    ) {
      return
    }

    localRecognizerStarted = true
    localSpeechMatcher.start(
      targetDigits,
      microphoneState.stream,
      handleSpeechStateChange,
    )
  }

  function startVerification() {
    if (targetDigits === null) return
    speechMatcher?.stop()
    localSpeechMatcher.stop()
    audioEvidenceMonitor.stop()
    microphoneState = { status: 'pending' }
    recognitionState = INITIAL_SPEECH_STATE
    matchedAt = null
    localRecognizerStarted = false

    if (speechProvider === 'on-device') {
      recognitionState = {
        status: 'listening',
        transcript: '',
        normalizedTranscript: '',
        matchPercentage: 0,
        message:
          'Loading the on-device speech model. Audio stays on this device.',
      }
    } else {
      getBrowserSpeechMatcher().start(targetDigits, handleSpeechStateChange)
    }
    publishSpeechState()

    audioEvidenceMonitor.start((state) => {
      microphoneState = state
      if (state.status === 'ready') {
        startLocalSpeechWhenReady()
      } else if (
        state.status === 'denied' ||
        state.status === 'unavailable'
      ) {
        localSpeechMatcher.stop()
      }
      publishSpeechState()
    })
  }

  return {
    reset(challenge: DetectorChallenge) {
      if (challenge.type !== 'readDigits') {
        throw new Error('Read-digits detector requires a read-digits challenge.')
      }

      speechMatcher?.stop()
      localSpeechMatcher.stop()
      audioEvidenceMonitor.stop()
      mouthDetector.reset()
      passed = false
      mouthActivityTimestamps = []
      recognitionState = INITIAL_SPEECH_STATE
      microphoneState = { status: 'pending' }
      matchedAt = null
      targetDigits = challenge.targetDigits
      onSpeechStateChange?.(recognitionState)
      startVerification()
    },

    update(signals: Signals): DetectorUpdate {
      const mouthActivity = mouthDetector.update(signals)
      if (mouthActivity.active) {
        mouthActivityTimestamps.push(signals.t)
      }
      const oldestRelevantMouthSample =
        signals.t - READ_DIGITS_SYNC_LOOKBACK_MS - MOUTH_ACTIVITY_WINDOW_SIZE * 50
      mouthActivityTimestamps = mouthActivityTimestamps.filter(
        (timestamp) => timestamp >= oldestRelevantMouthSample,
      )

      const speechUnavailable =
        recognitionState.status === 'unavailable' ||
        recognitionState.status === 'denied' ||
        microphoneState.status === 'unavailable' ||
        microphoneState.status === 'denied'
      const speechMatched =
        recognitionState.status === 'matched' &&
        targetDigits !== null &&
        matchSpokenDigits(recognitionState.transcript, targetDigits)
      const audioTimestamps = audioEvidenceMonitor.getActivityTimestamps()
      const recognitionTimestamp = matchedAt
      const hasAudioEvidence =
        speechMatched &&
        microphoneState.status === 'ready' &&
        recognitionTimestamp !== null &&
        audioTimestamps.some(
          (timestamp) =>
            timestamp >=
              recognitionTimestamp - READ_DIGITS_SYNC_LOOKBACK_MS &&
            timestamp <=
              recognitionTimestamp + READ_DIGITS_AV_SYNC_WINDOW_MS,
        )
      const synchronizedAudioSamples =
        speechMatched && recognitionTimestamp !== null
          ? countSynchronizedAudioSamples(
              audioTimestamps,
              mouthActivityTimestamps,
              recognitionTimestamp,
            )
          : 0
      const hasAudioVisualSync =
        hasAudioEvidence &&
        synchronizedAudioSamples >= READ_DIGITS_MIN_SYNCED_AUDIO_SAMPLES

      if (speechMatched && hasAudioEvidence && hasAudioVisualSync) {
        passed = true
      }

      const speechProgress = speechUnavailable
        ? 0
        : passed
          ? 1
          : Math.min(
              recognitionState.normalizedTranscript.length /
                (targetDigits?.length ?? 1),
              0.95,
            )
      const update: DetectorUpdate = {
        done: passed,
        progress: speechProgress,
        ...(speechMatched
          ? { recognizedDigits: recognitionState.normalizedTranscript }
          : {}),
        evidence: {
          mouthVariance: mouthActivity.variance,
          mouthActivity: mouthActivity.active ? 1 : 0,
          speechMatchPercent: recognitionState.matchPercentage,
          audioEvidence: hasAudioEvidence ? 1 : 0,
          audioVisualSync: hasAudioVisualSync ? 1 : 0,
        },
      }

      if (speechUnavailable) {
        update.flags = ['SPEECH_UNAVAILABLE']
      }
      if (passed) {
        update.passed = true
        update.progress = 1
      }
      return update
    },

    retrySpeechRecognition(provider) {
      if (targetDigits !== null) {
        if (provider) {
          speechProvider = provider
        }
        mouthDetector.reset()
        mouthActivityTimestamps = []
        startVerification()
      }
    },

    dispose() {
      speechMatcher?.stop()
      localSpeechMatcher.stop()
      audioEvidenceMonitor.stop()
    },
  }
}
