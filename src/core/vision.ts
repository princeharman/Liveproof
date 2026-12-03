import {
  FaceLandmarker,
  FilesetResolver,
  type FaceLandmarkerResult,
} from '@mediapipe/tasks-vision'
import { withBasePath } from './routes.ts'

const WASM_PATH = withBasePath('/wasm')
const MODEL_PATH = withBasePath('/models/face_landmarker.task')

let faceLandmarker: FaceLandmarker | null = null
let initialization: Promise<FaceLandmarker> | null = null

export async function initVision(): Promise<FaceLandmarker> {
  if (faceLandmarker) {
    return faceLandmarker
  }

  if (!initialization) {
    initialization = (async () => {
      const wasmFileset = await FilesetResolver.forVisionTasks(WASM_PATH)
      const modelResponse = await fetch(MODEL_PATH)
      if (!modelResponse.ok) {
        throw new Error(
          `Loading the local face model failed with HTTP ${modelResponse.status}.`,
        )
      }

      const modelBuffer = new Uint8Array(await modelResponse.arrayBuffer())
      const options = {
        runningMode: 'VIDEO' as const,
        numFaces: 2,
        outputFaceBlendshapes: true,
        outputFacialTransformationMatrixes: true,
      }
      const createFaceLandmarker = (delegate: 'GPU' | 'CPU') =>
        FaceLandmarker.createFromOptions(wasmFileset, {
          ...options,
          baseOptions: {
            modelAssetBuffer: modelBuffer.slice(),
            delegate,
          },
        })

      try {
        return await createFaceLandmarker('GPU')
      } catch (gpuError) {
        try {
          return await createFaceLandmarker('CPU')
        } catch (cpuError) {
          throw new AggregateError(
            [gpuError, cpuError],
            'Face Landmarker initialization failed with both GPU and CPU delegates.',
          )
        }
      }
    })()
  }

  try {
    faceLandmarker = await initialization
    return faceLandmarker
  } catch (error) {
    initialization = null
    throw error
  }
}

export function detect(
  video: HTMLVideoElement,
  timestamp: number,
): FaceLandmarkerResult {
  if (!faceLandmarker) {
    throw new Error('Face Landmarker has not been initialized.')
  }

  return faceLandmarker.detectForVideo(video, timestamp)
}
