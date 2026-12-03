import assert from 'node:assert/strict'
import test from 'node:test'
import { createReadDigitsDetector } from './readDigits.ts'
import { scoreSession } from '../scoring.ts'

const challenge = { type: 'READ_DIGITS', targetDigits: '1234' }
const cleanSessionReport = {
  flags: [],
  sessionDurationMs: 1000,
  faceLostDurationMs: 0,
  multiFaceDurationMs: 0,
  lowLightDurationMs: 0,
  glareDurationMs: 0,
  motionDurationMs: 1000,
}

class MockSpeechRecognition {
  static instances = []

  onresult = null
  onerror = null
  onend = null

  constructor() {
    MockSpeechRecognition.instances.push(this)
  }

  start() {}

  abort() {}
}

class MockAnalyser {
  fftSize = 1024
  amplitude = 0

  getFloatTimeDomainData(samples) {
    samples.fill(this.amplitude)
  }
}

class MockAudioContext {
  static instances = []

  state = 'running'
  sampleRate = 48000
  analyser = new MockAnalyser()
  processor = null
  destination = {}
  audioWorklet = {
    addModule: async (url) => {
      assert.equal(url, '/localSpeech.worklet.js')
    },
  }

  constructor() {
    MockAudioContext.instances.push(this)
  }

  createAnalyser() {
    return this.analyser
  }

  createMediaStreamSource() {
    return { connect() {}, disconnect() {} }
  }

  processAudio(amplitude) {
    if (!this.processor?.port.onmessage) return
    const input = new Float32Array(128).fill(amplitude)
    this.processor.port.onmessage({ data: input })
  }

  resume() {
    return Promise.resolve()
  }

  decodeAudioData() {
    const samples = new Float32Array(16000).fill(0.1)
    return Promise.resolve({
      length: samples.length,
      numberOfChannels: 1,
      sampleRate: 16000,
      getChannelData: () => samples,
    })
  }

  close() {
    this.state = 'closed'
    return Promise.resolve()
  }
}

class MockAudioWorkletNode {
  static instances = []

  disconnected = false
  port = { onmessage: null }

  constructor(context, name, options) {
    assert.ok(context instanceof MockAudioContext)
    assert.equal(name, 'local-speech-capture')
    assert.deepEqual(options.outputChannelCount, [1])
    context.processor = this
    MockAudioWorkletNode.instances.push(this)
  }

  connect() {}

  disconnect() {
    this.disconnected = true
  }
}

class MockWorker {
  static instances = []

  onmessage = null
  onerror = null
  transcriptionId = null
  terminated = false

  constructor() {
    MockWorker.instances.push(this)
  }

  postMessage(message) {
    if (message.type === 'load') {
      this.onmessage?.({ data: { type: 'ready' } })
    } else {
      this.transcriptionId = message.id
    }
  }

  returnTranscript(transcript) {
    const id = this.transcriptionId
    this.transcriptionId = null
    this.onmessage?.({
      data: {
        type: 'transcription',
        id,
        transcript,
      },
    })
  }

  terminate() {
    this.terminated = true
  }
}

