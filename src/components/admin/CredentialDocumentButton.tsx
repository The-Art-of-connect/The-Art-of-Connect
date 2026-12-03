"use client";
import { useActionState } from "react";
import { openCredentialDocument } from "@/app/actions/compliance";

/** Opens one stored credential document through a 60-second signed link. The request is audited on the server. */
export function CredentialDocumentButton({ path, label }: { path: string; label: string }) {
  const [state, action, pending] = useActionState<{ ok: boolean; message: string; url?: string } | null, FormData>(openCredentialDocument, null);
  return (
    <form action={action} className="inline">
      <input type="hidden" name="path" value={path} />
      {state?.url ? (
        <a href={state.url} target="_blank" rel="noreferrer noopener" className="text-gold underline">Open {label} (60 seconds)</a>
      ) : (
        <button className="text-gold underline" disabled={pending}>{pending ? "Preparing…" : `View ${label}`}</button>
      )}
      {state && !state.ok && <span className="ml-2 text-danger">{state.message}</span>}
    </form>
  );
}
