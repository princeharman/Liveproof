import { useCallback, useEffect, useRef, useState } from 'react'
import type { FaceLandmarkerResult } from '@mediapipe/tasks-vision'
import {
  CAMERA_CONSTRAINTS,
  FACE_MISSING_HINT_MS,
  PRECHECK_FACE_CENTER_TOLERANCE,
  PRECHECK_FACE_MIN_HEIGHT,
} from '../core/config'
import { detect, initVision } from '../core/vision'
import { createSignalProcessor } from '../core/signals'
import type { CameraStatus, Signals, VisionStatus } from '../types'
import { ShinyButton } from './ui/shiny-button'

interface CameraViewProps {
  autoStart?: boolean
  onSignals?: (signals: Signals) => void
  onFatalError?: (message: string) => void
}

type NumericSignalKey = Exclude<keyof Signals, 'brightnessValid'>

const SIGNAL_FIELDS: Array<{ key: NumericSignalKey; label: string }> = [
  { key: 't', label: 'Timestamp' },
  { key: 'faceCount', label: 'Face count' },
  { key: 'yaw', label: 'Yaw (deg)' },
  { key: 'pitch', label: 'Pitch (deg)' },
  { key: 'roll', label: 'Roll (deg)' },
  { key: 'blinkScore', label: 'Blink score' },
  { key: 'jawOpen', label: 'Jaw open' },
  { key: 'smile', label: 'Smile' },
  { key: 'brightness', label: 'Brightness' },
  { key: 'fps', label: 'FPS' },
  { key: 'faceCenterX', label: 'Face center X' },
  { key: 'faceCenterY', label: 'Face center Y' },
  { key: 'faceHeight', label: 'Face height' },
  { key: 'landmarkVariance', label: 'Landmark variance' },
]

function getCameraErrorMessage(error: unknown): string {
  const name = error instanceof Error ? error.name : ''

  if (
    error instanceof Error &&
    error.message === 'CameraUnavailableError'
  ) {
    return 'Camera access is unavailable in this browser context. Open LiveProof on localhost or HTTPS and enable camera access.'
  }

  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return 'Camera permission was denied. Allow camera access in your browser settings, then retry.'
  }

  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'No camera was found. Connect a camera and retry.'
  }

  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'The camera is busy or could not be read. Close other apps using it, then retry.'
  }

  return 'The camera could not be started. Check that it is connected and not in use by another app, then retry.'
}

function stopStream(stream: MediaStream | null) {
  stream?.getTracks().forEach((track) => track.stop())
}

function drawLandmarks(
  context: CanvasRenderingContext2D,
  result: FaceLandmarkerResult,
  width: number,
  height: number,
) {
  context.clearRect(0, 0, width, height)
  context.fillStyle = 'rgba(190, 245, 255, 0.8)'

  for (const face of result.faceLandmarks) {
    for (const landmark of face) {
      context.beginPath()
      context.arc(landmark.x * width, landmark.y * height, 1.5, 0, Math.PI * 2)
      context.fill()
    }
  }
}

function getVisionErrorMessage(error: unknown): string {
  const details = error instanceof Error ? error.message : String(error)
  return `Face tracking could not start: ${details} Check the local model and WASM files, then retry.`
}

