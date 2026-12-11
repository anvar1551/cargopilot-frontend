import { cashContext } from "./cash-intent";

export type MembershipChoice = { companyMembershipId: string; companyName: string; tenantName: string };
export type SessionResponse = { csrf: string; nonce: string; expiresAt: number; user: any };
export const identityKey = cashContext;

// Local consistency only; the backend verifies signatures and eligibility.
export function validateSession(value: any, expectedContext?: string): SessionResponse {
  if (!value || typeof value.csrf !== "string" || !value.csrf || typeof value.nonce !== "string" ||
      !Number.isFinite(value.expiresAt) || value.expiresAt <= Date.now() || value.token || value.refreshToken)
    throw new Error("Invalid web session response");
  // Current backend AccessSnapshot calls the identity userId; JWTs and local
  // bound sessions use id. Normalize the explicit alias before verification.
  const rawUser = value.user;
  if (!rawUser || typeof rawUser !== "object" ||
      (rawUser.id != null && rawUser.userId != null && rawUser.id !== rawUser.userId))
    throw new Error("Conflicting session identity");
  const user = { ...rawUser, id: rawUser.id ?? rawUser.userId };
  const context = identityKey(user);
  if (!context) throw new Error("Unbound identity");
  if (expectedContext && context !== expectedContext) throw new Error("Session context changed; fresh login required");
  return { csrf: value.csrf, nonce: value.nonce, expiresAt: value.expiresAt, user };
}

export function membershipChoices(error: any): MembershipChoice[] | null {
  const data = error?.response?.data;
  if (error?.response?.status !== 409 || data?.code !== "MEMBERSHIP_SELECTION_REQUIRED") return null;
  if (!Array.isArray(data.memberships) || !data.memberships.length || data.memberships.length > 1000) throw new Error("Invalid membership choices");
  const seen = new Set<string>();
  return data.memberships.map((value: any) => {
    if (!value || typeof value.companyMembershipId !== "string" || !value.companyMembershipId ||
        typeof value.companyName !== "string" || typeof value.tenantName !== "string" || seen.has(value.companyMembershipId)) {
      throw new Error("Invalid membership choices");
    }
    seen.add(value.companyMembershipId);
    return { companyMembershipId: value.companyMembershipId, companyName: value.companyName, tenantName: value.tenantName };
  });
}

export async function requestLogin(post: (path: string, body: any) => Promise<any>,
  credentials: { email: string; password: string }, choices: MembershipChoice[], selector?: string) {
  if (selector && !choices.some(choice => choice.companyMembershipId === selector)) throw new Error("Choose an eligible membership");
  try {
    const result = await post("/api/auth/login", { email: credentials.email.trim(), password: credentials.password,
      ...(selector ? { companyMembershipId: selector } : {}) });
    if(result.data.code==='MFA_REQUIRED'&&result.data.mfa?.contract==='identity.v1'&&!result.data.token&&!result.data.refreshToken&&!result.data.user)
      return {session:null,choices:null,mfa:result.data.mfa};
    const session = validateSession(result.data);
    if (selector && session.user.companyMembershipId !== selector) throw new Error("Login selection mismatch");
    return { session, choices: null };
  } catch (error) {
    const eligible = membershipChoices(error);
    if (eligible) return { session: null, choices: eligible };
    // Never propagate an Axios config containing the transient password to UI/logs.
    throw new Error("Sign-in failed. Verify credentials and selected membership.");
  }
}
