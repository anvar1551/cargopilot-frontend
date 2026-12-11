import { cashContext } from "./cash-intent";
import axios from "axios";
import {
  clearAuth,
  getUser,
  getCsrfToken,
  getPreviewNonce,
  saveAuth,
  authEpoch,
  authContext,
  type AuthUser,
} from "./auth";

const normalizedBaseUrl = typeof window === "undefined" ? "" : window.location.origin;
export const api = axios.create({ baseURL: normalizedBaseUrl || undefined });
const refreshApi = axios.create({ baseURL: normalizedBaseUrl || undefined });
let bootstrap: Promise<string> | null = null;
async function csrfToken(): Promise<string> {
  const existing = getCsrfToken();
  if (existing) return existing;
  if (!bootstrap) bootstrap = refreshApi.get("/api/auth/session").then(response => {
    if (response.data.user) saveAuth(response.data);
    return String(response.data.csrf);
  }).finally(() => { bootstrap = null; });
  return bootstrap;
}
let refreshInFlight: Promise<boolean> | null = null;
let refreshEpoch: string | null = null;

function isAuthRoute(url: string) {
  return (
    url.includes("/api/auth/login") ||
    url.includes("/api/auth/refresh") ||
    url.includes("/api/auth/register")
  );
}

function redirectToLogin() {
  if (typeof window === "undefined") return;
  if (window.location.pathname === "/login") return;
  const next = encodeURIComponent(window.location.pathname + window.location.search);
  window.location.replace(`/login?next=${next}`);
}

async function performRefresh(): Promise<boolean> {
  const epoch = authEpoch(), context = authContext();
  if (!context) return false;
  try {
    const response = await refreshApi.post("/api/auth/refresh", {}, { headers: {
      "X-CSRF-Token": await csrfToken(), "X-Session-Context": context,
    } });
    if (epoch !== authEpoch()) return false;
    saveAuth(response.data, { expectedEpoch: epoch, refreshContext: context });
    return true;
  } catch { if (epoch === authEpoch()) clearAuth(); return false; }
}

export async function logoutSession() {
  const epoch = authEpoch(), context = authContext();
  if (!context) { clearAuth(); return; }
  try {
    await refreshApi.post("/api/auth/logout", {}, { headers: {
      "X-CSRF-Token": await csrfToken(), "X-Session-Context": context,
    } });
  } catch { throw new Error("Server logout could not be confirmed. Retry logout."); }
  if (epoch === authEpoch()) clearAuth();
}

export async function tryRefreshSession(): Promise<boolean> {
  if (!refreshInFlight || refreshEpoch !== authEpoch()) {
    const started = authEpoch();
    refreshEpoch = started;
    refreshInFlight = performRefresh().finally(() => {
      if (refreshEpoch === started) refreshInFlight = null;
    });
  }
  const token = await refreshInFlight;
  return Boolean(token);
}

api.interceptors.request.use(async (config) => {
  const requestUrl = String(config.url ?? "");
  if ((config as any).cashContext && cashContext(getUser()) !== (config as any).cashContext) throw new Error("Cash context changed; request denied.");

  // Avoid `/api/api/...` when the base URL is already `/api` and callers use `/api/...`.
  if (normalizedBaseUrl.endsWith("/api") && requestUrl.startsWith("/api/")) {
    config.url = requestUrl.slice(4);
  }

  if (!isAuthRoute(requestUrl)) {
    const epoch = authEpoch();
    if ((config as any)._sessionEpoch != null && (config as any)._sessionEpoch !== epoch) throw new Error("Session changed; request denied");
    (config as any)._sessionEpoch = epoch;
    const context = authContext();
    if (!context) throw new Error("Bound login required");
    config.headers["X-Session-Context"] = context;
    const previewNonce = getPreviewNonce();
    if (previewNonce) config.headers["X-Preview-Nonce"] = previewNonce;
  }
  delete config.headers.Authorization;
  if (!["get", "head", "options"].includes(String(config.method ?? "get").toLowerCase()))
    config.headers["X-CSRF-Token"] = await csrfToken();
  return config;
});

api.interceptors.response.use(
  (response) => {
    const epoch = (response.config as any)?._sessionEpoch;
    if (epoch != null && epoch !== authEpoch()) throw new Error("Session changed; late response discarded");
    return response;
  },
  async (error) => {
    const status = error?.response?.status;
    const reqUrl = String(error?.config?.url ?? "");
    const originalRequest = error?.config ?? {};
    const alreadyRetried = Boolean(originalRequest?._retry);

    if (originalRequest._sessionEpoch != null && originalRequest._sessionEpoch !== authEpoch()) return Promise.reject(new Error("Session changed; late response discarded"));

    if (originalRequest.cashContext) return Promise.reject(error);
    if (originalRequest.noReplay) return Promise.reject(error);

    if (typeof window !== "undefined" && status === 401 && !isAuthRoute(reqUrl)) {
      if (!alreadyRetried) {
        originalRequest._retry = true;
        const refreshed = await tryRefreshSession();
        if (originalRequest._sessionEpoch !== authEpoch()) return Promise.reject(new Error("Session changed; retry denied"));
        if (refreshed) {
          return api.request(originalRequest);
        }
      }
      clearAuth();
      redirectToLogin();
    }

    return Promise.reject(error);
  },
);

/** Restore only public session metadata after browser storage was cleared. */
export async function restoreSession(): Promise<boolean> {
  const epoch = authEpoch();
  try {
    const response = await refreshApi.get("/api/auth/session");
    if (!response.data.user || epoch !== authEpoch()) return false;
    saveAuth(response.data, { expectedEpoch: epoch });
    return true;
  } catch { return false; }
}