/**
 * On-device person segmentation for Photograph Customization (directive 53 §3: "Investigate device-side processing
 * before proposing additional paid infrastructure"). CLIENT ONLY. DISABLED: awaiting founder approval of the proposal
 * in docs/research/d53-on-device-photo-backgrounds.md.
 *
 * When approved, this returns the person mask for a photograph, computed entirely in the member's browser (the
 * photograph never leaves the device for processing; no third party; $0). The proposal is to bundle Google MediaPipe's
 * Apache-2.0 selfie segmenter (model and WASM served from our own site, no new external host). Until then it returns
 * null and members choose blur or a digital background as a saved preference; other members see the original.
 *
 * Whatever the segmenter, `compositeBackground` in photo-refresh.ts copies every person pixel unchanged, so no model
 * can alter a face, skin, hair or body.
 */
export const ON_DEVICE_SEGMENTATION_AVAILABLE = false;

export async function segmentPerson(_image: ImageData): Promise<Float32Array | null> {
  return null;
}
