import {
  env,
  pipeline,
  type AutomaticSpeechRecognitionPipeline,
} from '@huggingface/transformers'
import { withBasePath } from '../routes.ts'

env.useBrowserCache = typeof caches !== 'undefined'
env.cacheKey = 'transformers-cache-v2'
env.allowLocalModels = true
env.allowRemoteModels = false
env.localModelPath = withBasePath('/models/')
const onnxWasm = env.backends.onnx.wasm
if (!onnxWasm) {
  throw new Error('ONNX Runtime WASM backend is unavailable.')
}
onnxWasm.wasmPaths = {
  mjs: withBasePath('/wasm/ort-wasm-simd-threaded.mjs'),
  wasm: withBasePath('/wasm/ort-wasm-simd-threaded.wasm'),
}

type WorkerRequest =
  | { type: 'load' }
  | { type: 'transcribe'; id: number; audio: ArrayBuffer }

let transcriberPromise: Promise<AutomaticSpeechRecognitionPipeline> | null =
  null
let transcriptionQueue = Promise.resolve()

function loadTranscriber(): Promise<AutomaticSpeechRecognitionPipeline> {
  if (!transcriberPromise) {
    transcriberPromise = pipeline(
      'automatic-speech-recognition',
      'onnx-community/whisper-tiny.en',
      {
        device: 'wasm',
        dtype: 'q4',
        progress_callback: (progress) => {
          if (progress.status === 'progress_total') {
            self.postMessage({
              type: 'progress',
              progress: Math.round(progress.progress),
            })
          }
        },
      },
    ).catch((error: unknown) => {
      transcriberPromise = null
      throw error
    })
  }

  return transcriberPromise
}

async function transcribe(request: Extract<WorkerRequest, { type: 'transcribe' }>) {
  try {
    const transcriber = await loadTranscriber()
    const output = await transcriber(new Float32Array(request.audio), {
      max_new_tokens: 32,
    })
    self.postMessage({
      type: 'transcription',
      id: request.id,
      transcript: output.text,
    })
  } catch (error) {
    self.postMessage({
      type: 'error',
      id: request.id,
      message:
        error instanceof Error
          ? error.message
          : 'On-device speech transcription failed.',
    })
  }
}

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const request = event.data

  if (request.type === 'load') {
    void loadTranscriber()
      .then(() => self.postMessage({ type: 'ready' }))
      .catch((error: unknown) => {
        self.postMessage({
          type: 'error',
          message:
            error instanceof Error
              ? error.message
              : 'The on-device speech model could not be loaded.',
        })
      })
    return
  }

  transcriptionQueue = transcriptionQueue.then(() => transcribe(request))
}
