import {
  ANTI_SPOOF_FACE_LOST_CRITICAL_MS,
  ANTI_SPOOF_FACE_ABSENT_WINDOW_RATIO,
  ANTI_SPOOF_HEAD_POSE_DELTA_DEGREES,
  ANTI_SPOOF_LANDMARK_VARIANCE_MAX,
  ANTI_SPOOF_MAX_SIGNAL_GAP_MS,
  ANTI_SPOOF_MULTI_FACE_MS,
  ANTI_SPOOF_MULTI_FACE_CRITICAL_MS,
  ANTI_SPOOF_NO_MOTION_MS,
  ANTI_SPOOF_TOO_FAST_MS,
  PRECHECK_BRIGHTNESS_MAX,
  PRECHECK_BRIGHTNESS_MIN,
} from './config'
import {
  BLINK_BLENDSHAPE_CLOSE_THRESHOLD,
  BLINK_BLENDSHAPE_OPEN_THRESHOLD,
  BLINK_MAX_DURATION_MS,
  BLINK_MIN_DURATION_MS,
} from './detectors/blinkDetector'
import type { Signals } from '../types'

export type AntiSpoofFlagCode =
  | 'MULTI_FACE'
  | 'FACE_LOST'
  | 'FACE_LOST_LONG'
  | 'NO_MOTION'
  | 'TOO_FAST'
  | 'LOW_LIGHT'
  | 'GLARE'
  | 'UNNATURAL_BLINK'

export type AntiSpoofSeverity = 'warning' | 'critical'

export interface AntiSpoofFlag {
  code: AntiSpoofFlagCode
  severity: AntiSpoofSeverity
  message: string
  detectedAt: number
}

export interface AntiSpoofReport {
  flags: AntiSpoofFlag[]
  sessionDurationMs: number
  faceLostDurationMs: number
  multiFaceDurationMs: number
  lowLightDurationMs: number
  glareDurationMs: number
  motionDurationMs: number
}

interface FacePresenceSample {
  timestamp: number
  present: boolean
}

export class AntiSpoofMonitor {
  private readonly flags = new Map<AntiSpoofFlagCode, AntiSpoofFlag>()
  private lastSignalAt: number | null = null
  private previousFaceCount = 0
  private previousBrightness: number | null = null
  private previousBrightnessValid = false
  private previousMotionObserved = false
  private previousPose: { yaw: number; pitch: number; roll: number } | null = null
  private previousBlinkScore: number | null = null
  private faceLostSince: number | null = null
  private multiFaceSince: number | null = null
  private facePresenceWindow: FacePresenceSample[] = []
  private blinkStartedAt: number | null = null
  private sessionDurationMs = 0
  private faceLostDurationMs = 0
  private multiFaceDurationMs = 0
  private lowLightDurationMs = 0
  private glareDurationMs = 0
  private motionDurationMs = 0

  update(signals: Signals): AntiSpoofFlag[] {
    const rawDelta =
      this.lastSignalAt === null ? 0 : signals.t - this.lastSignalAt
    const isSignalGap =
      rawDelta < 0 || rawDelta > ANTI_SPOOF_MAX_SIGNAL_GAP_MS
    const elapsedMs = isSignalGap ? 0 : Math.max(0, rawDelta)

    if (elapsedMs > 0) {
      this.accumulatePreviousState(elapsedMs)
    }

    if (isSignalGap) {
      this.faceLostSince = null
      this.multiFaceSince = null
      this.facePresenceWindow = []
      this.previousMotionObserved = false
      this.previousPose = null
      this.blinkStartedAt = null
    }

    this.updateFaceFlags(signals)
    this.updateMotionFlags(signals)
    this.updateEnvironmentFlags(signals)
    this.updateBlinkFlags(signals, isSignalGap)

    this.lastSignalAt = signals.t
    this.previousFaceCount = signals.faceCount
    this.previousBrightness = signals.brightness
    this.previousBrightnessValid = signals.brightnessValid !== false
    this.previousBlinkScore = signals.blinkScore

    return this.getFlags()
  }

  recordChallengeCompletion(latencyMs: number, timestamp: number): void {
    if (latencyMs < ANTI_SPOOF_TOO_FAST_MS) {
      this.addFlag(
        'TOO_FAST',
        'warning',
        'A challenge was completed unusually quickly.',
        timestamp,
      )
    }
  }

