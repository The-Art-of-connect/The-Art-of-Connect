# On-device photograph background processing — investigation (directive 53 §3)

_December 3, 2026. Status: proposal, awaiting founder approval. Nothing here is switched on._

Directive 53 §3: "Investigate device-side processing before proposing additional paid infrastructure." Blur and
digital backgrounds need one step that the platform does not yet have: separating the person from the background
(a "person mask"). Everything else is built (data model, membership numbers, owner catalog, choice and preview, labels,
storage and the compositing that changes background pixels only).

## Options compared

| Option | Licence | Size downloaded by the member's browser | Where it would load from | Accuracy for portraits | Cost |
|---|---|---|---|---|---|
| MediaPipe Tasks Vision `ImageSegmenter` + selfie segmenter model (`@mediapipe/tasks-vision` 1.2.x) | Apache-2.0 | WASM ≈ 9–10 MB (once, cached) + model ≈ 0.25 MB (float16) | npm package bundles the JS and WASM; the model is **not** in npm (Google hosts it on storage.googleapis.com), so we would copy the model file into our own `public/` folder | Good on head-and-shoulders portraits; hair edges soft | $0 |
| Legacy MediaPipe `@mediapipe/selfie_segmentation` | Apache-2.0 | ≈ 12 MB package (WASM + model included) | Entirely from npm, served from our own site | Good, older model; package no longer updated | $0 |
| TensorFlow.js BodyPix (`@tensorflow-models/body-pix` 2.2.x) | Apache-2.0 | ≈ 1–2 MB TF.js + 4–25 MB weights | Weights are fetched from Google storage by default; would need self-hosting | Lower edge quality, heavier | $0 |
| Plain canvas blur only | — | 0 | — | Cannot separate person from background: would blur the face, which the directive forbids | $0 |

The site currently sends no Content-Security-Policy header (`next.config.ts` has none; there is no middleware CSP), so
no script-host allow-list would need changing. Serving the model and WASM from our own domain keeps it that way and
adds **no new external host** at runtime.

## Recommendation

MediaPipe Tasks Vision selfie segmenter, with the JS/WASM bundled from npm and the model file self-hosted in `public/`.

- **Privacy:** the photograph is processed in the member's browser. Only the finished result (person unchanged,
  background replaced or blurred) is uploaded, to our own private storage. No third party ever receives the original
  or the processed pair.
- **Authentic appearance (structural):** `compositeBackground` (`src/lib/photo-refresh.ts`) copies every person pixel
  exactly; the model only decides which pixels are background. There is no filter, retouching or appearance option.
- **Cost:** $0. No server-side image AI, no new paid service.
- **Effort to switch on:** add the dependency, copy WASM + model into `public/`, implement `segmentPerson`
  (`src/lib/photo-segmentation.ts`) and set `ON_DEVICE_SEGMENTATION_AVAILABLE`, then switch on the owner setting
  `photo_background_on_device`. Test on desktop and mobile with consenting QA participants only.

## Why it is not switched on in this change

Bundling a ≈10 MB WASM runtime and a model file changes what every member downloads, and segmentation quality must be
checked on real devices, which this sandbox cannot do. Until approval, members can save their choice (original, blur,
or a saved digital background); other members keep seeing the original background, and the database refuses any
processed photograph while `photo_background_on_device` is off.
