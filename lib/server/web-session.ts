import "server-only";
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import Redis from "ioredis";
import { isPreviewRole, type PreviewRole } from "../preview";
import { PREVIEW_ACCOUNT, previewAccount, previewRead } from "./preview-data";

const previewConfigured = () => process.env.CARGOPILOT_PREVIEW_MODE === "1";
const cookieName = () => previewConfigured() ? "__Host-cargopilot-preview" : "__Host-cargopilot";
const previewAuthentication = new Set([
  "/api/auth/login", "/api/auth/logout", "/api/auth/refresh", "/api/auth/mfa/complete",
  "/api/auth/identity/info", "/api/auth/identity/options", "/api/auth/identity/verify",
  "/api/auth/identity/logout",
]);
const SESSION_SECONDS = 8 * 60 * 60;
const sessionPrefix = () => previewConfigured() ? "cargopilot:preview-session:" : "cargopilot:web-session:";
type Session = {
  previewRole?: PreviewRole;
  csrf: string;
  nonce: string;
  expiresAt: number;
  token?: string;
  refreshToken?: string;
  user?: Record<string, unknown>;
  context?: string;
  identity?: {token:string;context:string;stage:string;methods?:string[]};
  pendingMfa?:boolean;
  identityReceiptOnly?:boolean;
};
let redis: Redis | undefined;
function store() {
  if (!process.env.WEB_SESSION_REDIS_URL) throw Error("Web session storage is not configured");
  if (!redis) {
    redis = new Redis(process.env.WEB_SESSION_REDIS_URL, {
      maxRetriesPerRequest: 0, enableOfflineQueue: true, lazyConnect: false,
      connectTimeout: 1000, commandTimeout: 1000,
    });
    redis.on("error", () => {});
  }
  return redis;
}
export async function closeWebSessionStore() {
  redis?.disconnect();
  redis = undefined;
}
function configuration() {
  const origin = new URL(process.env.WEB_SESSION_ORIGIN || "");
  const backend = new URL(process.env.WEB_BACKEND_URL || "");
  if (origin.protocol !== "https:" && origin.hostname !== "localhost") throw Error("HTTPS web origin required");
  if (backend.protocol !== "https:" && !["127.0.0.1", "localhost"].includes(backend.hostname)) throw Error("Private backend transport required");
  const preview = previewConfigured();
  if (preview && (process.env.NODE_ENV !== "development" || origin.hostname !== "localhost"
    || !origin.port || backend.hostname !== "127.0.0.1" || !backend.port
    || backend.port === "4000" || new URL(process.env.WEB_SESSION_REDIS_URL || "").hostname !== "127.0.0.1"))
    throw Error("Preview requires a dedicated local development configuration");
  return { origin: origin.origin, backend: backend.origin, preview };
}
function secret() { return randomBytes(32).toString("base64url"); }
function equal(a: string, b: string) {
  const left = Buffer.from(a), right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
function cookie(request: Request) {
  const COOKIE = cookieName();
  const value = request.headers.get("cookie")?.split(";").map(part => part.trim()).find(part => part.startsWith(COOKIE + "="))?.slice(COOKIE.length + 1);
  return value && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null;
}
function cookieHeader(id: string, seconds: number) {
  return `${cookieName()}=${id}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${seconds}`;
}
function json(body: unknown, status = 200, cookieValue?: string) {
  const headers = new Headers({ "Content-Type": "application/json", "Cache-Control": "no-store" });
  if (cookieValue) headers.set("Set-Cookie", cookieValue);
  return new Response(JSON.stringify(body), { status, headers });
}
async function load(id: string): Promise<Session | null> {
  const raw = await store().get(sessionPrefix() + id);
  if (!raw) return null;
  const session = JSON.parse(raw) as Session;
  return session.expiresAt > Date.now() ? session : null;
}
async function save(id: string, session: Session) {
  const ttl = Math.ceil((session.expiresAt - Date.now()) / 1000);
  if (ttl <= 0) throw Error("Session expired");
  await store().set(sessionPrefix() + id, JSON.stringify(session), "EX", ttl);
}
function publicSession(session: Session) {
  const user = session.previewRole ? { ...session.user, previewRole: session.previewRole } : session.user;
  return { user, csrf: session.csrf, nonce: session.nonce, expiresAt: session.expiresAt,
    mfa:session.identity?{contract:'identity.v1',context:session.identity.context,stage:session.identityReceiptOnly?'revoked':session.identity.stage,methods:session.identity.methods??[],pendingLogin:!!session.pendingMfa}:undefined };
}
function identity(user: Record<string, unknown>) {
  const fields = ["id", "tenantId", "tenantMembershipId", "companyId", "companyMembershipId"];
  const normalized = { ...user, id: user.id ?? user.userId };
  if (user.id && user.userId && user.id !== user.userId) throw Error("Conflicting identity");
  if (fields.some(field => typeof normalized[field as keyof typeof normalized] !== "string") ||
      user.membershipId !== user.companyMembershipId) throw Error("Unbound identity");
  return { user: normalized, context: JSON.stringify(fields.map(field => normalized[field as keyof typeof normalized])) };
}
async function upstream(backend: string, path: string, body: unknown, signal?: AbortSignal, extraHeaders?: Record<string,string>) {
  return fetch(backend + path, {
    method: "POST", headers: { "Content-Type": "application/json", ...extraHeaders },
    body: JSON.stringify(body), cache: "no-store", signal: signal ?? AbortSignal.timeout(10000),
    redirect: "error",
  });
}
async function refresh(backend: string, session: Session) {
  const response = await upstream(backend, "/api/auth/refresh", { refreshToken: session.refreshToken });
  if (!response.ok) return false;
  const result = await response.json();
  const current = identity(result.user);
  if (session.previewRole && !previewAccount(current.user)) return false;
  if (current.context !== session.context || !result.token || !result.refreshToken) throw Error("Refresh identity changed");
  Object.assign(session, current, { token: result.token, refreshToken: result.refreshToken });
  return true;
}
async function locked<T>(id: string, work: () => Promise<T>) {
  const key = sessionPrefix() + "lock:" + id, owner = secret();
  const deadline = Date.now() + 10000;
  while (await store().set(key, owner, "PX", 30000, "NX") !== "OK") {
    if (Date.now() >= deadline) throw Error("Session busy");
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  let lost = false;
  const renewal = setInterval(() => {
    void store().eval("if redis.call('get',KEYS[1])==ARGV[1] then return redis.call('pexpire',KEYS[1],30000) else return 0 end", 1, key, owner)
      .then(result => { if (!result) lost = true; }).catch(() => { lost = true; });
  }, 5000);
  try {
    const result = await work();
    if (lost) throw Error("Session lock unavailable");
    return result;
  } finally {
    clearInterval(renewal);
    await store().eval("if redis.call('get',KEYS[1])==ARGV[1] then return redis.call('del',KEYS[1]) else return 0 end", 1, key, owner);
  }
}

/** All browser API traffic passes this boundary. Bearer credentials stay server-side. */
export async function handleWebRequest(request: Request, path: string) {
  try {
    const { origin, backend, preview } = configuration();
    const rawRoute = path.split("?")[0];
    const route = decodeURIComponent(rawRoute);
    if (!route.startsWith("/api/") || /[%\\]|\.\.|\/\//.test(route)) return json({ error: "Invalid path" }, 400);
    path = route + path.slice(rawRoute.length);
    const previewRoute = route === "/api/preview/role";
    if (!preview && (route.startsWith("/api/preview/") || request.headers.has("x-preview-nonce"))) return json({ error: "Not found" }, 404);
    const freshness = route.startsWith("/api/freshness/");
    if (freshness && process.env.WEB_FRESHNESS_PILOT !== "1") return json({ error: "Not found" }, 404);
    const write = !["GET", "HEAD"].includes(request.method);
    if ((request.headers.get("origin") && request.headers.get("origin") !== origin) ||
        request.headers.get("sec-fetch-site") === "cross-site" || (write && request.headers.get("origin") !== origin))
      return json({ error: "Origin rejected" }, 403);
    if (request.headers.has("authorization")) return json({ error: "Cookie session required" }, 400);
    let id = cookie(request);
    if (route === "/api/auth/session" && request.method === "GET" && (!id || !await load(id))) {
      // A stale request carrying the pre-login cookie must not overwrite the rotated preview cookie.
      if (preview && id) return json({ error: "Preview session expired" }, 401);
      id = secret();
      const session: Session = { csrf: secret(), nonce: secret(), expiresAt: Date.now() + SESSION_SECONDS * 1000 };
      await save(id, session);
      return json(publicSession(session), 200, cookieHeader(id, SESSION_SECONDS));
    }
    if (!id) return json({ error: "Session required" }, 401);
    const sessionId = id;
    return await locked(sessionId, async () => {
      const session = await load(sessionId);
      if (!session) return json({ error: "Session expired" }, 401, preview ? undefined : cookieHeader("", 0));
      if (write && !equal(request.headers.get("x-csrf-token") || "", session.csrf)) return json({ error: "CSRF rejected" }, 403);
      // A changed cookie in another tab cannot submit an old context's operation.
      if (route !== "/api/auth/session" && session.user && request.headers.get("x-session-context") !== session.context) return json({ error: "Session context changed" }, 409);
      if (route === "/api/auth/session") return json(publicSession(session));
      if (preview && session.user && (!session.previewRole || !previewAccount(session.user)))
        return json({ error: "Preview session required" }, 403);
      if (preview && !previewAuthentication.has(route)) {
        if (!session.previewRole || !session.token) return json({ error: "Sign in required" }, 401);
        if (request.headers.get("x-preview-nonce") !== session.nonce) return json({ error: "Preview changed" }, 409);
        if (previewRoute ? request.method !== "POST" : request.method !== "GET")
          return json({ error: "Preview is read-only" }, 403);

        // Authenticate against the existing API, without forwarding any business path.
        const check = () => fetch(backend + "/api/auth/me", {
          headers: { Authorization: "Bearer " + session.token }, redirect: "error", cache: "no-store",
          signal: AbortSignal.timeout(5000),
        });
        let admission = await check();
        if (admission.status === 401) {
          await admission.body?.cancel();
          if (!await refresh(backend, session)) {
            await store().del(sessionPrefix() + sessionId);
            return json({ error: "Session expired" }, 401, cookieHeader("", 0));
          }
          await save(sessionId, session);
          admission = await check();
        }
        if (!admission.ok) {
          await admission.body?.cancel();
          return json({ error: "Preview authorization unavailable" }, admission.status === 401 ? 401 : 403);
        }
        const current = identity((await admission.json()).user);
        if (current.context !== session.context || !previewAccount(current.user))
          return json({ error: "Preview authorization rejected" }, 403);
        if (previewRoute) {
          const body = await request.json();
          if (path !== route || !body || Object.keys(body).length !== 1 || !isPreviewRole(body.role))
            return json({ error: "Choose a preview role" }, 400);
          session.previewRole = body.role;
          session.nonce = secret();
          await save(sessionId, session);
          return json(publicSession(session));
        }
        const data = previewRead(session.previewRole, route, new URL(path, origin).searchParams);
        return data === undefined ? json({ error: "Preview resource unavailable" }, 404) : json(data);
      }
      if (preview && request.method !== "POST") return json({ error: "Method rejected" }, 405);
      const installBusiness=async(result:Record<string,unknown>,proof?:Session['identity'])=>{
        const current=identity(result.user as Record<string,unknown>);
        if (preview && !previewAccount(current.user)) {
          if (typeof result.refreshToken === "string")
            await upstream(backend, "/api/auth/logout", { refreshToken: result.refreshToken });
          return json({ error: "Preview account required" }, 403);
        }
        if(typeof result.token!=='string'||typeof result.refreshToken!=='string')throw Error('Invalid login');
        if(session.refreshToken&&session.refreshToken!==result.refreshToken){
          const id=randomUUID(),r=await upstream(backend,'/api/auth/logout',{refreshToken:session.refreshToken},undefined,
            {'X-CargoPilot-Logout-Contract':'logout.v1','X-CargoPilot-Correlation':id});
          if(!r.ok)throw Error('Previous session revocation unconfirmed');
          const receipt=await r.json();if(receipt.revocation?.confirmed!==true||receipt.revocation?.requestId!==id)throw Error('Previous session revocation unconfirmed');
        }
        const next:Session={...current,...(preview ? { previewRole: "planner" as const } : {}),token:result.token,refreshToken:result.refreshToken,identity:proof,
          csrf:secret(),nonce:secret(),expiresAt:Date.now()+SESSION_SECONDS*1000};
        const nextId=secret();await save(nextId,next);await store().del(sessionPrefix()+sessionId);
        return json(publicSession(next),200,cookieHeader(nextId,SESSION_SECONDS));
      };
      if (route === "/api/auth/login" && request.method === "POST") {
        if (session.user||session.identity&&!session.identityReceiptOnly) return json({ error: "Cancel or sign out before changing identity" }, 409);
        const credentials = await request.json();
        if (preview && (credentials?.email !== PREVIEW_ACCOUNT.email
          || (credentials.companyMembershipId && credentials.companyMembershipId !== PREVIEW_ACCOUNT.companyMembershipId)))
          return json({ error: "Preview account required" }, 403);
        const response = await upstream(backend, route, credentials);
        const result = await response.json();
        if (!response.ok) return json(result, response.status);
        if(result.code==='MFA_REQUIRED'&&result.continuation?.contract==='identity.v1'){
          const next:Session={identity:result.continuation,pendingMfa:true,csrf:secret(),nonce:secret(),expiresAt:Date.now()+300000};
          const nextId=secret();await save(nextId,next);await store().del(sessionPrefix()+sessionId);
          return json({...publicSession(next),code:'MFA_REQUIRED'},200,cookieHeader(nextId,300));
        }
        return installBusiness(result);
      }
      if(['/api/auth/password-recovery/request','/api/auth/password-recovery/reset'].includes(route)){
        // These existing proof-bound routes require no business login. Origin, cookie, CSRF
        // and any current business-context checks above still apply; no general public proxy.
        if(request.method!=='POST')return json({error:'Method rejected'},405);
        const response=await upstream(backend,route,await request.json());
        return json(await response.json(),response.status);
      }
      if(route.startsWith('/api/auth/identity/')||route==='/api/auth/mfa/totp'||route==='/api/auth/mfa/complete'){
        if(request.method!=='POST')return json({error:'Method rejected'},405);
        const opening=route==='/api/auth/identity/open';
        if(opening&&!session.user)return json({error:'Sign in required'},401);
        if(session.identityReceiptOnly&&!['/api/auth/identity/result','/api/auth/identity/logout'].includes(route))return json({error:'Security change completed. Sign in fresh.'},409);
        if(!opening&&(!session.identity||request.headers.get('x-identity-context')!==session.identity.context))return json({error:'Identity context changed'},409);
        const body=await request.json() as Record<string,unknown>;
        if (preview && ["/api/auth/identity/options", "/api/auth/identity/verify"].includes(route)
          && !["passkey.enroll.v1", "passkey.login.v1"].includes(String(body.purpose)))
          return json({ error: "Preview supports passkey sign-in only" }, 403);
        if('continuation' in body)return json({error:'Cookie identity proof required'},400);
        const payload=opening?body:{...body,continuation:session.identity!.token,
          ...(route==='/api/auth/mfa/totp'?{context:session.identity!.context}:{})};
        const response=await upstream(backend,route,payload,undefined,opening?{Authorization:'Bearer '+session.token}:undefined);
        const result=await response.json();if(!response.ok)return json(result,response.status);
        if(route==='/api/auth/mfa/totp'||route==='/api/auth/mfa/complete')return installBusiness(result);
        if(result.continuation){
          session.identity=result.continuation;
          if((session.pendingMfa||session.user)&&result.authenticated&&session.identity?.stage==='identity'){
            await save(sessionId,session); // Keep the rotated proof for cancellation if issuance/response is lost.
            const completed=await upstream(backend,'/api/auth/mfa/complete',{continuation:session.identity!.token});
            if(!completed.ok){await save(sessionId,session);return json({error:'MFA login not confirmed. Cancel and sign in again.'},409);}
            return installBusiness(await completed.json(),session.identity);
          }
        }
        if(route==='/api/auth/identity/logout'){
          if(session.refreshToken){const id=randomUUID(),r=await upstream(backend,'/api/auth/logout',{refreshToken:session.refreshToken},undefined,
            {'X-CargoPilot-Logout-Contract':'logout.v1','X-CargoPilot-Correlation':id});if(!r.ok)return json({error:'Logout not confirmed'},503);
            const receipt=await r.json();if(receipt.revocation?.contract!=='logout.v1'||receipt.revocation?.confirmed!==true||receipt.revocation?.requestId!==id)return json({error:'Logout not confirmed'},503);}
          await store().del(sessionPrefix()+sessionId);return json({revoked:true},200,cookieHeader('',0));
        }
        if(result.loginRequired){delete session.user;delete session.token;delete session.refreshToken;delete session.context;session.pendingMfa=false;session.identityReceiptOnly=true;}
        await save(sessionId,session);
        const {continuation:_privateProof,...visible}=result;void _privateProof;
        return json({...visible,mfa:publicSession(session).mfa,csrf:session.csrf});
      }
      if(route==='/api/auth/logout'&&session.identityReceiptOnly){await store().del(sessionPrefix()+sessionId);return json({ok:true,revocation:{confirmed:true,source:'committed-security-change'}},200,cookieHeader('',0));}
      if (!session.token || !session.refreshToken) return json({ error: "Sign in required" }, 401);
      if (route === "/api/auth/logout" && request.method === "POST") {
        const requestId = randomUUID();
        const response = await upstream(backend, route, { refreshToken: session.refreshToken }, undefined, {
          'X-CargoPilot-Logout-Contract': 'logout.v1', 'X-CargoPilot-Correlation': requestId,
        });
        if (!response.ok) return json({ error: "Server logout could not be confirmed. Retry logout." }, 503);
        const result = await response.json();
        if (result.revocation?.contract !== 'logout.v1' || result.revocation?.confirmed !== true || result.revocation?.requestId !== requestId)
          return json({ error: "Server logout could not be confirmed. Retry logout." }, 503);
        if(session.identity){
          const revoked=await upstream(backend,'/api/auth/identity/logout',{continuation:session.identity.token});
          // A factor change may already have revoked this restricted proof; the business receipt above remains authoritative.
          if(!revoked.ok&&revoked.status!==401)return json({error:'Identity logout could not be confirmed. Retry logout.'},503);
        }
        await store().del(sessionPrefix() + sessionId);
        return json({ ok: true }, 200, cookieHeader("", 0));
      }
      if (route === "/api/auth/refresh") {
        if (request.method !== "POST") return json({ error: "Method rejected" }, 405);
        if (!await refresh(backend, session)) {
          await store().del(sessionPrefix() + sessionId);
          return json({ error: "Session expired" }, 401, cookieHeader("", 0));
        }
        await save(sessionId, session);
        return json(publicSession(session));
      }
      const headers = new Headers({ Authorization: "Bearer " + session.token });
      for (const name of ["content-type", "last-event-id", "accept", "x-idempotency-key"]) {
        const value = request.headers.get(name);
        if (value) headers.set(name, value);
      }
      const body = write ? await request.arrayBuffer() : undefined;
      const send = () => fetch(backend + path, { method: request.method, headers, body, cache: "no-store", redirect: "error", signal: request.signal });
      let response = await send();
      // Retry only safe reads. State-changing intents retain their existing retry rules.
      if (response.status === 401 && !write) {
        await response.body?.cancel();
        if (await refresh(backend, session)) {
          await save(sessionId, session);
          headers.set("Authorization", "Bearer " + session.token);
          response = await send();
        } else {
          await store().del(sessionPrefix() + sessionId);
          return json({ error: "Session expired" }, 401, cookieHeader("", 0));
        }
      }
      const outgoing = new Headers({ "Cache-Control": "no-store" });
      for (const name of ["content-type", "content-disposition"]) {
        const value = response.headers.get(name);
        if (value) outgoing.set(name, value);
      }
      if (response.headers.get("content-type")?.includes("text/event-stream") && response.body) {
        outgoing.set("X-Accel-Buffering", "no");
        if (freshness) outgoing.set("Cache-Control", "no-store, no-transform");
        const streamToken = session.token;
        const stillCurrent = (value: Session | null) => !!value &&
          (!freshness || value.token === streamToken && value.context === session.context);
        const reader = response.body.getReader();
        let timer: ReturnType<typeof setInterval>;
        let stopped = false;
        const stop = () => { if (stopped) return; stopped = true; clearInterval(timer); void reader.cancel().catch(() => {}); };
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            timer = setInterval(() => {
              void load(sessionId).then(value => {
                if (!stillCurrent(value) && !stopped) { stop(); controller.close(); }
              }).catch(() => { if (!stopped) { stop(); controller.close(); } });
            }, 1000);
          },
          async pull(controller) {
            try {
              const result = await reader.read();
              if (stopped) return;
              if (result.done) { stop(); controller.close(); }
              else if (!freshness || stillCurrent(await load(sessionId))) {
                if (!stopped) controller.enqueue(result.value);
              } else if (!stopped) { stop(); controller.close(); }
            } catch { if (!stopped) { stop(); controller.error(Error("Stream unavailable")); } }
          },
          cancel: stop,
        });
        return new Response(stream, { status: response.status, headers: outgoing });
      }
      return new Response(response.body, { status: response.status, headers: outgoing });
    });
  } catch {
    return json({ error: "Web session unavailable" }, 503);
  }
}
