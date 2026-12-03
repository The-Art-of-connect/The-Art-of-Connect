/**
 * Annual Photograph Refresh and Photograph Customization (founder directives 52 §5 and 53 §§2–3). Pure: shared by the
 * member pages, the Owner Portal, the reminder job and tests. The database is the authority (it withholds expired
 * photographs from other members and enforces the background numbers); this module mirrors those rules for display.
 *
 *  • A photograph is current for `months` (12) after the member confirms a new one. Expired photographs are hidden from
 *    other members and replaced by the branded question mark. Nothing else changes: an expired photograph never
 *    restricts a membership, matchmaking or any paid privilege, and refresh is separate from identity verification.
 *  • Changing the background never changes the photograph's date.
 *  • Backgrounds: original and blur are always available to everyone; digital backgrounds are limited per membership.
 *    Only background pixels change — there are no filters, retouching or appearance options, by construction.
 */

export const PHOTO_REFRESH_MONTHS = 12;
/** PROPOSED reminder timing (days before expiry). Awaiting founder approval; the owner setting overrides it. */
export const PROPOSED_REMINDER_DAYS: readonly number[] = [30, 7];
const DAY = 86_400_000;

export function photoExpiresAt(confirmedAt: Date, months = PHOTO_REFRESH_MONTHS): Date {
  const d = new Date(confirmedAt.getTime());
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  // Keep the day of the month, or the month's last day when it is shorter (as Postgres interval arithmetic does).
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d;
}

export type PhotoState = "missing" | "current" | "refresh_soon" | "expired";
export type PhotoStatus = { state: PhotoState; expiresAt: Date | null; daysLeft: number | null };

/** The member's own view: a gentle prompt within the first reminder window, never a restriction. */
export function photoStatus(confirmedAt: Date | null, now = new Date(), months = PHOTO_REFRESH_MONTHS, reminderDays: readonly number[] = PROPOSED_REMINDER_DAYS): PhotoStatus {
  if (!confirmedAt) return { state: "missing", expiresAt: null, daysLeft: null };
  const expiresAt = photoExpiresAt(confirmedAt, months);
  const daysLeft = Math.ceil((expiresAt.getTime() - now.getTime()) / DAY);
  if (expiresAt.getTime() <= now.getTime()) return { state: "expired", expiresAt, daysLeft: 0 };
  const window = Math.max(0, ...reminderDays);
  return { state: daysLeft <= window ? "refresh_soon" : "current", expiresAt, daysLeft };
}

/** Whether another member may see the photograph (mirrors public.profile_photo_for). */
export const visibleToOthers = (confirmedAt: Date | null, now = new Date(), months = PHOTO_REFRESH_MONTHS) =>
  Boolean(confirmedAt) && photoExpiresAt(confirmedAt!, months).getTime() > now.getTime();

/** The reminder due now, if any: the nearest window that has opened and not yet been sent (mirrors photo_refresh_reminders_due). */
export function reminderDue(confirmedAt: Date, now: Date, days: readonly number[], sent: readonly number[], months = PHOTO_REFRESH_MONTHS): number | null {
  const expires = photoExpiresAt(confirmedAt, months).getTime();
  if (expires <= now.getTime()) return null;
  const open = days.filter((d) => expires - d * DAY <= now.getTime());
  if (!open.length) return null;
  const d = Math.min(...open);
  return sent.some((s) => s <= d) ? null : d;
}

// ─── Photograph Customization ──────────────────────────────────────────────────────────────────────────────────────
/** The only choices that exist. There is deliberately no filter, retouching, skin, face or body option. */
export const BACKGROUND_MODES = ["original", "blur", "digital"] as const;
export type BackgroundMode = (typeof BACKGROUND_MODES)[number];
export const isBackgroundMode = (v: unknown): v is BackgroundMode => BACKGROUND_MODES.includes(v as BackgroundMode);

