import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createBlinkDetectorState,
  updateBlinkDetector,
} from './blinkDetector.ts'

function observe(state, timestamp, values) {
  return updateBlinkDetector(state, {
    timestamp,
    facePresent: true,
    ...values,
  }).state
}

function calibratedBlendshapeState() {
  let state = createBlinkDetectorState()
  for (let timestamp = 0; timestamp <= 1200; timestamp += 50) {
    state = observe(state, timestamp, {
      leftBlendshape: 0.05,
      rightBlendshape: 0.05,
    })
  }
  return state
}

function blink(state, startAt, closeValue = 0.85, openValue = 0.05) {
  for (let timestamp = startAt; timestamp <= startAt + 100; timestamp += 50) {
    state = observe(state, timestamp, {
      leftBlendshape: closeValue,
      rightBlendshape: closeValue,
    })
  }
  for (
    let timestamp = startAt + 150;
    timestamp <= startAt + 300;
    timestamp += 50
  ) {
    state = observe(state, timestamp, {
      leftBlendshape: openValue,
      rightBlendshape: openValue,
    })
  }
  return state
}

test('counts exactly two bilateral blinks and stops at the required count', () => {
  let state = calibratedBlendshapeState()
  state = blink(state, 1250)
  assert.equal(state.count, 1)

  state = blink(state, 1800)
  assert.equal(state.count, 2)

  state = blink(state, 2400)
  assert.equal(state.count, 2)
})

test('does not count partial closures or slow squints', () => {
  let state = calibratedBlendshapeState()
  for (let timestamp = 1250; timestamp <= 1550; timestamp += 50) {
    state = observe(state, timestamp, {
      leftBlendshape: 0.4,
      rightBlendshape: 0.4,
    })
  }
  assert.equal(state.count, 0)

  for (let timestamp = 1600; timestamp <= 2100; timestamp += 50) {
    state = observe(state, timestamp, {
      leftBlendshape: 0.85,
      rightBlendshape: 0.85,
    })
  }
  state = observe(state, 2150, {
    leftBlendshape: 0.05,
    rightBlendshape: 0.05,
  })
  assert.equal(state.count, 0)
})

test('enforces cooldown between counted blinks', () => {
  let state = calibratedBlendshapeState()
  state = blink(state, 1250)
  assert.equal(state.count, 1)

  state = blink(state, 1600)
  assert.equal(state.count, 1)
})

test('falls back to eye aspect ratio when blendshapes are unavailable', () => {
  let state = createBlinkDetectorState()
  for (let timestamp = 0; timestamp <= 1200; timestamp += 50) {
    state = observe(state, timestamp, { leftEar: 0.3, rightEar: 0.3 })
  }

  for (let timestamp = 1250; timestamp <= 1350; timestamp += 50) {
    state = observe(state, timestamp, { leftEar: 0.14, rightEar: 0.14 })
  }
  for (let timestamp = 1400; timestamp <= 1550; timestamp += 50) {
    state = observe(state, timestamp, { leftEar: 0.3, rightEar: 0.3 })
  }

  assert.equal(state.count, 1)
})
