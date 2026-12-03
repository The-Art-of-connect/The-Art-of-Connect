"use client";
import { useActionState, useEffect, useRef, useState } from "react";
import type { ActionResult } from "@/app/actions/admin";
import { savePhotoBackground } from "@/app/actions/photo";
import { boxBlur, compositeBackground, gradientBackground, type BackgroundMode } from "@/lib/photo-refresh";
import { ON_DEVICE_SEGMENTATION_AVAILABLE, segmentPerson } from "@/lib/photo-segmentation";

export type SavedBackground = { id: string; name: string; from: string; to: string; selectable: boolean };

/**
 * Photograph Customization (directive 53 §3): original, blur or a saved digital background, previewed before saving.
 * Only the background changes; there are no filters or appearance options. When on-device processing is approved,
 * the processed photograph is made in this browser and only that result is uploaded to our own storage.
 */
export function PhotoBackgroundPicker({ photoUrl, saved, mode: initialMode, selected, onDevice }: {
  photoUrl: string | null; saved: SavedBackground[]; mode: BackgroundMode; selected: string | null; onDevice: boolean;
}) {
  const [mode, setMode] = useState<BackgroundMode>(initialMode);
  const [choice, setChoice] = useState<string | null>(selected ?? saved.find((s) => s.selectable)?.id ?? null);
  const [processed, setProcessed] = useState<Blob | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const bg = saved.find((s) => s.id === choice) ?? null;
  const live = onDevice && ON_DEVICE_SEGMENTATION_AVAILABLE;

  const [state, action, pending] = useActionState(async (prev: ActionResult, f: FormData) => {
    if (processed && mode !== "original") f.set("processed", new File([processed], "processed.webp", { type: processed.type || "image/webp" }));
    return savePhotoBackground(prev, f);
  }, null);

  // On-device preview (only when approved and available): segment, then replace background pixels only.
  useEffect(() => {
    setProcessed(null);
    if (!live || !photoUrl || mode === "original" || !canvas.current) return;
    let cancelled = false;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = async () => {
      const c = canvas.current; if (!c || cancelled) return;
      const w = Math.min(img.naturalWidth, 800), h = Math.round((img.naturalHeight * w) / img.naturalWidth);
      c.width = w; c.height = h;
      const ctx = c.getContext("2d"); if (!ctx) return;
      ctx.drawImage(img, 0, 0, w, h);
      const frame = ctx.getImageData(0, 0, w, h);
      const mask = await segmentPerson(frame);
      if (!mask || cancelled) return;
      const back = mode === "blur" ? boxBlur(frame.data, w, h, 10) : gradientBackground(w, h, bg?.from ?? "#F8F3E9", bg?.to ?? "#E8D9C5");
      ctx.putImageData(new ImageData(compositeBackground(frame.data, mask, back), w, h), 0, 0);
      c.toBlob((b) => { if (!cancelled) setProcessed(b); }, "image/webp", 0.9);
    };
    img.src = photoUrl;
    return () => { cancelled = true; };
  }, [live, photoUrl, mode, bg?.from, bg?.to]);

  const chip = (on: boolean) => `rounded-full border px-3 py-1 text-sm ${on ? "border-[#e8701a] bg-[#e8701a]/10" : "border-line"}`;
  return (
    <form action={action} className="mt-4 grid gap-5 sm:grid-cols-[220px_1fr]" aria-busy={pending}>
      <div>
        <p className="text-xs font-semibold uppercase tracking-wide text-faint">Preview</p>
        <div className="relative mt-2 aspect-square w-full overflow-hidden rounded-2xl border border-line"
          style={mode === "digital" && bg ? { background: `linear-gradient(${bg.from}, ${bg.to})` } : undefined}>
          {live && mode !== "original"
            ? <canvas ref={canvas} className="h-full w-full object-cover" />
            // eslint-disable-next-line @next/next/no-img-element
            : photoUrl ? <img src={photoUrl} alt="Your photograph" className={`h-full w-full object-cover ${mode === "digital" ? "p-6" : ""}`} /> : null}
          {mode === "digital" && <span className="absolute bottom-2 left-2 rounded-full bg-ivory/85 px-2 text-[0.65rem] text-muted">Digital background</span>}
        </div>
        {!live && mode !== "original" && (
          <p className="mt-2 text-[0.7rem] text-faint">
            Background processing on your own device is awaiting approval. Your choice is saved now; until then members see your original background.
          </p>
        )}
      </div>
      <fieldset disabled={pending} className="space-y-3">
        <legend className="sr-only">Background</legend>
        <div className="flex flex-wrap gap-2">
          <label className={chip(mode === "original")}><input type="radio" name="mode" value="original" checked={mode === "original"} onChange={() => setMode("original")} className="sr-only" />My original background</label>
          <label className={chip(mode === "blur")}><input type="radio" name="mode" value="blur" checked={mode === "blur"} onChange={() => setMode("blur")} className="sr-only" />Blur my background</label>
          <label className={chip(mode === "digital")}><input type="radio" name="mode" value="digital" checked={mode === "digital"} onChange={() => setMode("digital")} className="sr-only" disabled={!saved.some((s) => s.selectable)} />Digital background</label>
        </div>
        {mode === "digital" && (
          <div className="flex flex-wrap gap-2">
            {saved.map((s) => (
              <label key={s.id} title={s.selectable ? s.name : "Kept from an earlier membership; not selectable with your current membership"}
                className={`flex items-center gap-2 rounded-xl border p-1 pr-3 text-xs ${choice === s.id ? "border-[#e8701a]" : "border-line"} ${s.selectable ? "cursor-pointer" : "opacity-50"}`}>
                <input type="radio" name="saved" value={s.id} checked={choice === s.id} disabled={!s.selectable} onChange={() => setChoice(s.id)} className="sr-only" />
                <span className="h-8 w-8 rounded-lg" style={{ background: `linear-gradient(${s.from}, ${s.to})` }} />{s.name}
              </label>
            ))}
          </div>
        )}
        <p className="text-xs text-muted">Only your background changes. Your face, skin, hair and body are never altered, and there are no beauty filters. Changing your background does not renew your photograph&rsquo;s 12 months.</p>
        <button className="btn btn-gold btn-sm">Save background</button>
        {state && <p className={`text-xs ${state.ok ? "text-success" : "text-danger"}`} role="status">{state.message}</p>}
      </fieldset>
    </form>
  );
}
