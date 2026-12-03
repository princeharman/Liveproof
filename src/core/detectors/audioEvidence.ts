import {
  READ_DIGITS_AUDIO_ACTIVITY_RMS_THRESHOLD,
  READ_DIGITS_AUDIO_SAMPLE_INTERVAL_MS,
  READ_DIGITS_AV_SYNC_WINDOW_MS,
  READ_DIGITS_SYNC_LOOKBACK_MS,
} from '../config.ts'

export type MicrophoneStatus =
  | 'pending'
  | 'ready'
  | 'unavailable'
  | 'denied'

export interface MicrophoneState {
  status: MicrophoneStatus
  stream?: MediaStream
  message?: string
}

export function createAudioEvidenceMonitor() {
  let stream: MediaStream | null = null
  let context: AudioContext | null = null
  let sampleIntervalId: number | null = null
  let generation = 0
  let activityTimestamps: number[] = []

  function stop() {
    generation += 1
    if (sampleIntervalId !== null) {
      window.clearInterval(sampleIntervalId)
      sampleIntervalId = null
    }

    stream?.getTracks().forEach((track) => track.stop())
    stream = null

    const activeContext = context
    context = null
    if (activeContext && activeContext.state !== 'closed') {
      void activeContext.close()
    }
  }

  function start(onStateChange: (state: MicrophoneState) => void) {
    stop()
    activityTimestamps = []
    const activeGeneration = generation

    function fail(status: 'unavailable' | 'denied', message: string) {
      if (activeGeneration !== generation) return
      stop()
      onStateChange({ status, message })
    }

    onStateChange({ status: 'pending', message: 'Checking microphone access…' })

    const mediaDevices = navigator.mediaDevices
    if (!mediaDevices?.getUserMedia) {
      fail(
        'unavailable',
        'Microphone audio evidence is unavailable in this browser. Read-digits verification is blocked; enable a microphone and retry.',
      )
      return
    }

    void mediaDevices
      .getUserMedia({
        audio: {
          autoGainControl: true,
          channelCount: { ideal: 1 },
          echoCancellation: true,
          noiseSuppression: true,
        },
        video: false,
      })
      .then(async (audioStream) => {
        if (activeGeneration !== generation) {
          audioStream.getTracks().forEach((track) => track.stop())
          return
        }

        stream = audioStream
        const AudioContextConstructor = window.AudioContext
        if (!AudioContextConstructor) {
          fail(
            'unavailable',
            'Microphone audio analysis is unavailable in this browser. Read-digits verification is blocked; retry in a supported browser.',
          )
          return
        }

        try {
          const audioContext = new AudioContextConstructor()
          context = audioContext
          const analyser = audioContext.createAnalyser()
          analyser.fftSize = 1024
          const samples = new Float32Array(analyser.fftSize)
          audioContext.createMediaStreamSource(audioStream).connect(analyser)
          await audioContext.resume()
          if (activeGeneration !== generation) return

          sampleIntervalId = window.setInterval(() => {
            if (activeGeneration !== generation) return
            analyser.getFloatTimeDomainData(samples)
            const rms = Math.sqrt(
              samples.reduce((sum, sample) => sum + sample * sample, 0) /
                samples.length,
            )
            const sampledAt = performance.now()
            if (rms >= READ_DIGITS_AUDIO_ACTIVITY_RMS_THRESHOLD) {
              activityTimestamps.push(sampledAt)
            }

            const oldestRelevantSample =
              sampledAt -
              READ_DIGITS_SYNC_LOOKBACK_MS -
              READ_DIGITS_AV_SYNC_WINDOW_MS
            activityTimestamps = activityTimestamps.filter(
              (timestamp) => timestamp >= oldestRelevantSample,
            )
          }, READ_DIGITS_AUDIO_SAMPLE_INTERVAL_MS)

          onStateChange({
            status: 'ready',
            stream: audioStream,
            message: 'Microphone ready. Speak the displayed digits aloud.',
          })
        } catch (error) {
          fail(
            'unavailable',
            `Microphone audio analysis could not start: ${error instanceof Error ? error.message : String(error)}. Read-digits verification is blocked; retry.`,
          )
        }
      })
      .catch((error: unknown) => {
        const denied =
          error instanceof Error &&
          (error.name === 'NotAllowedError' ||
            error.name === 'PermissionDeniedError' ||
            error.name === 'SecurityError')
        fail(
          denied ? 'denied' : 'unavailable',
          denied
            ? 'Microphone access was denied. Allow microphone access for this site, then choose Try listening again.'
            : `Microphone audio evidence could not start: ${error instanceof Error ? error.message : String(error)}. Read-digits verification is blocked; retry.`,
        )
      })
  }

  return {
    start,
    stop,
    getActivityTimestamps: () => activityTimestamps,
  }
}