export function CameraView({
  autoStart = false,
  onSignals,
  onFatalError,
}: CameraViewProps) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const onSignalsRef = useRef(onSignals)
  const onFatalErrorRef = useRef(onFatalError)
  const signalProcessorRef = useRef<ReturnType<
    typeof createSignalProcessor
  > | null>(null)
  const isMountedRef = useRef(false)
  const isInitializingRef = useRef(false)
  const visionStatusRef = useRef<VisionStatus>('idle')
  const detectionFrameRef = useRef<number | null>(null)
  const noFaceSinceRef = useRef<number | null>(null)
  const showMoveCloserRef = useRef(false)
  const [status, setStatus] = useState<CameraStatus>('idle')
  const [visionStatus, setVisionStatus] = useState<VisionStatus>('idle')
  const [stream, setStream] = useState<MediaStream | null>(null)
  const [signals, setSignals] = useState<Signals | null>(null)
  const [showDebug, setShowDebug] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [modelError, setModelError] = useState<string | null>(null)
  const [showMoveCloser, setShowMoveCloser] = useState(false)
  const isFacePositioned =
    signals?.faceCount === 1 &&
    signals.faceCenterX !== undefined &&
    signals.faceCenterY !== undefined &&
    signals.faceHeight !== undefined &&
    Math.abs(signals.faceCenterX - 0.5) <= PRECHECK_FACE_CENTER_TOLERANCE &&
    Math.abs(signals.faceCenterY - 0.5) <= PRECHECK_FACE_CENTER_TOLERANCE &&
    signals.faceHeight >= PRECHECK_FACE_MIN_HEIGHT

  const stopDetection = useCallback(() => {
    if (detectionFrameRef.current !== null) {
      cancelAnimationFrame(detectionFrameRef.current)
      detectionFrameRef.current = null
    }

    const canvas = canvasRef.current
    const context = canvas?.getContext('2d')
    if (canvas && context) {
      context.clearRect(0, 0, canvas.width, canvas.height)
    }
  }, [])

  function startDetection() {
    stopDetection()

    if (!signalProcessorRef.current) {
      signalProcessorRef.current = createSignalProcessor()
    }
    const signalProcessor = signalProcessorRef.current
    signalProcessor.reset()

    let frameCount = 0
    let fpsWindowStart = performance.now()
    let measuredFps = 0
    let framesSinceUiUpdate = 0
    let detectorBusy = false

    function processFrame(timestamp: number) {
      const video = videoRef.current
      const canvas = canvasRef.current

      if (!video || !canvas) {
        detectionFrameRef.current = null
        return
      }

      if (
        !video.paused &&
        !video.ended &&
        video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
        video.videoWidth > 0 &&
        video.videoHeight > 0 &&
        !detectorBusy
      ) {
        detectorBusy = true
        try {
          if (
            canvas.width !== video.videoWidth ||
            canvas.height !== video.videoHeight
          ) {
            canvas.width = video.videoWidth
            canvas.height = video.videoHeight
          }

          const result = detect(video, timestamp)
          const context = canvas.getContext('2d')
          if (!context) {
            throw new Error('The landmark overlay canvas is unavailable.')
          }

          drawLandmarks(context, result, canvas.width, canvas.height)

          frameCount += 1
          const elapsed = timestamp - fpsWindowStart
          if (elapsed >= 1000) {
            measuredFps = Math.round((frameCount * 1000) / elapsed)
            frameCount = 0
            fpsWindowStart = timestamp
          }

          const nextSignals = signalProcessor.process(
            result,
            video,
            timestamp,
            measuredFps,
          )
          if (nextSignals.faceCount > 0) {
            noFaceSinceRef.current = null
            if (showMoveCloserRef.current) {
              showMoveCloserRef.current = false
              setShowMoveCloser(false)
            }
          } else {
            noFaceSinceRef.current ??= timestamp
            if (
              timestamp - noFaceSinceRef.current >= FACE_MISSING_HINT_MS &&
              !showMoveCloserRef.current
            ) {
              showMoveCloserRef.current = true
              setShowMoveCloser(true)
            }
          }

          onSignalsRef.current?.(nextSignals)
          framesSinceUiUpdate += 1
          if (framesSinceUiUpdate % 5 === 0) {
            setSignals(nextSignals)
          }
        } catch (error) {
          visionStatusRef.current = 'error'
          setVisionStatus('error')
          stopDetection()
          setModelError(
            `Face tracking stopped: ${error instanceof Error ? error.message : String(error)}. Retry face tracking.`,
          )
          onFatalErrorRef.current?.(
            `Face tracking stopped: ${error instanceof Error ? error.message : String(error)}`,
          )
          detectionFrameRef.current = null
          return
        } finally {
          detectorBusy = false
        }
      }

      detectionFrameRef.current = requestAnimationFrame(processFrame)
    }

    detectionFrameRef.current = requestAnimationFrame(processFrame)
  }

  async function initializeVision() {
    if (isInitializingRef.current) {
      return
    }

    isInitializingRef.current = true
    if (visionStatusRef.current !== 'ready') {
      visionStatusRef.current = 'loading'
      setVisionStatus('loading')
      setModelError(null)
    }

    try {
      if (visionStatusRef.current !== 'ready') {
        await initVision()
      }
      if (!isMountedRef.current) {
        return
      }

      visionStatusRef.current = 'ready'
      setVisionStatus('ready')
      startDetection()
    } catch (error) {
      if (!isMountedRef.current) {
        return
      }

      visionStatusRef.current = 'error'
      setVisionStatus('error')
      const message = getVisionErrorMessage(error)
      setModelError(message)
      onFatalErrorRef.current?.(message)
    } finally {
      isInitializingRef.current = false
    }
  }

  useEffect(() => {
    isMountedRef.current = true

    return () => {
      isMountedRef.current = false
      stopDetection()
      stopStream(streamRef.current)
      streamRef.current = null
    }
  }, [stopDetection])

  useEffect(() => {
    onSignalsRef.current = onSignals
  }, [onSignals])

  useEffect(() => {
    onFatalErrorRef.current = onFatalError
  }, [onFatalError])

  const startCamera = useCallback(async () => {
    stopDetection()
    const previousStream = streamRef.current
    streamRef.current = null
    stopStream(previousStream)
    setStream(null)
    signalProcessorRef.current?.reset()
    setSignals(null)
    noFaceSinceRef.current = null
    showMoveCloserRef.current = false
    setShowMoveCloser(false)
    setVisionStatus('idle')
    visionStatusRef.current = 'idle'
    setModelError(null)
    setStatus('requesting')
    setErrorMessage(null)

    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('CameraUnavailableError')
      }

      const nextStream =
        await navigator.mediaDevices.getUserMedia(CAMERA_CONSTRAINTS)

      if (!isMountedRef.current) {
        nextStream.getTracks().forEach((track) => track.stop())
        return
      }

      streamRef.current = nextStream
      for (const track of nextStream.getVideoTracks()) {
        track.addEventListener(
          'ended',
          () => {
            if (
              !isMountedRef.current ||
              streamRef.current !== nextStream
            ) {
              return
            }

            streamRef.current = null
            stopStream(nextStream)
            stopDetection()
            signalProcessorRef.current?.reset()
            setStream(null)
            setSignals(null)
            setVisionStatus('idle')
            visionStatusRef.current = 'idle'
            setStatus('error')
            const message =
              'The camera connection ended. Reconnect or select a camera, then retry.'
            setErrorMessage(message)
            onFatalErrorRef.current?.(message)
          },
          { once: true },
        )
      }
      setStream(nextStream)
      setStatus('ready')
    } catch (error) {
      if (!isMountedRef.current) {
        return
      }

      const message = getCameraErrorMessage(error)
      setErrorMessage(message)
      setStatus('error')
      onFatalErrorRef.current?.(message)
    }
  }, [stopDetection])

  useEffect(() => {
    if (!autoStart) {
      return
    }

    const frame = requestAnimationFrame(() => {
      void startCamera()
    })
    return () => cancelAnimationFrame(frame)
  }, [autoStart, startCamera])

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key.toLowerCase() !== 'd' || event.repeat) {
        return
      }

      const target = event.target
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          target.closest('input, textarea, select, [contenteditable="true"]'))
      ) {
        return
      }

      setShowDebug((isVisible) => !isVisible)
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [])

  useEffect(() => {
    const video = videoRef.current
    if (video) {
      video.srcObject = stream
    }

    return () => {
      if (video) {
        video.srcObject = null
      }
    }
  }, [stream])

  const cameraButtonLabel =
    status === 'requesting'
      ? 'Requesting camera...'
      : status === 'error'
        ? 'Retry camera access'
        : status === 'ready'
          ? 'Restart camera'
          : 'Start camera'

  return (
    <section className="w-full max-w-xl rounded-3xl border border-[#dce7eb] bg-white p-3 shadow-xl shadow-[#0b293b]/10 sm:p-4">
      <div className="relative aspect-[4/3] overflow-hidden rounded-2xl bg-[#061522]">
        {stream ? (
          <>
            <video
              ref={videoRef}
              autoPlay
              muted
              playsInline
              aria-label="Live mirrored camera preview"
              onPlaying={() => void initializeVision()}
              onPause={stopDetection}
              className="h-full w-full object-cover [transform:scaleX(-1)]"
            />
            <canvas
              ref={canvasRef}
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 h-full w-full object-cover [transform:scaleX(-1)]"
            />
            <div className="pointer-events-none absolute left-3 right-3 top-3 flex items-center justify-between gap-2 text-[11px] font-semibold text-white sm:left-4 sm:right-4 sm:top-4">
              <span className="rounded-full border border-white/15 bg-[#071b2c]/80 px-3 py-2 backdrop-blur">
                {signals?.faceCount ?? 0}{' '}
                {signals?.faceCount === 1 ? 'face' : 'faces'} detected
              </span>
              <span className="rounded-full border border-white/15 bg-[#071b2c]/80 px-3 py-2 backdrop-blur">
                {Math.round(signals?.fps ?? 0)} FPS
              </span>
            </div>
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 flex items-center justify-center"
            >
              <div
                className={`h-[78%] w-[46%] rounded-[50%] border-2 border-dashed transition-all duration-300 sm:w-[42%] ${
                  isFacePositioned
                    ? 'border-teal-300 bg-teal-300/5 shadow-[0_0_30px_rgba(45,212,191,0.28)]'
                    : 'border-white/75 bg-white/[0.03]'
                }`}
              />
            </div>
            <div className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 sm:bottom-4">
              <span
                className={`inline-flex items-center gap-2 whitespace-nowrap rounded-full border px-3 py-2 text-[11px] font-semibold backdrop-blur ${
                  isFacePositioned
                    ? 'border-teal-300/30 bg-[#062c32]/85 text-teal-100'
                    : 'border-white/15 bg-[#071b2c]/80 text-white'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    isFacePositioned ? 'bg-teal-300' : 'bg-white/70'
                  }`}
                />
                {isFacePositioned
                  ? 'Face positioned'
                  : showMoveCloser
                    ? 'Move closer to the camera'
                    : 'Fit your face inside the guide'}
              </span>
            </div>
            {visionStatus === 'loading' && (
              <p
                className="absolute left-3 top-14 rounded-full border border-white/15 bg-[#071b2c]/85 px-3 py-2 text-xs text-white backdrop-blur sm:left-4 sm:top-16"
                role="status"
              >
                Loading face tracking model...
              </p>
            )}
          </>
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center text-sm text-slate-300">
            <span className="flex h-14 w-14 items-center justify-center rounded-2xl border border-white/10 bg-white/5 text-teal-300">
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                fill="none"
                className="h-7 w-7"
              >
                <path
                  d="M4 7.5A2.5 2.5 0 0 1 6.5 5h7A2.5 2.5 0 0 1 16 7.5v9a2.5 2.5 0 0 1-2.5 2.5h-7A2.5 2.5 0 0 1 4 16.5v-9Z"
                  stroke="currentColor"
                  strokeWidth="1.7"
                />
                <path
                  d="m16 10 4-2v8l-4-2"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinejoin="round"
                />
              </svg>
            </span>
            <span>Your live preview will appear here</span>
          </div>
        )}
      </div>

      <div className="mt-4 flex flex-col gap-3">
        {status === 'ready' && visionStatus === 'ready' && (
          <p className="flex items-center gap-2 text-sm font-medium text-teal-800" role="status">
            <span className="h-2 w-2 rounded-full bg-teal-500" />
            Face tracking is running on this device.
          </p>
        )}
        {errorMessage && (
          <p className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800" role="alert">
            {errorMessage}
          </p>
        )}
        {modelError && (
          <p className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800" role="alert">
            {modelError}
          </p>
        )}
        {visionStatus === 'error' && (
          <ShinyButton
            size="sm"
            variant="danger"
            onClick={() => void initializeVision()}
          >
            Retry face tracking
          </ShinyButton>
        )}
        {!autoStart && (
          <ShinyButton
            size="sm"
            onClick={() => void startCamera()}
            disabled={status === 'requesting'}
          >
            {cameraButtonLabel}
          </ShinyButton>
        )}
        <ShinyButton
          size="sm"
          variant="secondary"
          aria-expanded={showDebug}
          aria-controls="signal-debug-panel"
          onClick={() => setShowDebug((isVisible) => !isVisible)}
        >
          {showDebug ? 'Hide debug values (D)' : 'Show debug values (D)'}
        </ShinyButton>
      </div>

      {showDebug && (
        <dl
          id="signal-debug-panel"
          aria-label="Live signal values"
          className="mt-4 grid grid-cols-2 gap-3 rounded-2xl bg-[#f3f7f8] p-4 text-sm sm:grid-cols-3"
        >
          {SIGNAL_FIELDS.map(({ key, label }) => (
            <div key={key}>
              <dt className="text-slate-500">{label}</dt>
              <dd className="font-mono font-medium text-[#102a3a]">
                {signals?.[key]?.toFixed(key === 't' ? 0 : 2) ?? '—'}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  )
}
