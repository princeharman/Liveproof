# LiveProof

LiveProof is an on-device liveness-verification demo built with React 19,
TypeScript, and Vite. It asks a person to complete randomized camera and speech
challenges, checks the captured signals for simple spoofing patterns, and
calculates a local PASS/FAIL result. It is a liveness signal, not identity
verification or a security boundary.

## Architecture

```text
Camera -> MediaPipe Face Landmarker -> face, pose, motion, and lighting signals --\
                                                                                   +-> challenge detectors
Microphone -> AudioWorklet -> local Whisper speech recognition ------------------/          |
                                                                                             v
                                                                           anti-spoof monitor
                                                                                  |
                                                                                  v
                                                                  weighted scoring -> verdict
                                                                                       |
                                                                                       v
                                                                                Dexie (IndexedDB)
```

Face landmarks and microphone evidence are processed in the browser. The
challenge detectors validate the requested action and, for read-digits, require
recognized speech to match the audio and mouth-activity evidence. The
anti-spoof monitor and scoring logic use those signals to produce the verdict;
attempt history is stored locally with Dexie.

## Challenges

A session defaults to three randomly selected challenges from this set:

- **Blink twice** — detect two deliberate blinks.
- **Turn left / turn right** — respond to a randomized head-turn direction.
- **Read digits aloud** — speak each displayed digit one at a time; local
  Whisper checks the transcript alongside microphone activity, mouth movement,
  and audio/video synchronization.
- **Smile and hold** — detect a smile held for the required interval.

Use **Enable microphone access** on the verification page to request permission
directly from a button click before starting. The permission check stops its
temporary audio stream immediately; audio capture is requested again only if a
read-digits challenge is selected.

## Scoring weights

The weighted confidence score uses the values in `src/core/config.ts`:

| Metric | Weight | What it measures |
| --- | ---: | --- |
| Challenge completion | 50 | Share of challenges verified successfully |
| Response latency | 15 | How promptly challenges were completed |
| Face continuity | 15 | Time with one detected face in frame |
| Natural motion | 10 | Observed face movement during the session |
| Environment quality | 10 | Time within usable lighting conditions |

Confidence must be at least **75%** to pass. A PASS also requires every
challenge to be verified, no critical anti-spoof flags, and no session error.
An unnatural-blink penalty is separate from the weights and subtracts 25 points
from the natural-motion score when applicable.

## Run locally

```sh
npm install
npm run dev
```

Run the test suite with:

```sh
npm test
```

The Face Landmarker model is loaded from `public/models/face_landmarker.task`.
To use the read-digits challenge, first place the local Whisper model and ONNX
Runtime WebAssembly files at the paths below. These assets are required for
speech inference; the app does not fetch models from a remote service at
runtime.

### Prepare local Whisper assets

Download these files from `onnx-community/whisper-tiny.en` into
`public/models/onnx-community/whisper-tiny.en/`:

- `added_tokens.json`
- `config.json`
- `generation_config.json`
- `merges.txt`
- `normalizer.json`
- `preprocessor_config.json`
- `special_tokens_map.json`
- `tokenizer.json`
- `tokenizer_config.json`
- `vocab.json`
- `onnx/encoder_model_q4.onnx`
- `onnx/decoder_model_merged_q4.onnx`

In PowerShell from the project root, after `npm install`:

```powershell
py -m pip install -U huggingface_hub
New-Item -ItemType Directory -Force public\models\onnx-community\whisper-tiny.en, public\wasm
hf download onnx-community/whisper-tiny.en added_tokens.json config.json generation_config.json merges.txt normalizer.json preprocessor_config.json special_tokens_map.json tokenizer.json tokenizer_config.json vocab.json onnx/encoder_model_q4.onnx onnx/decoder_model_merged_q4.onnx --local-dir public/models/onnx-community/whisper-tiny.en
Copy-Item node_modules\onnxruntime-web\dist\ort-wasm-simd-threaded.mjs public\wasm\ -Force
Copy-Item node_modules\onnxruntime-web\dist\ort-wasm-simd-threaded.wasm public\wasm\ -Force
```

## On-device guarantees

- By default, camera frames, face landmarks, microphone audio, speech
  transcription, challenge checks, anti-spoof signals, and scoring are handled
  in the browser.
- Face Landmarker, Whisper, and ONNX Runtime assets are loaded from local
  `public/` paths. Whisper remote model loading is disabled. The audio worklet
  captures and resamples audio locally before it is sent to the local Whisper
  worker.
- Attempt history is stored in this browser's IndexedDB database through
  Dexie; LiveProof does not send the verdict or attempt history to an app
  backend.
- Browser SpeechRecognition is an explicit opt-in fallback only. It may use a
  browser service and is **not on-device**; it is not selected silently.

The app itself must still be served to the browser. For offline verification
after the app has loaded, ensure all model and runtime files above are present
and available locally. See [the threat model](docs/THREAT_MODEL.md) for what
these checks do and do not defend against.

## Hackathon: Human Verification Challenge

LiveProof was built for the **Human Verification Challenge** with an on-device
AI approach: randomized active prompts, local face and speech inference, and
transparent scoring. The goal is to make simple photo, replay, and no-motion
spoofs harder while keeping verification data on the user's device by default.
This prototype is not a production identity or authentication system.

## Static hosting routes

The app includes `vercel.json` rewrites for Vercel and `public/_redirects` for
Netlify so direct requests to `/log` and `/dashboard` serve the SPA entry point.

For GitHub Pages, copy the built entry point to its 404 fallback after building:

```powershell
Copy-Item dist\index.html dist\404.html -Force
```

For a project site hosted below a repository path, configure Vite's `base` to
that path as well. GitHub Pages then serves the SPA shell for direct navigation,
and LiveProof renders its own not-found page for unsupported application paths.