function installBrowser({
  getUserMedia = async () => ({
    getTracks: () => [{ stop() {} }],
  }),
  speechRecognition = MockSpeechRecognition,
  localASR = false,
} = {}) {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const previousNavigator = Object.getOwnPropertyDescriptor(
    globalThis,
    'navigator',
  )
  const previousAudioContext = Object.getOwnPropertyDescriptor(
    globalThis,
    'AudioContext',
  )
  const previousAudioWorkletNode = Object.getOwnPropertyDescriptor(
    globalThis,
    'AudioWorkletNode',
  )
  const previousWorker = Object.getOwnPropertyDescriptor(globalThis, 'Worker')
  let nextIntervalId = 0
  const intervalCallbacks = new Map()
  const mockWindow = {
    SpeechRecognition: speechRecognition,
    AudioContext: MockAudioContext,
    setTimeout() {
      return 1
    },
    clearTimeout() {},
    setInterval(callback) {
      nextIntervalId += 1
      intervalCallbacks.set(nextIntervalId, callback)
      return nextIntervalId
    },
    clearInterval(id) {
      intervalCallbacks.delete(id)
    },
  }

  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: mockWindow,
  })
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { mediaDevices: { getUserMedia } },
  })
  if (localASR) {
    Object.defineProperty(globalThis, 'AudioContext', {
      configurable: true,
      value: MockAudioContext,
    })
    Object.defineProperty(globalThis, 'AudioWorkletNode', {
      configurable: true,
      value: MockAudioWorkletNode,
    })
    Object.defineProperty(globalThis, 'Worker', {
      configurable: true,
      value: MockWorker,
    })
  }
  MockSpeechRecognition.instances = []
  MockAudioContext.instances = []
  MockAudioWorkletNode.instances = []
  MockWorker.instances = []

  return {
    sampleAudio(amplitude) {
      assert.ok(
        MockAudioContext.instances.length > 0,
        'microphone analyser should be initialized',
      )
      for (const context of MockAudioContext.instances) {
        context.analyser.amplitude = amplitude
        context.processAudio(amplitude)
      }
      for (const callback of intervalCallbacks.values()) {
        callback()
      }
    },
    get recognition() {
      return MockSpeechRecognition.instances.at(-1)
    },
    get worker() {
      return MockWorker.instances.at(-1)
    },
    async waitForTranscription() {
      for (let attempt = 0; attempt < 20; attempt += 1) {
        if (MockWorker.instances.at(-1)?.transcriptionId !== null) return
        await new Promise((resolve) => setImmediate(resolve))
      }
      assert.fail('on-device transcriber did not receive an audio segment')
    },
    restore() {
      if (previousWindow) {
        Object.defineProperty(globalThis, 'window', previousWindow)
      } else {
        delete globalThis.window
      }
      if (previousNavigator) {
        Object.defineProperty(globalThis, 'navigator', previousNavigator)
      } else {
        delete globalThis.navigator
      }
      for (const [key, descriptor] of [
        ['AudioContext', previousAudioContext],
        ['AudioWorkletNode', previousAudioWorkletNode],
        ['Worker', previousWorker],
      ]) {
        if (descriptor) {
          Object.defineProperty(globalThis, key, descriptor)
        } else {
          delete globalThis[key]
        }
      }
    },
  }
}

async function settleAudioStartup() {
  await new Promise((resolve) => setImmediate(resolve))
  await new Promise((resolve) => setImmediate(resolve))
}

function updateMouth(detector, count = 16) {
  let result
  for (let index = 0; index < count; index += 1) {
    result = detector.update({
      t: performance.now(),
      faceCount: 1,
      yaw: 0,
      pitch: 0,
      roll: 0,
      blinkScore: 0,
      jawOpen: index % 2 === 0 ? 0.1 : 0.9,
      smile: 0,
      brightness: 100,
      fps: 30,
    })
  }
  return result
}

function recognizeDigits(transcript) {
  const recognition = MockSpeechRecognition.instances.at(-1)
  assert.ok(recognition, 'speech recognition should be running')
  recognition.onresult({
    results: [[{ transcript }]],
  })
}

test('silent mouth movement never passes without spoken digits or audio', async () => {
  const browser = installBrowser()
  const detector = createReadDigitsDetector()
  try {
    detector.reset({ type: 'readDigits', targetDigits: '1234' })
    await settleAudioStartup()

    const result = updateMouth(detector)
    assert.equal(result.done, false)
    assert.notEqual(result.passed, true)
    assert.equal(result.progress, 0)
    assert.equal(result.evidence.speechMatchPercent, 0)
    assert.equal(result.evidence.audioEvidence, 0)
    assert.equal(result.evidence.audioVisualSync, 0)
    assert.equal(
      scoreSession(
        [challenge],
        [{ index: 0, challenge, latencyMs: 5000, result }],
        cleanSessionReport,
      ).verdict,
      'FAIL',
    )
  } finally {
    detector.dispose()
    browser.restore()
  }
})

test('random audio and mouth movement without recognized digits never pass', async () => {
  const browser = installBrowser()
  const detector = createReadDigitsDetector()
  try {
    detector.reset({ type: 'readDigits', targetDigits: challenge.targetDigits })
    await settleAudioStartup()
    browser.sampleAudio(0.1)
    await new Promise((resolve) => setTimeout(resolve, 45))
    browser.sampleAudio(0.1)

    const result = updateMouth(detector)
    assert.equal(result.done, false)
    assert.notEqual(result.passed, true)
    assert.equal(result.progress, 0)
    assert.equal(result.evidence.speechMatchPercent, 0)
    assert.equal(result.evidence.audioEvidence, 0)
  } finally {
    detector.dispose()
    browser.restore()
  }
})

