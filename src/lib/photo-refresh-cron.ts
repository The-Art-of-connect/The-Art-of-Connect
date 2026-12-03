import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendEmail } from "@/lib/email";
import { templates } from "@/lib/email-templates";

/**
 * Annual Photograph Refresh reminders (directive 53 §2). The database decides who is due (owner settings
 * photo_refresh_reminders_enabled and photo_refresh_reminder_days; PROPOSED 30 and 7 days, off until the founder
 * approves). Each reminder is sent at most once per photograph and recorded in photo_refresh_reminders.
 */
export async function photoRefreshCron(now = new Date()) {
  const db = createAdminClient();
  if (!db) return { sent: 0 };
  const { data: due } = await db.rpc("photo_refresh_reminders_due", { p_now: now.toISOString() });
  let sent = 0;
  for (const r of (due ?? []) as { user_id: string; confirmed_at: string; days_before: number; expires_at: string }[]) {
    const { data: p } = await db.from("profiles").select("email, display_name, status").eq("id", r.user_id).maybeSingle();
    if (!p?.email || p.status !== "active") continue;
    const expires = new Date(r.expires_at).toLocaleDateString("en-US", { dateStyle: "long" });
    const days = Math.max(0, Math.ceil((new Date(r.expires_at).getTime() - now.getTime()) / 86_400_000));
    const res = await sendEmail(p.email, templates.photoRefreshReminder({ name: p.display_name, expires, days }),
      { category: "membership", idempotencyKey: `photo-refresh-${r.user_id}-${r.confirmed_at}-${r.days_before}` });
    if (res.ok) {
      await db.from("photo_refresh_reminders").insert({ user_id: r.user_id, confirmed_at: r.confirmed_at, days_before: r.days_before });
      sent++;
    }
  }
  return { sent };
}
