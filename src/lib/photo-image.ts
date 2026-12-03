import "server-only";

/**
 * Re-encodes an image to strip location and camera metadata, and limits its size. It never retouches: only orientation,
 * size and file format change (directive 52 §5: strip location metadata; directive 53 §3: preserve authentic appearance).
 */
export async function cleanImage(file: File): Promise<{ data: Buffer; ext: string; type: string } | string> {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) return "Please choose a JPEG, PNG or WebP photograph.";
  if (file.size > 10 * 1024 * 1024) return "Please choose a photograph under 10 MB.";
  try {
    const sharp = (await import("sharp")).default;
    const data = await sharp(Buffer.from(await file.arrayBuffer())).rotate().resize({ width: 2000, height: 2000, fit: "inside", withoutEnlargement: true }).webp({ quality: 85 }).toBuffer();
    return { data, ext: "webp", type: "image/webp" };
  } catch {
    return "That photograph couldn't be processed. Please try another.";
  }
}
