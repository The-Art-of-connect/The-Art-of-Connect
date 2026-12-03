import { requireStaff } from "@/lib/auth";
import { date, rolesFor } from "@/lib/admin";
import { createClient } from "@/lib/supabase/server";
import { resolveReport } from "@/app/actions/admin";
import { ActionForm } from "@/components/admin/ActionForm";
import Link from "next/link";
import { Empty, PageHeader, Panel, Stat } from "@/components/admin/ui";
import { CATEGORY_LABEL, type Category } from "@/lib/privacy-shield";

export default async function ModerationPage() {
  await requireStaff(rolesFor("/admin/moderation"));
  const supabase = await createClient();
  const { data: reports } = supabase
    ? await supabase.from("moderation_reports").select("*").order("created_at", { ascending: false }).limit(100)
    : { data: [] as any[] };
  // Personal information protection (directive 53 §4): attempted disclosures the Safety Shield refused (where and which
  // categories only; the words themselves are never stored) and open "private information" reports in each area.
  const since = new Date(Date.now() - 30 * 86400000).toISOString();
  const [refusals, socialOpen, businessOpen, careOpen, circleOpen] = supabase
    ? await Promise.all([
        supabase.from("privacy_refusals").select("surface, categories").gte("created_at", since).limit(5000),
        supabase.from("social_reports").select("id", { count: "exact", head: true }).eq("reason", "private_information").eq("status", "open"),
        supabase.schema("business").from("reports").select("id", { count: "exact", head: true }).eq("reason", "private_information").in("status", ["open", "reviewing"]),
        supabase.from("moderation_reports").select("id", { count: "exact", head: true }).eq("reason", "private_information").in("status", ["open", "reviewing"]),
        supabase.from("circle_reports").select("id", { count: "exact", head: true }).eq("reason", "personal-information").eq("status", "open"),
      ])
    : [{ data: [] }, { count: 0 }, { count: 0 }, { count: 0 }, { count: 0 }];
  const byCategory: Record<string, number> = {};
  const bySurface: Record<string, number> = {};
  for (const r of (refusals.data ?? []) as { surface: string; categories: string[] }[]) {
    bySurface[r.surface] = (bySurface[r.surface] ?? 0) + 1;
    for (const c of r.categories) byCategory[c] = (byCategory[c] ?? 0) + 1;
  }
  const sorted = (m: Record<string, number>) => Object.entries(m).sort((a, b) => b[1] - a[1]);

  return (
    <>
      <PageHeader eyebrow="Care" title="Content moderation" />
      <p className="mb-6 max-w-2xl text-sm text-muted">Reports from In Love and In Business. In Life is outside moderation to protect confidentiality; concerns about a counselor go through counselor verification.</p>
      <Panel title="Private information protection (last 30 days)">
        <div className="grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label="Disclosures refused" value={(refusals.data ?? []).length} />
          <Stat label="Open reports · Connect" value={socialOpen.count ?? 0} />
          <Stat label="Open reports · Professional Society" value={businessOpen.count ?? 0} />
          <Stat label="Open reports · In Love and circles" value={(careOpen.count ?? 0) + (circleOpen.count ?? 0)} />
        </div>
        <div className="grid gap-6 px-5 pb-5 text-sm sm:grid-cols-2">
          <div>
            <p className="text-xs font-semibold tracking-wide text-gold uppercase">What members tried to share</p>
            <ul className="mt-2 space-y-1">{sorted(byCategory).map(([c, n]) => <li key={c} className="flex justify-between"><span>{CATEGORY_LABEL[c as Category] ?? c}</span><span className="tabular-nums text-muted">{n}</span></li>)}</ul>
            {!Object.keys(byCategory).length && <p className="mt-2 text-faint">None.</p>}
          </div>
          <div>
            <p className="text-xs font-semibold tracking-wide text-gold uppercase">Where</p>
            <ul className="mt-2 space-y-1">{sorted(bySurface).slice(0, 12).map(([sfc, n]) => <li key={sfc} className="flex justify-between"><span>{sfc}</span><span className="tabular-nums text-muted">{n}</span></li>)}</ul>
            {!Object.keys(bySurface).length && <p className="mt-2 text-faint">None.</p>}
          </div>
        </div>
        <p className="px-5 pb-5 text-xs text-muted">
          Only the place and the kind of information are recorded, never the words. Review and remove reported content in{" "}
          <Link href="/admin/social" className="underline">Community &amp; Social</Link>, <Link href="/admin/business" className="underline">Founding Community &amp; Business Growth</Link>{" "}
          and <Link href="/admin/circle" className="underline">Global Conversation Control Center</Link>. Text inside images isn’t scanned; reports cover it.
        </p>
      </Panel>

      <Panel title="Reports">
        <table className="data-table">
          <thead><tr><th>Experience</th><th>Reason</th><th>Details</th><th>Status</th><th>Filed</th><th /></tr></thead>
          <tbody>
            {(reports ?? []).map((r: any) => (
              <tr key={r.id}>
                <td className="capitalize">{r.experience}</td><td className="text-text">{r.reason}</td>
                <td className="max-w-xs truncate">{r.details ?? "—"}</td><td><span className="chip">{r.status}</span></td><td>{date(r.created_at)}</td>
                <td>
                  <ActionForm action={resolveReport} className="flex gap-2">
                    <input type="hidden" name="id" value={r.id} />
                    <button name="status" value="actioned" className="btn btn-gold btn-sm">Action</button>
                    <button name="status" value="dismissed" className="btn btn-ghost btn-sm">Dismiss</button>
                  </ActionForm>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!reports?.length && <Empty>No reports. All quiet.</Empty>}
      </Panel>
    </>
  );
}
