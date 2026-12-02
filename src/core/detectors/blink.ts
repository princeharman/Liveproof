import {
  createBlinkDetectorState,
  updateBlinkDetector,
} from './blinkDetector'
import type { Detector } from './types'

export function createBlinkDetector(): Detector {
  let state = createBlinkDetectorState()

  return {
    reset(challenge) {
      if (challenge.type !== 'blink') {
        throw new Error('Blink detector requires a blink challenge.')
      }

      state = createBlinkDetectorState()
    },

    update(signals) {
      const update = updateBlinkDetector(state, {
        timestamp: signals.t,
        facePresent: signals.faceCount > 0,
        leftBlendshape: signals.eyeBlinkLeft,
        rightBlendshape: signals.eyeBlinkRight,
        leftEar: signals.leftEar,
        rightEar: signals.rightEar,
      })
      state = update.state

      const result = {
        done: update.done,
        progress: update.progress,
        evidence: {
          blinks: update.count,
          lastBlinkDurationMs: state.lastBlinkDurationMs,
        },
      }
      if (update.done) {
        return { ...result, passed: true }
      }
      return result
    },
  }
}