test('incorrect spoken digits never pass even with synchronized audio and mouth movement', async () => {
  const browser = installBrowser()
  const detector = createReadDigitsDetector(undefined, 'browser')
  try {
    detector.reset({ type: 'readDigits', targetDigits: '1234' })
    await settleAudioStartup()
    browser.sampleAudio(0.1)
    await new Promise((resolve) => setTimeout(resolve, 45))
    browser.sampleAudio(0.1)
    updateMouth(detector)
    recognizeDigits('one two three five')

    const result = updateMouth(detector)
    assert.equal(result.done, false)
    assert.notEqual(result.passed, true)
    assert.notEqual(result.evidence.speechMatchPercent, 100)
  } finally {
    detector.dispose()
    browser.restore()
  }
})

test('a correct transcript without microphone audio does not pass', async () => {
  const browser = installBrowser()
  const detector = createReadDigitsDetector(undefined, 'browser')
  try {
    detector.reset({ type: 'readDigits', targetDigits: '1234' })
    await settleAudioStartup()
    updateMouth(detector)
    recognizeDigits('one two three four')

    const result = updateMouth(detector)
    assert.equal(result.done, false)
    assert.notEqual(result.passed, true)
    assert.equal(result.evidence.speechMatchPercent, 100)
    assert.equal(result.evidence.audioEvidence, 0)
    assert.equal(result.evidence.audioVisualSync, 0)
  } finally {
    detector.dispose()
    browser.restore()
  }
})

test('audio and mouth movement outside the synchronization window do not pass', async () => {
  const browser = installBrowser()
  const detector = createReadDigitsDetector(undefined, 'browser')
  try {
    detector.reset({ type: 'readDigits', targetDigits: '1234' })
    await settleAudioStartup()
    browser.sampleAudio(0.1)
    await new Promise((resolve) => setTimeout(resolve, 45))
    browser.sampleAudio(0.1)
    await new Promise((resolve) => setTimeout(resolve, 300))
    updateMouth(detector)
    recognizeDigits('one two three four')

    const result = updateMouth(detector)
    assert.equal(result.done, false)
    assert.notEqual(result.passed, true)
    assert.equal(result.evidence.audioEvidence, 1)
    assert.equal(result.evidence.audioVisualSync, 0)
  } finally {
    detector.dispose()
    browser.restore()
  }
})

test('microphone denial blocks verification despite mouth movement', async () => {
  const browser = installBrowser({
    getUserMedia: async () => {
      const error = new Error('Permission denied')
      error.name = 'NotAllowedError'
      throw error
    },
  })
  const detector = createReadDigitsDetector()
  try {
    detector.reset({ type: 'readDigits', targetDigits: '1234' })
    await settleAudioStartup()

    const result = updateMouth(detector)
    assert.equal(result.done, false)
    assert.notEqual(result.passed, true)
    assert.equal(result.progress, 0)
    assert.ok(result.flags.includes('SPEECH_UNAVAILABLE'))
  } finally {
    detector.dispose()
    browser.restore()
  }
})

test('blocks cleanly if on-device recognition APIs are unavailable', async () => {
  const browser = installBrowser({ speechRecognition: null })
  const speechStates = []
  const detector = createReadDigitsDetector(
    (state) => speechStates.push(state),
    'browser',
  )
  try {
    detector.reset({ type: 'readDigits', targetDigits: '1234' })
    await settleAudioStartup()

    const result = updateMouth(detector)
    assert.equal(speechStates.at(-1).status, 'unavailable')
    assert.match(speechStates.at(-1).message, /retry/i)
    assert.doesNotMatch(speechStates.at(-1).message, /mouth movement/i)
    assert.equal(result.done, false)
    assert.notEqual(result.passed, true)
    assert.equal(result.progress, 0)
    assert.ok(result.flags.includes('SPEECH_UNAVAILABLE'))
  } finally {
    detector.dispose()
    browser.restore()
  }
})

