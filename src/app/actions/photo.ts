"use server";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { getMfaStatus, getViewer, hasRole, isInsidePreview } from "@/lib/auth";
import { audit } from "@/lib/admin";
import { createClient } from "@/lib/supabase/server";
import { allow } from "@/lib/ratelimit";
import { cleanImage } from "@/lib/photo-image";
import { isBackgroundMode } from "@/lib/photo-refresh";
import type { ActionResult } from "@/app/actions/admin";

/**
 * Annual Photograph Refresh and Photograph Customization (directive 53 §§2–3). The database enforces every rule
 * (set_profile_photo, set_photo_background, the background numbers); these actions only upload and call it.
 * Nothing here touches identity verification, memberships or matchmaking.
 */
const ok = (message: string): ActionResult => ({ ok: true, message });
const fail = (message: string): ActionResult => ({ ok: false, message });
const UUID = /^[0-9a-f-]{36}$/;
const SIGN_IN = fail("Please sign in with your own account (not a preview).");

async function self() {
  const viewer = await getViewer();
  if (!viewer || isInsidePreview(viewer) || viewer.viewAs) return null;
  const db = await createClient();
  return db ? { viewer, db } : null;
}
const fileFrom = (f: FormData, k: string) => { const v = f.get(k); return v instanceof File && v.size > 0 ? v : null; };

/** Stores an image in the member's own profile folder (allowed before a membership starts, for enrollment). */
async function uploadProfileImage(m: NonNullable<Awaited<ReturnType<typeof self>>>, file: File) {
  const img = await cleanImage(file);
  if (typeof img === "string") return { error: img } as const;
  const path = `u/${m.viewer.id}/profile/${randomUUID()}.${img.ext}`;
  const { error } = await m.db.storage.from("member-photos").upload(path, img.data, { contentType: img.type, upsert: false });
  return error ? ({ error: "The photograph couldn't be uploaded. Please try again." } as const) : ({ path } as const);
}

/** A new current photograph: at enrollment, when refreshing, or voluntarily at any time. Restarts the 12 months. */
export async function setCurrentPhoto(_p: ActionResult, f: FormData): Promise<ActionResult> {
  const m = await self(); if (!m) return SIGN_IN;
  const file = fileFrom(f, "photo"); if (!file) return fail("Choose a recent photograph of yourself.");
  if (f.get("confirm") !== "on") return fail("Please confirm this is a recent, unaltered photograph of you.");
  if (!(await allow(`profile-photo:${m.viewer.id}`, 10, 3600))) return fail("Please wait a little before trying again.");
  const up = await uploadProfileImage(m, file); if ("error" in up) return fail(up.error!);
  const { error } = await m.db.rpc("set_profile_photo", { p_path: up.path });
  if (error) { await m.db.storage.from("member-photos").remove([up.path]); return fail("Not saved. Please try again."); }
  revalidatePath("/app/connect", "layout");
  revalidatePath("/app/onboarding");
  return ok("Thank you. Your photograph is current for the next 12 months.");
}

/** Original, blur or a saved digital background. Never changes the photograph's date (enforced by the database). */
export async function savePhotoBackground(_p: ActionResult, f: FormData): Promise<ActionResult> {
  const m = await self(); if (!m) return SIGN_IN;
  const mode = f.get("mode");
  if (!isBackgroundMode(mode)) return fail("Choose original, blur or a digital background.");
  const saved = String(f.get("saved") ?? "");
  if (mode === "digital" && !UUID.test(saved)) return fail("Choose one of your saved digital backgrounds.");
  // A processed version is produced on the member's own device and accepted only when the owner has switched
  // on-device processing on (the database checks the setting again).
  let display: string | null = null;
  const processed = mode === "original" ? null : fileFrom(f, "processed");
  if (processed) {
    const { data: on } = await m.db.from("platform_settings").select("value").eq("key", "photo_background_on_device").maybeSingle();
    if (on?.value === true) {
      const up = await uploadProfileImage(m, processed); if ("error" in up) return fail(up.error!);
      display = up.path;
    }
  }
  const { error } = await m.db.rpc("set_photo_background", { p_mode: mode, p_saved: mode === "digital" ? saved : null, p_display_path: display });
  if (error) {
    if (display) await m.db.storage.from("member-photos").remove([display]);
    return fail(error.message.includes("membership") ? error.message : error.message.includes("photograph first") ? "Add your current photograph first." : "Not saved. Please try again.");
  }
  revalidatePath("/app/connect", "layout");
  return ok(mode === "original" ? "Your original background is shown." : mode === "blur" ? "Blurred background saved." : "Digital background saved. It is labeled as a digital background.");
}

