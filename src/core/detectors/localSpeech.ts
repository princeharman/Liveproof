import {
  READ_DIGITS_AUDIO_ACTIVITY_RMS_THRESHOLD,
  READ_DIGITS_IDLE_SEGMENT_MS,
  READ_DIGITS_MAX_AUDIO_SEGMENT_MS,
  READ_DIGITS_MIN_VOICE_DURATION_MS,
  READ_DIGITS_SILENCE_TIMEOUT_MS,
} from '../config.ts'
import {
  calculateMatchPercentage,
  mergeSpokenDigitSegments,
  normalizeSpokenDigits,
  type SpeechRecognitionState,
} from './speech.ts'
import { withBasePath } from '../routes.ts'

type LocalWorkerMessage =
  | { type: 'progress'; progress: number }
  | { type: 'ready' }
  | { type: 'transcription'; id: number; transcript: string }
  | { type: 'error'; id?: number; message: string }

const INITIAL_STATE: SpeechRecognitionState = {
  status: 'idle',
  transcript: '',
  normalizedTranscript: '',
  matchPercentage: 0,
}

const TARGET_SAMPLE_RATE = 16000

export function createLocalSpeechMatcher() {
  let worker: Worker | null = null
  let audioContext: AudioContext | null = null
  let sourceNode: MediaStreamAudioSourceNode | null = null
  let captureNode: AudioWorkletNode | null = null
  let active = false
  let generation = 0
  let nextRequestId = 0
  const pendingRequestIds = new Set<number>()
  let modelReady = false
  let targetDigits: string | null = null
  let accumulatedDigits = ''
  let accumulatedTranscript = ''
  let onStateChange:
    | ((state: SpeechRecognitionState) => void)
    | null = null
  let segmentStartedAt = 0
  let segmentSamples: Float32Array[] = []
  let segmentSampleCount = 0
  let firstVoiceAt: number | null = null
  let lastVoiceAt: number | null = null
  let segmentHasVoice = false

  function stop() {
    active = false
    generation += 1
    if (captureNode) {
      captureNode.port.onmessage = null
      captureNode.disconnect()
      captureNode = null
    }
    if (sourceNode) {
      sourceNode.disconnect()
      sourceNode = null
    }
    segmentSamples = []
    segmentSampleCount = 0

    worker?.terminate()
    worker = null
    const context = audioContext
    audioContext = null
    if (context && context.state !== 'closed') {
      void context.close()
    }
    onStateChange = null
    pendingRequestIds.clear()
    modelReady = false
  }

  function publish(state: SpeechRecognitionState) {
    onStateChange?.(state)
  }

  function fail(message: string) {
    if (!active) return
    publish({
      ...INITIAL_STATE,
      status: 'unavailable',
      message: `On-device speech recognition failed: ${message}. Confirm the local Whisper model files are installed, then retry.`,
    })
    stop()
  }

  function resampleToTargetRate(
    samples: Float32Array,
    inputSampleRate: number,
  ): Float32Array {
    if (inputSampleRate === TARGET_SAMPLE_RATE) {
      return samples
    }

    const outputLength = Math.floor(
      (samples.length * TARGET_SAMPLE_RATE) / inputSampleRate,
    )
    const resampled = new Float32Array(outputLength)
    const step = inputSampleRate / TARGET_SAMPLE_RATE

    for (let index = 0; index < outputLength; index += 1) {
      const sourceIndex = index * step
      const lowerIndex = Math.floor(sourceIndex)
      const upperIndex = Math.min(lowerIndex + 1, samples.length - 1)
      const fraction = sourceIndex - lowerIndex
      resampled[index] =
        samples[lowerIndex] * (1 - fraction) +
        samples[upperIndex] * fraction
    }

    return resampled
  }

  function beginRecordingSegment() {
    segmentStartedAt = performance.now()
    segmentSamples = []
    segmentSampleCount = 0
    firstVoiceAt = null
    lastVoiceAt = null
    segmentHasVoice = false
  }

  function transcribeSegment(
    samples: Float32Array,
    inputSampleRate: number,
    activeGeneration: number,
  ) {
    if (!active || activeGeneration !== generation || !worker) return

    const resampled = resampleToTargetRate(samples, inputSampleRate)
    if (resampled.length === 0) return

    const audioBuffer = new ArrayBuffer(
      resampled.length * Float32Array.BYTES_PER_ELEMENT,
    )
    new Float32Array(audioBuffer).set(resampled)
    const id = ++nextRequestId
    pendingRequestIds.add(id)
    worker.postMessage({ type: 'transcribe', id, audio: audioBuffer }, [
      audioBuffer,
    ])
    publish({
      status: 'listening',
      transcript: '',
      normalizedTranscript: '',
      matchPercentage: 0,
      message: 'Recognizing speech on this device…',
    })
  }

  function finishRecordingSegment(activeGeneration: number) {
    const samples = new Float32Array(segmentSampleCount)
    let offset = 0
    for (const chunk of segmentSamples) {
      samples.set(chunk, offset)
      offset += chunk.length
    }

    const hasEnoughVoice =
      segmentHasVoice &&
      firstVoiceAt !== null &&
      lastVoiceAt !== null &&
      lastVoiceAt - firstVoiceAt >= READ_DIGITS_MIN_VOICE_DURATION_MS
    const sampleRate = audioContext?.sampleRate ?? TARGET_SAMPLE_RATE
    beginRecordingSegment()
    if (hasEnoughVoice) {
      transcribeSegment(samples, sampleRate, activeGeneration)
    }
  }

  function handleAudioProcess(
    inputSamples: Float32Array,
    activeGeneration: number,
  ) {
    if (!active || activeGeneration !== generation) return

    const chunk = new Float32Array(inputSamples)
    segmentSamples.push(chunk)
    segmentSampleCount += chunk.length

    const sumSquares = inputSamples.reduce(
      (sum, sample) => sum + sample * sample,
      0,
    )
    const rms = Math.sqrt(sumSquares / inputSamples.length)
    const sampledAt = performance.now()
    if (rms >= READ_DIGITS_AUDIO_ACTIVITY_RMS_THRESHOLD) {
      segmentHasVoice = true
      firstVoiceAt ??= sampledAt
      lastVoiceAt = sampledAt
    }

    const voiceDurationMs =
      firstVoiceAt === null || lastVoiceAt === null
        ? 0
        : lastVoiceAt - firstVoiceAt
    const silenceElapsedMs =
      lastVoiceAt === null ? 0 : sampledAt - lastVoiceAt
    const voiceSegmentComplete =
      segmentHasVoice &&
      voiceDurationMs >= READ_DIGITS_MIN_VOICE_DURATION_MS &&
      silenceElapsedMs >= READ_DIGITS_SILENCE_TIMEOUT_MS
    const segmentExpired =
      sampledAt - segmentStartedAt >= READ_DIGITS_MAX_AUDIO_SEGMENT_MS
    const idleSegmentExpired =
      !segmentHasVoice &&
      sampledAt - segmentStartedAt >= READ_DIGITS_IDLE_SEGMENT_MS

    if (voiceSegmentComplete || segmentExpired || idleSegmentExpired) {
      finishRecordingSegment(activeGeneration)
    }
  }

  async function connectAudioCapture(
    stream: MediaStream,
    activeGeneration: number,
  ) {
    if (!active || activeGeneration !== generation) return

    try {
      const context = new AudioContext()
      audioContext = context
      const source = context.createMediaStreamSource(stream)
      sourceNode = source

      await context.audioWorklet.addModule(
        withBasePath('/localSpeech.worklet.js'),
      )
      if (
        !active ||
        activeGeneration !== generation ||
        audioContext !== context
      ) {
        return
      }

      const processor = new AudioWorkletNode(
        context,
        'local-speech-capture',
        {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          outputChannelCount: [1],
        },
      )
      captureNode = processor
      processor.port.onmessage = (event: MessageEvent<Float32Array>) => {
        handleAudioProcess(event.data, activeGeneration)
      }
      source.connect(processor)
      processor.connect(context.destination)
      beginRecordingSegment()
      void context.resume().catch((error: unknown) => {
        fail(
          error instanceof Error
            ? error.message
            : 'The browser could not analyze microphone audio.',
        )
      })
    } catch (error) {
      fail(
        error instanceof Error
          ? error.message
          : 'The browser could not capture microphone audio.',
      )
    }
  }

  function start(
    digits: string,
    stream: MediaStream,
    onState: (state: SpeechRecognitionState) => void,
  ) {
    stop()
    const activeGeneration = generation
    active = true
    targetDigits = digits
    accumulatedDigits = ''
    accumulatedTranscript = ''
    onStateChange = onState
    publish({
      ...INITIAL_STATE,
      status: 'listening',
      message:
        'Loading the on-device English speech model. Audio stays on this device.',
    })

    if (typeof Worker === 'undefined') {
      fail('This browser does not support local speech recognition workers')
      return
    }

    try {
      worker = new Worker(
        new URL('./localSpeech.worker.ts', import.meta.url),
        { type: 'module' },
      )
      worker.onmessage = (event: MessageEvent<LocalWorkerMessage>) => {
        if (!active || activeGeneration !== generation) return
        const message = event.data
        if (message.type === 'progress') {
          publish({
            status: 'listening',
            transcript: '',
            normalizedTranscript: '',
            matchPercentage: 0,
            message: `Loading the on-device speech model (${message.progress}%).`,
          })
        } else if (message.type === 'ready') {
          modelReady = true
          publish({
            status: 'listening',
            transcript: '',
            normalizedTranscript: '',
            matchPercentage: 0,
            message: 'On-device speech model ready. Speak the displayed digits.',
          })
        } else if (
          message.type === 'transcription' &&
          pendingRequestIds.delete(message.id)
        ) {
          const segmentDigits = normalizeSpokenDigits(message.transcript)
          const normalizedTranscript =
            targetDigits === null
              ? segmentDigits
              : mergeSpokenDigitSegments(
                  accumulatedDigits,
                  segmentDigits,
                  targetDigits,
                )
          accumulatedDigits = normalizedTranscript
          accumulatedTranscript = [
            accumulatedTranscript,
            message.transcript.trim(),
          ]
            .filter(Boolean)
            .join(' ')
          const matched =
            targetDigits !== null && normalizedTranscript === targetDigits
          const matchPercentage = matched
            ? 100
            : Math.min(
                99,
                calculateMatchPercentage(
                  targetDigits ?? '',
                  normalizedTranscript,
                ),
              )
          publish({
            status: matched ? 'matched' : 'listening',
            transcript: accumulatedTranscript,
            normalizedTranscript,
            matchPercentage,
            message: matched
              ? 'Digits recognized on this device.'
              : 'Speak each digit clearly, one at a time.',
          })
          if (matched) {
            stop()
          } else if (modelReady) {
            publish({
              status: 'listening',
              transcript: accumulatedTranscript,
              normalizedTranscript,
              matchPercentage,
              message:
                'Listening — speak each digit clearly, one at a time.',
            })
          }
        } else if (message.type === 'error') {
          fail(message.message)
        }
      }
      worker.onerror = (event) => {
        fail(event.message || 'The on-device speech worker stopped unexpectedly')
      }
      worker.postMessage({ type: 'load' })

      if (typeof AudioContext === 'undefined') {
        fail('This browser does not support local microphone audio capture')
        return
      }
      void connectAudioCapture(stream, activeGeneration)
    } catch (error) {
      fail(
        error instanceof Error
          ? error.message
          : 'On-device speech recognition could not start.',
      )
    }
  }

  return { start, stop }
}
