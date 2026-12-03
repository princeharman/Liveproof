import assert from 'node:assert/strict'
import test from 'node:test'
import {
  calculateMatchPercentage,
  createSpeechMatcher,
  normalizeSpokenDigits,
} from './speech.ts'

class MockSpeechRecognition {
  static instances = []

  onresult = null
  onerror = null
  onend = null
  startCount = 0

  constructor() {
    MockSpeechRecognition.instances.push(this)
  }

  start() {
    this.startCount += 1
  }

  abort() {}
}

function installSpeechWindow() {
  const previousWindow = globalThis.window
  let scheduledCallback = null
  globalThis.window = {
    SpeechRecognition: MockSpeechRecognition,
    setTimeout(callback) {
      scheduledCallback = callback
      return 1
    },
    clearTimeout() {
      scheduledCallback = null
    },
  }
  MockSpeechRecognition.instances = []

  return {
    runScheduledCallback() {
      const callback = scheduledCallback
      scheduledCallback = null
      callback?.()
    },
    restore() {
      if (previousWindow === undefined) {
        delete globalThis.window
      } else {
        globalThis.window = previousWindow
      }
    },
  }
}

test('normalizes spoken digit words and numeric transcripts', () => {
  assert.equal(normalizeSpokenDigits('one two three four'), '1234')
  assert.equal(normalizeSpokenDigits('one 2 three 4'), '1234')
  assert.equal(calculateMatchPercentage('1234', '1234'), 100)
})

test('restarts speech recognition when the browser ends without speech', () => {
  const browser = installSpeechWindow()
  try {
    const states = []
    const matcher = createSpeechMatcher()
    matcher.start('1234', (state) => states.push(state))

    assert.equal(MockSpeechRecognition.instances.length, 1)
    const firstRecognition = MockSpeechRecognition.instances[0]
    assert.equal(firstRecognition.startCount, 1)
    assert.equal(firstRecognition.lang, 'en-IN')
    assert.equal(firstRecognition.continuous, true)
    assert.equal(firstRecognition.interimResults, true)

    firstRecognition.onerror({ error: 'no-speech' })
    assert.match(states.at(-1).message, /no speech detected/i)
    firstRecognition.onend()
    assert.equal(states.at(-1).status, 'listening')
    assert.match(states.at(-1).message, /reconnecting/i)

    browser.runScheduledCallback()
    assert.equal(MockSpeechRecognition.instances.length, 2)
    assert.equal(MockSpeechRecognition.instances[1].startCount, 1)
    matcher.stop()
  } finally {
    browser.restore()
  }
})

test('reports browser speech permission errors for user retry', () => {
  const browser = installSpeechWindow()
  try {
    const states = []
    const matcher = createSpeechMatcher()
    matcher.start('1234', (state) => states.push(state))
    MockSpeechRecognition.instances[0].onerror({ error: 'not-allowed' })

    assert.equal(states.at(-1).status, 'denied')
    assert.match(states.at(-1).message, /microphone access/i)
    matcher.stop()
  } finally {
    browser.restore()
  }
})

test('reports browser network errors with a retry message', () => {
  const browser = installSpeechWindow()
  try {
    const states = []
    const matcher = createSpeechMatcher()
    matcher.start('1234', (state) => states.push(state))
    MockSpeechRecognition.instances[0].onerror({ error: 'network' })

    assert.equal(states.at(-1).status, 'unavailable')
    assert.match(states.at(-1).message, /internet connection/i)
    assert.match(states.at(-1).message, /try listening again/i)

    matcher.start('1234', (state) => states.push(state))
    assert.equal(MockSpeechRecognition.instances.length, 2)
    assert.equal(states.at(-1).status, 'listening')
    matcher.stop()
  } finally {
    browser.restore()
  }
})

test('reports aborted recognition with a retry message', () => {
  const browser = installSpeechWindow()
  try {
    const states = []
    const matcher = createSpeechMatcher()
    matcher.start('1234', (state) => states.push(state))
    MockSpeechRecognition.instances[0].onerror({ error: 'aborted' })

    assert.equal(states.at(-1).status, 'unavailable')
    assert.match(states.at(-1).message, /stopped before the digits/i)
    assert.match(states.at(-1).message, /try listening again/i)
  } finally {
    browser.restore()
  }
})

test('reports local on-device recognition when browser speech is unsupported', () => {
  const browser = installSpeechWindow()
  try {
    globalThis.window.SpeechRecognition = undefined
    const states = []
    createSpeechMatcher().start('1234', (state) => states.push(state))

    assert.equal(states.at(-1).status, 'unavailable')
    assert.match(states.at(-1).message, /on-device speech recognition/i)
    assert.doesNotMatch(states.at(-1).message, /mouth movement/i)
  } finally {
    browser.restore()
  }
})

test('matches spoken digits from browser recognition results', () => {
  const browser = installSpeechWindow()
  try {
    const states = []
    const matcher = createSpeechMatcher()
    matcher.start('1234', (state) => states.push(state))
    MockSpeechRecognition.instances[0].onresult({
      results: [[{ transcript: 'one two three four' }]],
    })

    assert.equal(states.at(-1).status, 'matched')
    assert.equal(states.at(-1).normalizedTranscript, '1234')
    matcher.stop()
  } finally {
    browser.restore()
  }
})
