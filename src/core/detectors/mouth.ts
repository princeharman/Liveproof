import {
  MOUTH_ACTIVITY_VARIANCE_THRESHOLD,
  MOUTH_ACTIVITY_WINDOW_SIZE,
} from '../config.ts'
import type { Signals } from '../../types'

export interface MouthActivity {
  active: boolean
  progress: number
  variance: number
}

export function createMouthDetector() {
  const jawSamples: number[] = []

  return {
    reset() {
      jawSamples.length = 0
    },

    update(signals: Signals): MouthActivity {
      jawSamples.push(signals.jawOpen)
      if (jawSamples.length > MOUTH_ACTIVITY_WINDOW_SIZE) {
        jawSamples.shift()
      }

      const mean =
        jawSamples.reduce((sum, sample) => sum + sample, 0) / jawSamples.length
      const variance =
        jawSamples.reduce((sum, sample) => sum + (sample - mean) ** 2, 0) /
        jawSamples.length

      const active = variance > MOUTH_ACTIVITY_VARIANCE_THRESHOLD

      return {
        active,
        progress: active
          ? Math.min(variance / MOUTH_ACTIVITY_VARIANCE_THRESHOLD, 1)
          : 0,
        variance,
      }
    },
  }
}
