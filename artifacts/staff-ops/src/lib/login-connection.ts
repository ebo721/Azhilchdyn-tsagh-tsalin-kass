import { getGetConnectionProofUrl } from '@workspace/api-client-react';

/** No credentials cross origins: only a one-minute, server-signed metadata proof.
 * Never query IP geolocation services or trust the frontend rewrite's proxy IP. */
export async function getLoginConnectionProof(): Promise<string | undefined> {
  const configured = import.meta.env.VITE_OFFICE_ATTENDANCE_API_ORIGIN as string | undefined;
  if (!import.meta.env.PROD || !configured) return undefined;
  try {
    const origin = new URL(configured);
    if (origin.protocol !== 'https:') return undefined;
    const response = await fetch(`${origin.origin}${getGetConnectionProofUrl()}`, {
      credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) return undefined;
    const data = await response.json() as { proof?: unknown };
    return typeof data.proof === 'string' ? data.proof : undefined;
  } catch {
    // A metadata failure must not lock staff out. The history explicitly shows
    // unavailable IP/location rather than substituting the proxy's identity.
    return undefined;
  }
}
