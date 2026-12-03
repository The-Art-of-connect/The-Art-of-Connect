import { brandName } from "@/lib/brand";

/**
 * Provider marks (directive 53 §5). Each says exactly what our team verified and nothing more. They are separate from
 * the orange Identity Verified checkmark (identity only) and from membership marks. The database decides them
 * (public.provider_marks) from verified, unexpired records; an expired license loses its mark automatically.
 * Names are proposed and pending founder approval (see src/lib/brand.ts).
 */
export type ProviderMarks = { user_id: string; license_verified: boolean; credential_verified: boolean; experience_reviewed: boolean };

export const PROVIDER_MARKS = [
  { field: "license_verified", label: brandName("license-verified"),
    meaning: "A current license confirmed by our team with the issuing authority. It is not an endorsement or a promise of results." },
  { field: "credential_verified", label: brandName("credential-verified"),
    meaning: "A current certification, registration or degree confirmed by our team. It is not a license to practice." },
  { field: "experience_reviewed", label: brandName("experience-reviewed"),
    meaning: "Training and experience reviewed by our team for services that need no occupational license. No license was checked." },
] as const satisfies readonly { field: keyof Omit<ProviderMarks, "user_id">; label: string; meaning: string }[];
