import type { SocialInsuranceProfile } from "./generated/types/socialInsuranceProfile";

export const emptyEmployeeIdentityProfile: SocialInsuranceProfile = {
  givenName: "", clanName: "", parentName: "", registrationNumber: "",
  insuranceTypeCode: "", occupationCode: "", citizenship: "", email: "",
};
export const normalizeEmployeeRegistration = (value: string) => value.replace(/\s/g, "").toUpperCase();
export const normalizeEmployeePhone = (value: string) => value.replace(/\s/g, "");
const compareName = (value: string) => value.normalize("NFKC").toLocaleLowerCase().replace(/[\s.\-_'’]/g, "");

/** Never split a legacy display label to guess a person's official given name. */
export function employeeIdentityDefaults(employee?: { name: string; socialInsuranceProfile?: SocialInsuranceProfile | null }) {
  const profile = { ...emptyEmployeeIdentityProfile, ...employee?.socialInsuranceProfile };
  if (!profile.givenName?.trim() && employee && /^\p{L}{2,100}$/u.test(employee.name.trim())) {
    profile.givenName = employee.name.trim();
  }
  return profile;
}

export function employeeIdentityNeedsReview(displayName: string, profile: SocialInsuranceProfile) {
  const given = profile.givenName?.trim();
  if (!given) return false;
  if (compareName(displayName) === compareName(given)) return false;
  const parts = displayName.trim().split(/[.\s]+/).filter(Boolean);
  if (parts.length < 2 || compareName(parts.slice(1).join(" ")) !== compareName(given)) return true;
  const parent = compareName(profile.parentName);
  return !parent || !(compareName(parts[0]) === parent ||
    (compareName(parts[0]).length === 1 && parent.startsWith(compareName(parts[0]))));
}

export function normalizeEmployeeIdentityProfile(profile: SocialInsuranceProfile): SocialInsuranceProfile {
  const result = { ...emptyEmployeeIdentityProfile };
  // Read only the public fields; a data migration may carry private rollback metadata.
  for (const key of Object.keys(result) as Array<keyof SocialInsuranceProfile>) result[key] = (profile[key] ?? "").trim();
  result.registrationNumber = normalizeEmployeeRegistration(result.registrationNumber);
  return result;
}

export function employeeIdentityErrors(profile: SocialInsuranceProfile | null | undefined, phone: string) {
  const errors: Record<string, string> = {};
  if (!profile?.clanName?.trim()) errors["socialInsuranceProfile.clanName"] = "Ургийн овог оруулна уу.";
  if (!profile?.givenName?.trim()) errors["socialInsuranceProfile.givenName"] = "Нэр оруулна уу.";
  if (!/^[А-ЯӨҮЁ]{2}[0-9]{8}$/u.test(profile?.registrationNumber ?? "")) {
    errors["socialInsuranceProfile.registrationNumber"] = "Регистр 2 кирилл үсэг, 8 цифр байх ёстой.";
  }
  if (!/^[0-9]{8}$/.test(phone)) errors.phone = "Утасны дугаар 8 цифр байх ёстой.";
  return errors;
}
