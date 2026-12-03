import { createHash } from "node:crypto";

/** Daily: asks the site to run the professional license and insurance expiration check (directive 53 §5). */
export default async () => {
  const key = process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY;
  const site = process.env.URL;
  if (!key || !site) return new Response("not configured", { status: 200 });
  const signature = createHash("sha256").update(`${key}:cron:credentials`).digest("hex");
  const res = await fetch(`${site}/api/cron/credentials`, { method: "POST", headers: { "x-cron-signature": signature } });
  return new Response(await res.text(), { status: 200 });
};

export const config = { schedule: "17 9 * * *" };
