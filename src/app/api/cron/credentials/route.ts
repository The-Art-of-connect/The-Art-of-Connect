import { NextResponse } from "next/server";
import { verifyCron } from "@/lib/cron";
import { createAdminClient } from "@/lib/supabase/admin";
import { ownerAlertAddress, sendEmail } from "@/lib/email";
import { templates } from "@/lib/email-templates";

export const dynamic = "force-dynamic";

/**
 * Professional Credential Intelligence (directive 53 §5): daily license and insurance expiration check
 * (netlify/functions/credentials-dispatch.mts). The database marks lapsed records expired (bookings that need them are
 * then refused), queues reminders at the proposed 60/30/7 days (pending founder approval) and records owner alerts.
 * The owner email carries counts only, never provider or credential details.
 */
export async function POST(req: Request) {
  if (!verifyCron(req, "credentials")) return NextResponse.json({ ok: false }, { status: 401 });
  const db = createAdminClient();
  if (!db) return NextResponse.json({ ok: false, reason: "no database" }, { status: 503 });
  const { data, error } = await db.rpc("credential_expiry_tick");
  if (error) return NextResponse.json({ ok: false, reason: "check failed" }, { status: 500 });
  const r = (data ?? {}) as { credentials_lapsed?: number; insurance_lapsed?: number; reminders?: number };
  const lapsed = (r.credentials_lapsed ?? 0) + (r.insurance_lapsed ?? 0);
  if (lapsed > 0) {
    await sendEmail(ownerAlertAddress(), templates.ownerAlert({
      title: "Professional credentials lapsed",
      summary: `${lapsed} license or insurance record(s) expired today. Affected regulated bookings are paused until renewals are verified.`,
      portalPath: "/admin/compliance",
    }), { category: "owner_alert", idempotencyKey: `credential-lapse-${new Date().toISOString().slice(0, 10)}` }).catch(() => null);
  }
  return NextResponse.json({ ok: true, ...r });
}
