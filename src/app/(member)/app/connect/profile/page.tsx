import Link from "next/link";
import { getViewer, isInsidePreview } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { ActionForm } from "@/components/admin/ActionForm";
import { saveSocialProfile, updateSocialPhoto, uploadSocialPhoto } from "@/app/actions/social";
import { INTERESTS, SEEKING } from "@/lib/social";
import { signPhotos } from "@/lib/social-server";
import { Avatar } from "@/components/social/ui";
import { PhotoBackgroundPicker } from "@/components/social/PhotoBackgroundPicker";
import { keepDigitalBackground, removeDigitalBackground, setCurrentPhoto } from "@/app/actions/photo";
import { photoStatus, selectableBackgrounds, isBackgroundMode } from "@/lib/photo-refresh";
import { brandName } from "@/lib/brand";

export const metadata = { title: "My profile" };
const VIS = [["members", "All members"], ["connections", "My connections"], ["private", "Only me"]] as const;

/** My Story: profile, photographs and what I'm available for. Everything is optional and editable. */
export default async function MyProfile() {
  const viewer = (await getViewer())!;
  if (isInsidePreview(viewer) || viewer.viewAs) return <p className="rounded-2xl border border-gold/40 bg-gold/10 p-4 text-sm">Preview: sign in with your own account to edit a profile.</p>;
  const db = (await createClient())!;
  const [{ data: p }, { data: photos }, { data: limit }] = await Promise.all([
    db.from("social_profiles").select("*").eq("user_id", viewer.id).maybeSingle(),
    db.from("social_photos").select("id, path, caption, visibility").eq("user_id", viewer.id).eq("status", "active").order("created_at", { ascending: false }),
    db.rpc("social_photo_limit", { p: viewer.id }),
  ]);
  // Annual Photograph Refresh and Photograph Customization (directive 53 §§2–3).
  const [{ data: mine }, { data: bgLimit }, { data: catalog }, { data: savedRows }, { data: onDevice }] = await Promise.all([
    db.rpc("my_profile_photo"),
    db.rpc("photo_background_limit", { p: viewer.id }),
    db.from("photo_background_catalog").select("id, name, color_from, color_to").eq("is_active", true).order("sort_order"),
    db.from("member_photo_backgrounds").select("id, background_id, created_at").eq("user_id", viewer.id),
    db.from("platform_settings").select("value").eq("key", "photo_background_on_device").maybeSingle(),
  ]);
  const photo = mine as { path: string; display_path: string | null; confirmed_at: string; background_mode: string; background_id: string | null } | null;
  const status = photoStatus(photo ? new Date(photo.confirmed_at) : null);
  const limitN = Number(bgLimit ?? 5);
  const cat = Object.fromEntries((catalog ?? []).map((c) => [c.id, c]));
  const savedList = selectableBackgrounds(savedRows ?? [], limitN).map(({ item, selectable }) => ({
    id: item.id, name: cat[item.background_id]?.name ?? "Retired background", from: cat[item.background_id]?.color_from ?? "#E4E2DF",
    to: cat[item.background_id]?.color_to ?? "#A9A6A1", selectable: selectable && Boolean(cat[item.background_id]), catalogId: item.background_id,
  }));
  const savedIds = new Set(savedList.map((x) => x.catalogId));
  const urls = await signPhotos(db, [...(photos ?? []).map((x) => x.path), p?.avatar_path, photo?.path, photo?.display_path]);
  const ownPhotoUrl = photo ? urls[photo.display_path ?? photo.path] ?? urls[photo.path] ?? null : null;
  const fmt = (d: Date | null) => (d ? d.toLocaleDateString("en-US", { dateStyle: "long" }) : "");
  const { data: badge } = await db.from("elite_badges").select("status").eq("user_id", viewer.id).maybeSingle();
  const elite = badge?.status === "active";
  const has = (list: string[] | null | undefined, v: string) => Boolean(list?.includes(v));

  return (
    <div className="space-y-8">
      <header className="flex items-center gap-4">
        <Avatar name={viewer.displayName} url={ownPhotoUrl} size={72} digital={photo?.background_mode === "digital" && Boolean(photo?.display_path)} />
        <div>
          <p className="eyebrow">My Story</p>
          <h1 className="display text-4xl">{viewer.displayName ?? "My profile"}</h1>
          <Link href={`/app/connect/members/${viewer.id}`} className="text-sm text-gold underline">See my profile as members see it</Link>
        </div>
      </header>

      <section id="photograph" className="glass p-6">
        <h2 className="display text-2xl">{brandName("annual-photograph-refresh")}</h2>
        {status.state === "missing" && <p className="mt-2 text-sm text-muted">Please add a recent photograph of yourself. Until you do, members see a question mark.</p>}
        {status.state === "current" && <p className="mt-2 text-sm text-muted">Your photograph is current until {fmt(status.expiresAt)}. You may update it anytime.</p>}
        {status.state === "refresh_soon" && <p className="mt-2 rounded-2xl border border-gold/40 bg-gold/10 p-3 text-sm">When you have a moment, please add a fresh photograph. Your current one stays visible until {fmt(status.expiresAt)}.</p>}
        {status.state === "expired" && <p className="mt-2 rounded-2xl border border-gold/40 bg-gold/10 p-3 text-sm">Your photograph is more than a year old, so other members now see a question mark in its place. Add a recent photograph whenever you&rsquo;re ready. Your membership, matchmaking and privileges are unaffected.</p>}
        <ActionForm action={setCurrentPhoto} className="mt-4 grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
          <label className="text-sm">A recent photograph of you<input type="file" name="photo" required accept="image/jpeg,image/png,image/webp" className="mt-1 block w-full text-sm" /></label>
          <button className="btn btn-gold btn-sm">{photo ? "Update my photograph" : "Add my photograph"}</button>
          <label className="flex items-start gap-2 text-xs text-muted sm:col-span-2"><input type="checkbox" name="confirm" required className="mt-0.5" /> This is a recent photograph of me, without filters or alterations to my appearance.</label>
        </ActionForm>
        <p className="mt-2 text-[0.7rem] text-faint">Your photograph is renewed every 12 months. This is separate from identity verification and never costs anything. Location and camera details are removed automatically.</p>
      </section>

      <section id="background" className="glass p-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 className="display text-2xl">{brandName("photograph-customization")}</h2>
          <p className="text-xs text-muted">{savedList.length} of {limitN} digital backgrounds saved with your membership</p>
        </div>
        {photo ? (
          <PhotoBackgroundPicker photoUrl={urls[photo.path] ?? null} mode={isBackgroundMode(photo.background_mode) ? photo.background_mode : "original"}
            selected={photo.background_id} onDevice={onDevice?.value === true}
            saved={savedList.map(({ id, name, from, to, selectable }) => ({ id, name, from, to, selectable }))} />
        ) : <p className="mt-2 text-sm text-muted">Add your photograph first. Your original background and a blurred background are always available.</p>}
        {savedList.some((x) => !x.selectable) && <p className="mt-3 text-xs text-muted">Backgrounds you saved with an earlier membership are kept. Those beyond your current number can&rsquo;t be selected right now; nothing has been deleted.</p>}
        <details className="mt-4">
          <summary className="cursor-pointer text-sm font-semibold">Digital background collection</summary>
          <ul className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {(catalog ?? []).map((c) => (
              <li key={c.id} className="rounded-xl border border-line p-2 text-xs">
                <span className="block h-12 rounded-lg" style={{ background: `linear-gradient(${c.color_from}, ${c.color_to})` }} />
                <span className="mt-1 block">{c.name}</span>
                {savedIds.has(c.id) ? (
                  <ActionForm action={removeDigitalBackground}><input type="hidden" name="id" value={savedList.find((x) => x.catalogId === c.id)!.id} /><button className="btn btn-ghost btn-sm !px-2">Remove</button></ActionForm>
                ) : (
                  <ActionForm action={keepDigitalBackground}><input type="hidden" name="background" value={c.id} /><button className="btn btn-ghost btn-sm !px-2" disabled={savedList.length >= limitN}>Save</button></ActionForm>
                )}
              </li>
            ))}
          </ul>
        </details>
      </section>

      <ActionForm action={saveSocialProfile} className="glass space-y-5 p-6">
        <h2 className="display text-2xl">About me</h2>
        <label className="block text-sm">Headline<input name="headline" defaultValue={p?.headline ?? ""} maxLength={120} className="field mt-1 w-full" placeholder="Founder · Traveler · Lifelong learner" /></label>
        <label className="block text-sm">My story<textarea name="bio" defaultValue={p?.bio ?? ""} rows={4} maxLength={1000} className="field mt-1 w-full" placeholder="What brings you joy, what you're building, what you'd love to share" /></label>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="text-sm">City<input name="city" defaultValue={p?.city ?? ""} className="field mt-1 w-full" /></label>
          <label className="text-sm">State / region<input name="region" defaultValue={p?.region ?? ""} className="field mt-1 w-full" /></label>
          <label className="text-sm">Country<input name="country" defaultValue={p?.country ?? ""} className="field mt-1 w-full" /></label>
        </div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="show_location" defaultChecked={p?.show_location} /> Show my city, region and country on my profile</label>
        <fieldset>
          <legend className="text-sm font-semibold">Interests (up to 20)</legend>
          <div className="mt-2 flex flex-wrap gap-2">{INTERESTS.map(([k, v]) => (
            <label key={k} className="cursor-pointer rounded-full border border-line px-3 py-1 text-sm has-[:checked]:border-[#e8701a] has-[:checked]:bg-[#e8701a]/10"><input type="checkbox" name="interests" value={k} defaultChecked={has(p?.interests, k)} className="sr-only" />{v}</label>
          ))}</div>
        </fieldset>
        <fieldset>
          <legend className="text-sm font-semibold">I&rsquo;m available for</legend>
          <p className="text-xs text-muted">You decide. Nobody is ever required to mentor or connect. Romance stays in The Personal Society.</p>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">{SEEKING.map(([k, v]) => (
            <label key={k} className="flex items-center gap-2 text-sm"><input type="checkbox" name="seeking" value={k} defaultChecked={has(p?.seeking, k)} /> {v}</label>
          ))}</div>
        </fieldset>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="discoverable" defaultChecked={p?.discoverable} /> Let members find me in Find People Like Me (only for what I&rsquo;m available for)</label>
        <label className="block text-sm">Who can see my profile
          <select name="profile_visibility" defaultValue={p?.profile_visibility ?? "members"} className="field mt-1 w-full">
            <option value="members">All members</option>
            <option value="connections">Only my connections</option>
            {elite && <option value="elite">Elite members and my connections (Elite privacy)</option>}
          </select>
        </label>
        <button className="btn btn-gold btn-sm">Save my profile</button>
      </ActionForm>

      <section className="glass p-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 className="display text-2xl">My photographs</h2>
          <p className="text-xs text-muted">{photos?.length ?? 0} of {Number(limit ?? 5)} with your membership</p>
        </div>
        <ActionForm action={uploadSocialPhoto} className="mt-4 grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <label className="text-sm">Photograph<input type="file" name="photo" required accept="image/jpeg,image/png,image/webp" className="mt-1 block w-full text-sm" /></label>
          <label className="text-sm">Who can see it<select name="visibility" className="field mt-1 w-full">{VIS.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <button className="btn btn-gold btn-sm">Add</button>
          <label className="text-sm sm:col-span-2">Caption (optional)<input name="caption" maxLength={300} className="field mt-1 w-full" /></label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="avatar" /> Use as profile photo</label>
        </ActionForm>
        <p className="mt-2 text-[0.7rem] text-faint">Location and camera details are removed automatically. Photos marked &ldquo;Only me&rdquo; or &ldquo;My connections&rdquo; are protected by our storage rules, not just hidden.</p>
        <ul className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {(photos ?? []).map((ph) => (
            <li key={ph.id} className="overflow-hidden rounded-2xl border border-line">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {urls[ph.path] && <img src={urls[ph.path]} alt={ph.caption ?? ""} className="aspect-square w-full object-cover" />}
              <ActionForm action={updateSocialPhoto} className="space-y-1 p-2 text-xs">
                <input type="hidden" name="id" value={ph.id} />
                <select name="visibility" defaultValue={ph.visibility} className="field w-full !py-1 text-xs">{VIS.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
                <div className="flex flex-wrap gap-1">
                  <button name="op" value="visibility" className="btn btn-ghost btn-sm !px-2">Save</button>
                  <button name="op" value="avatar" className="btn btn-ghost btn-sm !px-2">{p?.avatar_path === ph.path ? "Profile ✓" : "Profile"}</button>
                  <button name="op" value="delete" className="btn btn-ghost btn-sm !px-2 text-danger">Delete</button>
                </div>
              </ActionForm>
            </li>
          ))}
        </ul>
      </section>

      <Link href="/app/connect/preferences" className="glass block p-6 transition hover:border-gold">
        <p className="display text-2xl">My connection preferences →</p>
        <p className="mt-1 text-sm text-muted">A few private questions, answered at your own pace, so recommendations fit each kind of connection. Only you can see your answers.</p>
      </Link>
    </div>
  );
}