test('on-device recognition passes only with the exact recognized digits and synced audio', async () => {
  const browser = installBrowser({
    speechRecognition: null,
    localASR: true,
  })
  const detector = createReadDigitsDetector()
  try {
    detector.reset({ type: 'readDigits', targetDigits: '1234' })
    await settleAudioStartup()

    for (let index = 0; index < 8; index += 1) {
      browser.sampleAudio(0.1)
      updateMouth(detector, 2)
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    for (let index = 0; index < 20; index += 1) {
      browser.sampleAudio(0)
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    await browser.waitForTranscription()
    browser.worker.returnTranscript('one two three four')

    const result = updateMouth(detector)
    assert.equal(result.done, true)
    assert.equal(result.passed, true)
    assert.equal(result.recognizedDigits, '1234')
    assert.equal(result.evidence.speechMatchPercent, 100)
    assert.equal(result.evidence.audioEvidence, 1)
    assert.equal(result.evidence.audioVisualSync, 1)
    assert.equal(MockAudioWorkletNode.instances.at(-1).disconnected, true)
    assert.equal(MockAudioContext.instances.at(-1).state, 'closed')
    assert.equal(
      scoreSession(
        [challenge],
        [{ index: 0, challenge, latencyMs: 5000, result }],
        cleanSessionReport,
      ).verdict,
      'PASS',
    )
  } finally {
    detector.dispose()
    browser.restore()
  }
})

test('on-device recognition combines digit speech across natural pauses', async () => {
  const browser = installBrowser({
    speechRecognition: null,
    localASR: true,
  })
  const speechStates = []
  const detector = createReadDigitsDetector(
    (state) => speechStates.push(state),
  )

  async function speakSegment(transcript) {
    for (let index = 0; index < 8; index += 1) {
      browser.sampleAudio(0.1)
      updateMouth(detector, 2)
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    for (let index = 0; index < 20; index += 1) {
      browser.sampleAudio(0)
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    await browser.waitForTranscription()
    browser.worker.returnTranscript(transcript)
  }

  try {
    detector.reset({ type: 'readDigits', targetDigits: '1234' })
    await settleAudioStartup()

    await speakSegment('one two')
    assert.equal(speechStates.at(-1).status, 'listening')
    assert.equal(speechStates.at(-1).normalizedTranscript, '12')
    assert.ok(speechStates.at(-1).matchPercentage > 0)

    await speakSegment('three four')
    assert.equal(speechStates.at(-1).status, 'matched')
    assert.equal(speechStates.at(-1).normalizedTranscript, '1234')
    assert.equal(updateMouth(detector).passed, true)
  } finally {
    detector.dispose()
    browser.restore()
  }
})

test('on-device default never accesses browser SpeechRecognition', async () => {
  const browser = installBrowser({ localASR: true })
  Object.defineProperty(window, 'SpeechRecognition', {
    configurable: true,
    get() {
      throw new Error('Browser SpeechRecognition must not be accessed')
    },
  })
  Object.defineProperty(window, 'webkitSpeechRecognition', {
    configurable: true,
    get() {
      throw new Error('Browser webkitSpeechRecognition must not be accessed')
    },
  })
  const detector = createReadDigitsDetector()
  try {
    detector.reset({ type: 'readDigits', targetDigits: '1234' })
    await settleAudioStartup()

    assert.equal(MockWorker.instances.length, 1)
    assert.equal(MockSpeechRecognition.instances.length, 0)
  } finally {
    detector.dispose()
    browser.restore()
  }
})

test('correct spoken digits pass only with microphone audio synchronized to mouth movement', async () => {
  const browser = installBrowser()
  const detector = createReadDigitsDetector(undefined, 'browser')
  try {
    detector.reset({ type: 'readDigits', targetDigits: '1234' })
    await settleAudioStartup()
    browser.sampleAudio(0.1)
    await new Promise((resolve) => setTimeout(resolve, 45))
    browser.sampleAudio(0.1)
    updateMouth(detector)
    recognizeDigits('one two three four')

    const result = updateMouth(detector)
    assert.equal(result.done, true)
    assert.equal(result.passed, true)
    assert.equal(result.progress, 1)
    assert.equal(result.evidence.speechMatchPercent, 100)
    assert.equal(result.evidence.audioEvidence, 1)
    assert.equal(result.evidence.mouthActivity, 1)
    assert.equal(result.evidence.audioVisualSync, 1)
    assert.equal(
      scoreSession(
        [challenge],
        [{ index: 0, challenge, latencyMs: 5000, result }],
        cleanSessionReport,
      ).verdict,
      'PASS',
    )
  } finally {
    detector.dispose()
    browser.restore()
  }
})
