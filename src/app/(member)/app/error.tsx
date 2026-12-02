"use client";
import Link from "next/link";
import { useEffect } from "react";

/**
 * Audit 3: a graceful recovery instead of a raw client-side exception. The most common cause is a tab left open across a
 * new release, whose form then calls an action that no longer exists; refreshing loads the current version. Saved work is
 * never lost: nothing is saved until the server confirms it.
 */
export default function MemberError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const stale = /server action|failed to find|loading chunk|chunkloaderror|dynamically imported module/i.test(`${error?.name ?? ""} ${error?.message ?? ""}`);
  useEffect(() => { console.error(error); }, [error]);
  return (
    <div className="mx-auto max-w-xl py-16 text-center">
      <p className="eyebrow">{stale ? "The Art of Connect was just updated" : "Something didn't load"}</p>
      <h1 className="display mt-3 text-4xl">{stale ? "Please refresh to continue" : "Let's try that again"}</h1>
      <p className="mt-3 text-muted">
        {stale
          ? "This page was open while we released an improvement. Refresh to load the latest version. Anything you had already saved is safe; if you were typing, copy it before refreshing."
          : "We couldn't finish that just now. Your saved work is safe. Please try again, or return Home."}
      </p>
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        <button type="button" className="btn btn-gold" onClick={() => (stale ? window.location.reload() : reset())}>{stale ? "Refresh" : "Try again"}</button>
        <Link href="/app" className="btn btn-ghost">Home</Link>
      </div>
      {error?.digest && <p className="mt-6 text-xs text-faint">Reference: {error.digest}</p>}
    </div>
  );
}