/** Keep a catalog background in My saved backgrounds (up to the number included with the membership). */
export async function keepDigitalBackground(_p: ActionResult, f: FormData): Promise<ActionResult> {
  const m = await self(); if (!m) return SIGN_IN;
  const id = String(f.get("background") ?? ""); if (!UUID.test(id)) return fail("Not found.");
  const { error } = await m.db.from("member_photo_backgrounds").insert({ user_id: m.viewer.id, background_id: id });
  if (error) return fail(error.message.includes("number of digital backgrounds") ? "You've saved the number of digital backgrounds included with your membership. Remove one to add another." : error.code === "23505" ? "Already saved." : "Not saved. Please try again.");
  revalidatePath("/app/connect/profile");
  return ok("Background saved.");
}

/** The member may remove a saved background themselves at any time (a downgrade never removes one). */
export async function removeDigitalBackground(_p: ActionResult, f: FormData): Promise<ActionResult> {
  const m = await self(); if (!m) return SIGN_IN;
  const id = String(f.get("id") ?? ""); if (!UUID.test(id)) return fail("Not found.");
  const { data: cur } = await m.db.from("profile_photos").select("background_id").eq("user_id", m.viewer.id).maybeSingle();
  if (cur?.background_id === id) return fail("This background is in use. Choose another background first.");
  await m.db.from("member_photo_backgrounds").delete().eq("id", id).eq("user_id", m.viewer.id);
  revalidatePath("/app/connect/profile");
  return ok("Removed.");
}

// ─── Owner Portal ───────────────────────────────────────────────────────────────────────────────────────────────────
async function owner() {
  const viewer = await getViewer();
  if (!viewer || viewer.viewAs || !hasRole(viewer, ["owner"])) return null;
  if (!(await getMfaStatus()).verified) return null;
  const db = await createClient();
  return db ? { viewer, db } : null;
}

export async function saveBackgroundLimit(_p: ActionResult, f: FormData): Promise<ActionResult> {
  const o = await owner(); if (!o) return fail("Only the owner can do this.");
  const slug = String(f.get("package") ?? "");
  const n = Number(f.get("max"));
  if (!/^[a-z0-9-]{2,40}$/.test(slug) || !Number.isInteger(n) || n < 0 || n > 100) return fail("Enter a whole number from 0 to 100.");
  const { error } = await o.db.from("photo_background_limits").update({ max_backgrounds: n, updated_at: new Date().toISOString() }).eq("package_slug", slug);
  if (error) return fail("Not saved.");
  await audit("photo.background_limit", "photo_background_limits", slug, { max: n });
  revalidatePath("/admin/photographs");
  return ok("Saved. Saved backgrounds are never removed when a number is lowered.");
}

export async function saveBackgroundCatalogEntry(_p: ActionResult, f: FormData): Promise<ActionResult> {
  const o = await owner(); if (!o) return fail("Only the owner can do this.");
  const hex = /^#[0-9a-fA-F]{6}$/;
  const name = String(f.get("name") ?? "").trim().slice(0, 80);
  const from = String(f.get("color_from") ?? ""), to = String(f.get("color_to") ?? "");
  const id = String(f.get("id") ?? "");
  if (name.length < 2 || !hex.test(from) || !hex.test(to)) return fail("Add a name and two colors.");
  const row = { name, color_from: from, color_to: to, is_active: f.get("is_active") === "on", sort_order: Number(f.get("sort_order")) || 100, updated_at: new Date().toISOString() };
  const { error } = UUID.test(id)
    ? await o.db.from("photo_background_catalog").update(row).eq("id", id)
    : await o.db.from("photo_background_catalog").insert({ ...row, slug: name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || `bg-${Date.now()}` });
  if (error) return fail(error.code === "23505" ? "A background with that name already exists." : "Not saved.");
  await audit("photo.background_catalog", "photo_background_catalog", id || name, { name, active: row.is_active });
  revalidatePath("/admin/photographs");
  return ok("Background saved.");
}
