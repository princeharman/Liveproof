export const BLINK_BLENDSHAPE_CLOSE_THRESHOLD = 0.5
export const BLINK_BLENDSHAPE_OPEN_THRESHOLD = 0.3
export const BLINK_EAR_CLOSE_THRESHOLD = 0.21
export const BLINK_EAR_OPEN_THRESHOLD = 0.26
export const BLINK_SMOOTHING_WINDOW = 3
export const BLINK_CALIBRATION_DURATION_MS = 1200
export const BLINK_CALIBRATION_OPEN_BLENDSHAPE_MAX = 0.35
export const BLINK_CALIBRATION_OPEN_EAR_MIN = 0.24
export const BLINK_BASELINE_ADJUSTMENT = 0.15
export const BLINK_MIN_DURATION_MS = 80
export const BLINK_MAX_DURATION_MS = 400
export const BLINK_COOLDOWN_MS = 250
export const BLINK_REQUIRED_COUNT = 2

type BlinkMode = 'blendshape' | 'ear'

export interface BlinkObservation {
  timestamp: number
  facePresent: boolean
  leftBlendshape?: number
  rightBlendshape?: number
  leftEar?: number
  rightEar?: number
}

export interface BlinkDetectorState {
  mode: BlinkMode | null
  calibrationStartedAt: number | null
  calibrationComplete: boolean
  calibrationLeft: number[]
  calibrationRight: number[]
  baselineLeft: number | null
  baselineRight: number | null
  samplesLeft: number[]
  samplesRight: number[]
  closedAt: number | null
  ignoreUntilOpen: boolean
  lastBlinkAt: number | null
  lastBlinkDurationMs: number
  count: number
}

export interface BlinkDetectorUpdate {
  state: BlinkDetectorState
  blinkDetected: boolean
  count: number
  progress: number
  done: boolean
}

interface EyeValues {
  mode: BlinkMode
  left: number
  right: number
}

export function createBlinkDetectorState(): BlinkDetectorState {
  return {
    mode: null,
    calibrationStartedAt: null,
    calibrationComplete: false,
    calibrationLeft: [],
    calibrationRight: [],
    baselineLeft: null,
    baselineRight: null,
    samplesLeft: [],
    samplesRight: [],
    closedAt: null,
    ignoreUntilOpen: false,
    lastBlinkAt: null,
    lastBlinkDurationMs: 0,
    count: 0,
  }
}

