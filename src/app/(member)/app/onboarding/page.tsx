import { redirect } from "next/navigation";
import { eliteCanChoose } from "@/lib/elite";
import { MemberBilling } from "@/components/MemberBilling";
import { getViewer, isInsidePreview } from "@/lib/auth";
import { getCatalogue } from "@/lib/catalogue";
import { getLaunchState } from "@/lib/launch";
import type { Selection } from "@/lib/pricing";
import { createClient } from "@/lib/supabase/server";
import { ActionForm } from "@/components/admin/ActionForm";
import { setCurrentPhoto } from "@/app/actions/photo";

export const metadata = { title: "Complete your membership" };

export default async function OnboardingPage() {
  const viewer = (await getViewer())!;
  const eliteDb = isInsidePreview(viewer) ? null : await createClient();
  const { data: eliteRow } = eliteDb ? await eliteDb.from("elite_candidates").select("status").eq("user_id", viewer.id).maybeSingle() : { data: null };
  const eliteInvited = eliteCanChoose(eliteRow?.status);
  if (viewer.accountType !== "member") redirect("/app");
  const supabase = (await createClient())!;
  const [{ data: auth }, { data: accepted }, { data: sub }, catalogue, launch] = await Promise.all([
    supabase.auth.getUser(),
    supabase.from("legal_acceptances").select("document_slug").eq("user_id", viewer.id).eq("document_slug", "terms-of-service").limit(1),
    supabase.from("subscriptions").select("id").eq("user_id", viewer.id).in("status", ["active", "trialing", "past_due"]).maybeSingle(),
    getCatalogue(),
    getLaunchState(),
  ]);
  if (sub) redirect("/app/membership");
  const { data: trialOpen } = isInsidePreview(viewer) ? { data: true } : await supabase.rpc("trial_available", { p: viewer.id });

  const saved = (auth.user?.user_metadata?.selection ?? {}) as Partial<Selection>;
  const initial: Selection = {
    experiences: Array.isArray(saved.experiences) ? saved.experiences : [],
    interval: saved.interval === "year" ? "year" : "month",
    couples: Boolean(saved.couples),
    addons: Array.isArray(saved.addons) ? saved.addons : [],
    package: typeof (saved as { package?: unknown }).package === "string" ? (saved as { package: string }).package : null,
  };
  // Registration records acceptance of the Terms in effect; updated agreements are handled by the member area's acceptance step.
  const agreed = Boolean(accepted?.length);
  // Directive 53 §2: a current photograph is required during enrollment (stored privately in the member's own folder;
  // separate from identity verification and free). Previews skip it; if the photograph records are not available yet
  // the step is shown but does not hold enrollment back.
  const photoCheck = isInsidePreview(viewer) ? { data: { current: true }, error: null } : await supabase.rpc("my_profile_photo");
  const hasPhoto = Boolean(photoCheck.error) || Boolean((photoCheck.data as { current?: boolean } | null)?.current);
  const ready = agreed && hasPhoto;

  return (
    <>
      <p className="eyebrow">Welcome, {viewer.displayName ?? "member"}</p>
      <h1 className="display mt-4 text-5xl">Choose your membership.</h1>
      <p className="mt-3 max-w-2xl text-muted">{trialOpen ? "Start with a 15-day free trial or join today. " : ""}The Art of Becoming stays free either way, and we encourage you to keep discovering yourself as you go.</p>
      <ol className="mt-10 space-y-12">
        <li className="glass p-7 sm:p-9">
          <p className="flex items-baseline gap-3"><span className="display text-3xl text-gold">01</span><span className="text-lg font-semibold">Your agreements</span></p>
          <div className="mt-5">
            {agreed ? (
              <p className="text-sm text-success">✓ Terms of Service, Privacy Policy and Community Standards accepted.</p>
            ) : (
              <p className="text-sm text-muted">Our membership agreements are being finalized. You’ll be asked to accept them before your membership begins.</p>
            )}
          </div>
        </li>
        <li id="photograph" className="glass p-7 sm:p-9">
          <p className="flex items-baseline gap-3"><span className="display text-3xl text-gold">02</span><span className="text-lg font-semibold">Your current photograph</span></p>
          <div className="mt-5">
            {hasPhoto ? (
              <p className="text-sm text-success">✓ Thank you. Your photograph is current for the next 12 months. You can update it anytime in My Story.</p>
            ) : (
              <ActionForm action={setCurrentPhoto} className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
                <label className="text-sm">A recent photograph of you<input type="file" name="photo" required accept="image/jpeg,image/png,image/webp" className="mt-1 block w-full text-sm" /></label>
                <button className="btn btn-gold btn-sm">Add my photograph</button>
                <label className="flex items-start gap-2 text-xs text-muted sm:col-span-2"><input type="checkbox" name="confirm" required className="mt-0.5" /> This is a recent photograph of me, without filters or alterations to my appearance.</label>
                <p className="text-[0.7rem] text-faint sm:col-span-2">Members see a current photograph of each other. It is refreshed once a year, is separate from identity verification and costs nothing. Location and camera details are removed automatically.</p>
              </ActionForm>
            )}
          </div>
        </li>
        <li className={ready ? "" : "pointer-events-none opacity-50"} aria-disabled={!ready}>
          <p className="mb-6 flex items-baseline gap-3"><span className="display text-3xl text-gold">03</span><span className="text-lg font-semibold">{trialOpen ? "Review your membership and start your trial securely" : "Review your membership and pay securely"}</span></p>
          <MemberBilling catalogue={catalogue} initial={initial} paymentsOpen={launch.payments_live && ready} kind="checkout" eliteInvited={eliteInvited} trialAvailable={Boolean(trialOpen)} />
        </li>
      </ol>
    </>
  );
}
