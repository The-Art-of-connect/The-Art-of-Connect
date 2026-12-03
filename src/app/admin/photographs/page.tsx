import { requireStaff } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { ActionForm } from "@/components/admin/ActionForm";
import { PageHeader } from "@/components/admin/ui";
import { saveBackgroundCatalogEntry, saveBackgroundLimit } from "@/app/actions/photo";
import { brandName } from "@/lib/brand";

export const dynamic = "force-dynamic";
export const metadata = { title: "Photographs" };

/** Owner: Annual Photograph Refresh settings, digital background numbers per membership and the background catalog. */
export default async function PhotographsAdmin() {
  await requireStaff(["owner"]);
  const db = (await createClient())!;
  const [{ data: limits }, { data: catalog }, { data: settings }] = await Promise.all([
    db.from("photo_background_limits").select("package_slug, label, max_backgrounds").order("sort_order"),
    db.from("photo_background_catalog").select("id, name, color_from, color_to, is_active, sort_order").order("sort_order"),
    db.from("platform_settings").select("key, value, description").in("key", ["photo_refresh_months", "photo_refresh_reminder_days", "photo_refresh_reminders_enabled", "photo_background_on_device"]),
  ]);
  const setting = (k: string) => JSON.stringify(settings?.find((s) => s.key === k)?.value ?? null);

  return (
    <>
      <PageHeader eyebrow="Owner Portal" title="Photographs" />
      <p className="-mt-4 mb-6 max-w-3xl text-sm text-muted">
        {brandName("annual-photograph-refresh")} and {brandName("photograph-customization")} (directive 53 §§2–3; working names awaiting your approval).
        An expired photograph is hidden from other members and shown as a question mark; it never restricts a membership, matchmaking or any paid privilege,
        and it is separate from identity verification.
      </p>

      <section className="glass p-6">
        <h2 className="display text-2xl">Refresh settings</h2>
        <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
          <div><dt className="text-faint">Months a photograph stays current</dt><dd>{setting("photo_refresh_months")}</dd></div>
          <div><dt className="text-faint">Reminder days before expiry (proposed, awaiting approval)</dt><dd>{setting("photo_refresh_reminder_days")}</dd></div>
          <div><dt className="text-faint">Reminder emails</dt><dd>{setting("photo_refresh_reminders_enabled") === "true" ? "On" : "Off until approved"}</dd></div>
          <div><dt className="text-faint">On-device background processing</dt><dd>{setting("photo_background_on_device") === "true" ? "On" : "Off until approved"}</dd></div>
        </dl>
        <p className="mt-3 text-xs text-muted">These are platform settings (photo_refresh_months, photo_refresh_reminder_days, photo_refresh_reminders_enabled, photo_background_on_device), changed in Settings after approval.</p>
      </section>

      <section className="glass mt-8 p-6">
        <h2 className="display text-2xl">Digital backgrounds per membership</h2>
        <p className="mt-1 text-xs text-muted">Free 5 and Elite Concierge 20 are approved; the other numbers are proposed. Original and blur are always available to everyone. Lowering a number never deletes a member&rsquo;s saved backgrounds.</p>
        <ul className="mt-4 grid gap-3 sm:grid-cols-3">
          {(limits ?? []).map((l) => (
            <li key={l.package_slug}>
              <ActionForm action={saveBackgroundLimit} className="flex items-end gap-2 text-sm">
                <input type="hidden" name="package" value={l.package_slug} />
                <label className="flex-1">{l.label}<input name="max" type="number" min={0} max={100} defaultValue={l.max_backgrounds} className="field mt-1 w-full" /></label>
                <button className="btn btn-ghost btn-sm">Save</button>
              </ActionForm>
            </li>
          ))}
        </ul>
      </section>

      <section className="glass mt-8 p-6">
        <h2 className="display text-2xl">Background catalog</h2>
        <p className="mt-1 text-xs text-muted">Branded gradients only. Members see each one labeled as a digital background. Hiding a background keeps it for members who already use it.</p>
        <ul className="mt-4 space-y-3">
          {[...(catalog ?? []), null].map((c) => (
            <li key={c?.id ?? "new"}>
              <ActionForm action={saveBackgroundCatalogEntry} className="flex flex-wrap items-end gap-2 text-sm">
                {c && <input type="hidden" name="id" value={c.id} />}
                <span className="h-10 w-10 rounded-lg border border-line" style={{ background: c ? `linear-gradient(${c.color_from}, ${c.color_to})` : undefined }} />
                <label>Name<input name="name" defaultValue={c?.name ?? ""} placeholder={c ? undefined : "New background"} className="field mt-1 w-44" /></label>
                <label>Top<input name="color_from" type="color" defaultValue={c?.color_from ?? "#F8F3E9"} className="mt-1 block h-9 w-14" /></label>
                <label>Bottom<input name="color_to" type="color" defaultValue={c?.color_to ?? "#E8D9C5"} className="mt-1 block h-9 w-14" /></label>
                <label>Order<input name="sort_order" type="number" defaultValue={c?.sort_order ?? 100} className="field mt-1 w-20" /></label>
                <label className="flex items-center gap-1"><input type="checkbox" name="is_active" defaultChecked={c?.is_active ?? true} /> Shown</label>
                <button className="btn btn-ghost btn-sm">{c ? "Save" : "Add"}</button>
              </ActionForm>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