function isFiniteNumber(value: number | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function getEyeValues(observation: BlinkObservation): EyeValues | null {
  if (
    isFiniteNumber(observation.leftBlendshape) &&
    isFiniteNumber(observation.rightBlendshape)
  ) {
    return {
      mode: 'blendshape',
      left: observation.leftBlendshape,
      right: observation.rightBlendshape,
    }
  }

  if (
    isFiniteNumber(observation.leftEar) &&
    isFiniteNumber(observation.rightEar)
  ) {
    return {
      mode: 'ear',
      left: observation.leftEar,
      right: observation.rightEar,
    }
  }

  return null
}

function isOpen(mode: BlinkMode, left: number, right: number): boolean {
  return mode === 'blendshape'
    ? left <= BLINK_CALIBRATION_OPEN_BLENDSHAPE_MAX &&
        right <= BLINK_CALIBRATION_OPEN_BLENDSHAPE_MAX
    : left >= BLINK_CALIBRATION_OPEN_EAR_MIN &&
        right >= BLINK_CALIBRATION_OPEN_EAR_MIN
}

function getThresholds(state: BlinkDetectorState) {
  if (state.mode === 'ear') {
    const baselineLeft = state.baselineLeft ?? BLINK_EAR_OPEN_THRESHOLD
    const baselineRight = state.baselineRight ?? BLINK_EAR_OPEN_THRESHOLD
    const adjustLeft =
      Math.abs(baselineLeft - BLINK_EAR_OPEN_THRESHOLD) >
      BLINK_BASELINE_ADJUSTMENT
    const adjustRight =
      Math.abs(baselineRight - BLINK_EAR_OPEN_THRESHOLD) >
      BLINK_BASELINE_ADJUSTMENT

    return {
      closeLeft: adjustLeft
        ? Math.max(0.1, baselineLeft * 0.7)
        : BLINK_EAR_CLOSE_THRESHOLD,
      closeRight: adjustRight
        ? Math.max(0.1, baselineRight * 0.7)
        : BLINK_EAR_CLOSE_THRESHOLD,
      openLeft: adjustLeft
        ? Math.max(BLINK_EAR_CLOSE_THRESHOLD + 0.03, baselineLeft * 0.87)
        : BLINK_EAR_OPEN_THRESHOLD,
      openRight: adjustRight
        ? Math.max(BLINK_EAR_CLOSE_THRESHOLD + 0.03, baselineRight * 0.87)
        : BLINK_EAR_OPEN_THRESHOLD,
    }
  }

  const baselineLeft = state.baselineLeft ?? 0
  const baselineRight = state.baselineRight ?? 0
  const adjustLeft = baselineLeft > BLINK_BASELINE_ADJUSTMENT
  const adjustRight = baselineRight > BLINK_BASELINE_ADJUSTMENT
  const closeLeft = adjustLeft
    ? Math.min(0.85, Math.max(BLINK_BLENDSHAPE_CLOSE_THRESHOLD, baselineLeft + 0.35))
    : BLINK_BLENDSHAPE_CLOSE_THRESHOLD
  const closeRight = adjustRight
    ? Math.min(0.85, Math.max(BLINK_BLENDSHAPE_CLOSE_THRESHOLD, baselineRight + 0.35))
    : BLINK_BLENDSHAPE_CLOSE_THRESHOLD

  return {
    closeLeft,
    closeRight,
    openLeft: adjustLeft
      ? Math.min(closeLeft - 0.1, Math.max(BLINK_BLENDSHAPE_OPEN_THRESHOLD, baselineLeft + 0.15))
      : BLINK_BLENDSHAPE_OPEN_THRESHOLD,
    openRight: adjustRight
      ? Math.min(closeRight - 0.1, Math.max(BLINK_BLENDSHAPE_OPEN_THRESHOLD, baselineRight + 0.15))
      : BLINK_BLENDSHAPE_OPEN_THRESHOLD,
  }
}

function movingAverage(samples: number[], value: number): number {
  samples.push(value)
  if (samples.length > BLINK_SMOOTHING_WINDOW) {
    samples.shift()
  }
  return samples.reduce((sum, sample) => sum + sample, 0) / samples.length
}

function getResult(state: BlinkDetectorState, blinkDetected: boolean): BlinkDetectorUpdate {
  return {
    state,
    blinkDetected,
    count: state.count,
    progress: Math.min(state.count / BLINK_REQUIRED_COUNT, 1),
    done: state.count >= BLINK_REQUIRED_COUNT,
  }
}

export function updateBlinkDetector(
  currentState: BlinkDetectorState,
  observation: BlinkObservation,
): BlinkDetectorUpdate {
  const state: BlinkDetectorState = {
    ...currentState,
    calibrationLeft: [...currentState.calibrationLeft],
    calibrationRight: [...currentState.calibrationRight],
    samplesLeft: [...currentState.samplesLeft],
    samplesRight: [...currentState.samplesRight],
  }

  if (state.count >= BLINK_REQUIRED_COUNT) {
    return getResult(state, false)
  }

  const eyes = getEyeValues(observation)
  if (!observation.facePresent || !eyes) {
    state.closedAt = null
    state.ignoreUntilOpen = false
    state.samplesLeft = []
    state.samplesRight = []
    return getResult(state, false)
  }

  if (state.mode !== eyes.mode) {
    state.mode = eyes.mode
    state.calibrationStartedAt = observation.timestamp
    state.calibrationComplete = false
    state.calibrationLeft = []
    state.calibrationRight = []
    state.baselineLeft = null
    state.baselineRight = null
    state.samplesLeft = []
    state.samplesRight = []
    state.closedAt = null
    state.ignoreUntilOpen = false
  }

  state.calibrationStartedAt ??= observation.timestamp
  if (!state.calibrationComplete) {
    if (isOpen(eyes.mode, eyes.left, eyes.right)) {
      state.calibrationLeft.push(eyes.left)
      state.calibrationRight.push(eyes.right)
    }

    if (
      observation.timestamp - state.calibrationStartedAt <
      BLINK_CALIBRATION_DURATION_MS
    ) {
      return getResult(state, false)
    }

    if (state.calibrationLeft.length > 0) {
      state.baselineLeft =
        state.calibrationLeft.reduce((sum, value) => sum + value, 0) /
        state.calibrationLeft.length
      state.baselineRight =
        state.calibrationRight.reduce((sum, value) => sum + value, 0) /
        state.calibrationRight.length
    }
    state.calibrationComplete = true
  }

  const left = movingAverage(state.samplesLeft, eyes.left)
  const right = movingAverage(state.samplesRight, eyes.right)
  const thresholds = getThresholds(state)
  const closed =
    state.mode === 'blendshape'
      ? left >= thresholds.closeLeft && right >= thresholds.closeRight
      : left <= thresholds.closeLeft && right <= thresholds.closeRight
  const open =
    state.mode === 'blendshape'
      ? left <= thresholds.openLeft && right <= thresholds.openRight
      : left >= thresholds.openLeft && right >= thresholds.openRight

  if (state.ignoreUntilOpen) {
    if (open) {
      state.ignoreUntilOpen = false
    }
    return getResult(state, false)
  }

  if (state.closedAt === null && closed) {
    const cooldownElapsed =
      state.lastBlinkAt === null ||
      observation.timestamp - state.lastBlinkAt >= BLINK_COOLDOWN_MS
    if (cooldownElapsed) {
      state.closedAt = observation.timestamp
    } else {
      state.ignoreUntilOpen = true
    }
  }

  if (state.closedAt !== null) {
    const durationMs = observation.timestamp - state.closedAt
    if (durationMs > BLINK_MAX_DURATION_MS) {
      state.closedAt = null
      state.ignoreUntilOpen = true
      return getResult(state, false)
    }

    if (open) {
      state.closedAt = null
      if (durationMs < BLINK_MIN_DURATION_MS) {
        return getResult(state, false)
      }

      state.count += 1
      state.lastBlinkAt = observation.timestamp
      state.lastBlinkDurationMs = durationMs
      return getResult(state, true)
    }
  }

  return getResult(state, false)
}
