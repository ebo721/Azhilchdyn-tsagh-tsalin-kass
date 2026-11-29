import {
  employeeIdentityErrors, employeeIdentityNeedsReview,
  normalizeEmployeeIdentityProfile, normalizeEmployeePhone,
  type SocialInsuranceProfile,
} from "@workspace/api-zod";

type IdentityProfileInput = Omit<SocialInsuranceProfile, "clanName"> & { clanName?: string };
type IdentityInput = { name?: string; phone?: string; socialInsuranceProfile?: IdentityProfileInput; identityReviewed?: boolean };
type ExistingIdentity = { name: string; phone: string; socialInsuranceProfile: SocialInsuranceProfile | null };

export class EmployeeIdentityError extends Error {
  constructor(public fields: Record<string, string>) {
    super(Object.values(fields)[0]);
  }
}

/** The existing name is a compatibility display label, never a second editable official name. */
export function employeeIdentityWrite(input: IdentityInput, current?: ExistingIdentity) {
  const profile = input.socialInsuranceProfile
    ? normalizeEmployeeIdentityProfile({ ...input.socialInsuranceProfile, clanName: input.socialInsuranceProfile.clanName ?? "" })
    : current?.socialInsuranceProfile;
  const phone = normalizeEmployeePhone(input.phone ?? current?.phone ?? "");
  const fields = employeeIdentityErrors(profile, phone);
  if (current && input.name !== undefined && input.name !== current.name) {
    fields.name = "Нэрийг үндсэн мэдээллийн «Нэр» талбараар засна уу. Хуучин харагдах нэрийг өөрчлөхгүй.";
  }
  if (current && input.socialInsuranceProfile && profile &&
    employeeIdentityNeedsReview(current.name, profile) && !input.identityReviewed) {
    fields.identityReviewed = "Хуучин харагдах нэр болон үндсэн нэрийн зөрүүг нягталж баталгаажуулна уу.";
  }
  if (Object.keys(fields).length) throw new EmployeeIdentityError(fields);
  return { name: current?.name ?? profile!.givenName!, phone, socialInsuranceProfile: profile! };
}