  getFlags(): AntiSpoofFlag[] {
    return [...this.flags.values()]
  }

  getReport(): AntiSpoofReport {
    return {
      flags: this.getFlags(),
      sessionDurationMs: this.sessionDurationMs,
      faceLostDurationMs: this.faceLostDurationMs,
      multiFaceDurationMs: this.multiFaceDurationMs,
      lowLightDurationMs: this.lowLightDurationMs,
      glareDurationMs: this.glareDurationMs,
      motionDurationMs: this.motionDurationMs,
    }
  }

  private accumulatePreviousState(elapsedMs: number): void {
    this.sessionDurationMs += elapsedMs

    if (this.previousFaceCount < 1) {
      this.faceLostDurationMs += elapsedMs
    } else if (this.previousFaceCount > 1) {
      this.multiFaceDurationMs += elapsedMs
    }

    if (this.previousFaceCount === 1 && this.previousMotionObserved) {
      this.motionDurationMs += elapsedMs
    }

    if (!this.previousBrightnessValid || this.previousBrightness === null) {
      return
    }

    if (this.previousBrightness < PRECHECK_BRIGHTNESS_MIN) {
      this.lowLightDurationMs += elapsedMs
    } else if (this.previousBrightness > PRECHECK_BRIGHTNESS_MAX) {
      this.glareDurationMs += elapsedMs
    }
  }

  private updateFaceFlags(signals: Signals): void {
    if (signals.faceCount >= 1 && this.faceLostSince !== null) {
      const lostDurationMs = signals.t - this.faceLostSince
      if (lostDurationMs >= ANTI_SPOOF_FACE_LOST_CRITICAL_MS) {
        this.addFlag(
          'FACE_LOST_LONG',
          'critical',
          `No face was detected for at least ${ANTI_SPOOF_FACE_LOST_CRITICAL_MS / 1000} seconds.`,
          signals.t,
        )
        this.flags.delete('FACE_LOST')
      } else {
        this.addFlag(
          'FACE_LOST',
          'warning',
          'The face was briefly lost during verification.',
          signals.t,
        )
      }
      this.faceLostSince = null
    }

    if (signals.faceCount > 1) {
      this.multiFaceSince ??= signals.t
      const durationMs = signals.t - this.multiFaceSince
      if (durationMs >= ANTI_SPOOF_MULTI_FACE_CRITICAL_MS) {
        this.addFlag(
          'MULTI_FACE',
          'critical',
          `A second large face remained visible for over ${ANTI_SPOOF_MULTI_FACE_CRITICAL_MS / 1000} seconds.`,
          signals.t,
        )
      } else if (durationMs >= ANTI_SPOOF_MULTI_FACE_MS) {
        this.addFlag(
          'MULTI_FACE',
          'warning',
          `A second large face was visible for over ${ANTI_SPOOF_MULTI_FACE_MS / 1000} second.`,
          signals.t,
        )
      }
      this.faceLostSince = null
      return
    }

    if (this.multiFaceSince !== null) {
      this.multiFaceSince = null
    }

    if (signals.faceCount < 1) {
      if (this.faceLostSince === null) {
        this.faceLostSince = signals.t
        this.addFlag(
          'FACE_LOST',
          'warning',
          'The face was briefly lost during verification.',
          signals.t,
        )
      }
      if (
        signals.t - this.faceLostSince >= ANTI_SPOOF_FACE_LOST_CRITICAL_MS
      ) {
        this.addFlag(
          'FACE_LOST_LONG',
          'critical',
          `No face was detected for at least ${ANTI_SPOOF_FACE_LOST_CRITICAL_MS / 1000} seconds.`,
          signals.t,
        )
        this.flags.delete('FACE_LOST')
      }
      return
    }
  }

