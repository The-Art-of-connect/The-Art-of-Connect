import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { SURFACE, findPrivateIn, privacyMessage, shieldCategories, type Category } from "@/lib/privacy-shield";

/**
 * Server actions: the Safety Shield's friendly pre-submit check and the refusal log (directive 53 §4).
 * The log keeps where it happened and which categories were found, never the member's words.
 * The database refuses the same content again on its own (public.shield_findings), so this is the courtesy layer.
 */

async function log(db: SupabaseClient, surface: string, categories: Category[], source: "app" | "database") {
  if (!SURFACE.test(surface) || !categories.length) return;
  try {
    await db.rpc("record_privacy_refusal", { p_surface: surface, p_categories: categories, p_source: source });
  } catch {
    // Logging never stands in the way of the member's next attempt.
  }
}

/** Checks the fields before saving. Returns the refusal message (and logs the categories) or null when clear. */
export async function privacyRefusal(db: SupabaseClient, surface: string, fields: (string | null | undefined)[], allow: Category[] = []) {
  const found = findPrivateIn(fields, allow);
  if (!found.length) return null;
  await log(db, surface, found, "app");
  return privacyMessage(found);
}

/** Turns a database Safety Shield refusal into the same message (and logs it); null for any other error. */
export async function shieldRefusal(db: SupabaseClient, surface: string, err: { message?: string } | null | undefined) {
  const found = shieldCategories(err?.message);
  if (!found) return null;
  await log(db, surface, found, "database");
  return privacyMessage(found);
}