/** Defaults (owner-editable in the Owner Portal): Free 5 and Elite 20 approved; the intermediate numbers are proposed. */
export const DEFAULT_BACKGROUND_LIMITS: Readonly<Record<string, number>> = {
  free: 5, "personal-society": 8, "professional-society": 10, "dual-society": 12, "executive-private": 15, "elite-concierge": 20,
};

/** The member's number: the highest of every active membership they hold, never lower than Free (mirrors photo_background_limit). */
export function backgroundLimit(activeTiers: readonly string[], elite: boolean, limits: Readonly<Record<string, number>> = DEFAULT_BACKGROUND_LIMITS): number {
  const tiers = ["free", ...activeTiers, ...(elite ? ["elite-concierge"] : [])];
  return Math.max(...tiers.map((t) => limits[t] ?? 0), limits.free ?? 5);
}

/**
 * Downgrades never delete (directive 44): every saved background is kept; the earliest saved up to the current number
 * stay selectable, later ones are kept but cannot be newly selected (mirrors photo_background_selectable).
 */
export function selectableBackgrounds<T extends { id: string; created_at: string }>(saved: readonly T[], limit: number): { item: T; selectable: boolean }[] {
  return [...saved].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)).map((item, i) => ({ item, selectable: i < limit }));
}

// ─── On-device compositing (no upload, no third party) ─────────────────────────────────────────────────────────────
/**
 * Replaces ONLY background pixels. `mask` holds the person probability per pixel (0 = background, 1 = person).
 * Wherever the mask is 1 the member's pixels are copied exactly, so faces, skin, hair and body can never be altered.
 * Edge pixels (0 < mask < 1) blend the member's own pixel with the background for a natural outline.
 */
export function compositeBackground(photo: Uint8ClampedArray, mask: ArrayLike<number>, background: Uint8ClampedArray): Uint8ClampedArray<ArrayBuffer> {
  if (photo.length !== background.length || mask.length * 4 !== photo.length) throw new Error("Image sizes do not match.");
  const out = new Uint8ClampedArray(photo.length);
  for (let i = 0; i < mask.length; i++) {
    const m = Math.min(1, Math.max(0, mask[i]));
    const o = i * 4;
    if (m === 1) { out[o] = photo[o]; out[o + 1] = photo[o + 1]; out[o + 2] = photo[o + 2]; out[o + 3] = photo[o + 3]; continue; }
    for (let c = 0; c < 3; c++) out[o + c] = Math.round(photo[o + c] * m + background[o + c] * (1 - m));
    out[o + 3] = 255;
  }
  return out;
}

/** A simple box blur of the whole frame, used only as the background layer behind the unaltered person. */
export function boxBlur(rgba: Uint8ClampedArray, width: number, height: number, radius = 8): Uint8ClampedArray<ArrayBuffer> {
  const pass = (src: Uint8ClampedArray, horizontal: boolean): Uint8ClampedArray<ArrayBuffer> => {
    const dst = new Uint8ClampedArray(src.length);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const sum = [0, 0, 0, 0]; let n = 0;
      for (let k = -radius; k <= radius; k++) {
        const xx = horizontal ? x + k : x, yy = horizontal ? y : y + k;
        if (xx < 0 || yy < 0 || xx >= width || yy >= height) continue;
        const o = (yy * width + xx) * 4;
        sum[0] += src[o]; sum[1] += src[o + 1]; sum[2] += src[o + 2]; sum[3] += src[o + 3]; n++;
      }
      const o = (y * width + x) * 4;
      for (let c = 0; c < 4; c++) dst[o + c] = Math.round(sum[c] / n);
    }
    return dst;
  };
  return pass(pass(rgba, true), false);
}

/** A vertical gradient between two catalog colors (#RRGGBB), the digital background layer. */
export function gradientBackground(width: number, height: number, from: string, to: string): Uint8ClampedArray<ArrayBuffer> {
  const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [a, b] = [rgb(from), rgb(to)];
  const out = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const t = height > 1 ? y / (height - 1) : 0;
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) out[o + c] = Math.round(a[c] + (b[c] - a[c]) * t);
      out[o + 3] = 255;
    }
  }
  return out;
}