  private updateMotionFlags(signals: Signals): void {
    const variance = signals.landmarkVariance
    const hasLandmarkMovement =
      typeof variance === 'number' &&
      Number.isFinite(variance) &&
      variance > ANTI_SPOOF_LANDMARK_VARIANCE_MAX
    const hasPoseMovement =
      this.previousPose !== null &&
      Math.max(
        Math.abs(signals.yaw - this.previousPose.yaw),
        Math.abs(signals.pitch - this.previousPose.pitch),
        Math.abs(signals.roll - this.previousPose.roll),
      ) >= ANTI_SPOOF_HEAD_POSE_DELTA_DEGREES

    this.previousMotionObserved =
      signals.faceCount === 1 && (hasLandmarkMovement || hasPoseMovement)
    this.previousPose =
      signals.faceCount === 1
        ? { yaw: signals.yaw, pitch: signals.pitch, roll: signals.roll }
        : null

    this.facePresenceWindow.push({
      timestamp: signals.t,
      present: signals.faceCount > 0,
    })
    const windowStart = signals.t - ANTI_SPOOF_NO_MOTION_MS
    this.facePresenceWindow = this.facePresenceWindow.filter(
      (sample) => sample.timestamp >= windowStart,
    )
    const firstSample = this.facePresenceWindow[0]
    if (
      !firstSample ||
      signals.t - firstSample.timestamp < ANTI_SPOOF_NO_MOTION_MS
    ) {
      return
    }

    let absentDurationMs = 0
    for (let index = 0; index < this.facePresenceWindow.length; index += 1) {
      const sample = this.facePresenceWindow[index]
      const next = this.facePresenceWindow[index + 1]
      const intervalEnd = next?.timestamp ?? signals.t
      if (!sample.present) {
        absentDurationMs += Math.max(
          0,
          Math.min(intervalEnd, signals.t) - Math.max(sample.timestamp, windowStart),
        )
      }
    }

    if (
      absentDurationMs / ANTI_SPOOF_NO_MOTION_MS >=
      ANTI_SPOOF_FACE_ABSENT_WINDOW_RATIO
    ) {
      this.addFlag(
        'NO_MOTION',
        'critical',
        `The face was absent for most of a ${ANTI_SPOOF_NO_MOTION_MS / 1000}-second observation window.`,
        signals.t,
      )
    }
  }

  private updateEnvironmentFlags(signals: Signals): void {
    if (signals.brightnessValid === false) {
      return
    }

    if (signals.brightness < PRECHECK_BRIGHTNESS_MIN) {
      this.addFlag(
        'LOW_LIGHT',
        'warning',
        'Lighting became too dim for reliable verification.',
        signals.t,
      )
    } else if (signals.brightness > PRECHECK_BRIGHTNESS_MAX) {
      this.addFlag(
        'GLARE',
        'warning',
        'Lighting became too bright or washed out.',
        signals.t,
      )
    }
  }

  private updateBlinkFlags(signals: Signals, isSignalGap: boolean): void {
    if (isSignalGap) {
      return
    }

    const previousScore = this.previousBlinkScore
    if (previousScore !== null) {
      const blinkStarted =
        previousScore <= BLINK_BLENDSHAPE_OPEN_THRESHOLD &&
        signals.blinkScore > BLINK_BLENDSHAPE_CLOSE_THRESHOLD
      const blinkEnded =
        previousScore >= BLINK_BLENDSHAPE_CLOSE_THRESHOLD &&
        signals.blinkScore < BLINK_BLENDSHAPE_OPEN_THRESHOLD

      if (blinkStarted) {
        this.blinkStartedAt = signals.t
      } else if (blinkEnded && this.blinkStartedAt !== null) {
        const durationMs = signals.t - this.blinkStartedAt
        if (
          durationMs < BLINK_MIN_DURATION_MS ||
          durationMs > BLINK_MAX_DURATION_MS
        ) {
          this.addFlag(
            'UNNATURAL_BLINK',
            'warning',
            'A blink duration was outside the expected range.',
            signals.t,
          )
        }
        this.blinkStartedAt = null
      }
    }

    if (
      this.blinkStartedAt !== null &&
      signals.t - this.blinkStartedAt > BLINK_MAX_DURATION_MS
    ) {
      this.addFlag(
        'UNNATURAL_BLINK',
        'warning',
        'A blink remained closed longer than expected.',
        signals.t,
      )
      this.blinkStartedAt = null
    }
  }

  private addFlag(
    code: AntiSpoofFlagCode,
    severity: AntiSpoofSeverity,
    message: string,
    detectedAt: number,
  ): void {
    const existing = this.flags.get(code)
    if (
      !existing ||
      (existing.severity === 'warning' && severity === 'critical')
    ) {
      this.flags.set(code, { code, severity, message, detectedAt })
    }
  }
}
