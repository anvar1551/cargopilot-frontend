import "server-only";
import { PREVIEW_COMPANY, type PreviewRole } from "../preview";
import type { ReportList } from "../reporting";
import type { CustodyPreflight, CustodyWork } from "../custody-workspace";

export const PREVIEW_ACCOUNT = {
  id: "c04d0000-0000-4000-8000-000000000001",
  email: "cargopilot-preview@example.invalid",
  tenantId: "c04d0000-0000-4000-8000-000000000002",
  tenantMembershipId: "c04d0000-0000-4000-8000-000000000003",
  companyId: "c04d0000-0000-4000-8000-000000000004",
  companyMembershipId: "c04d0000-0000-4000-8000-000000000005",
};

export function previewAccount(user: Record<string, unknown> | undefined) {
  return !!user && Object.entries(PREVIEW_ACCOUNT).every(([key, value]) => user[key] === value)
    && Array.isArray(user.roleCodes) && user.roleCodes.length === 0
    && Array.isArray(user.permissionCodes) && user.permissionCodes.length === 0;
}

const cohortsAvailable = ["awaiting_assignment", "active_shipments", "needs_attention", "delivered_today"] as const;
const warehouse = { id: "c04d0000-0000-4000-8000-000000000010", name: "Preview North Warehouse" };
const rows = [
  { id: "c04d0000-0000-4000-8000-000000000101", number: "DEMO-1041", status: "pending", phase: "pickup-offered", pieces: 2 },
  { id: "c04d0000-0000-4000-8000-000000000102", number: "DEMO-1042", status: "at_warehouse", phase: "warehouse", pieces: 3 },
  { id: "c04d0000-0000-4000-8000-000000000103", number: "DEMO-1043", status: "in_transit", phase: "transport", pieces: 1 },
  { id: "c04d0000-0000-4000-8000-000000000104", number: "DEMO-1044", status: "delivered", phase: null, pieces: 2 },
] as const;

const work = rows.flatMap<CustodyWork>(row => row.phase ? [{
  orderId: row.id, orderNumber: row.number, status: row.status, phase: row.phase,
  expectedUpdatedAt: "2026-12-01T10:00:00Z", expectedEventId: null,
  currentWarehouseId: row.phase === "warehouse" ? warehouse.id : null,
  destinationWarehouseId: warehouse.id, legId: null,
}] : []);
const page = (items: unknown[]) => ({ items, pageInfo: { hasMore: false, nextCursor: null } });
const accountingId = "c04d0000-0000-4000-8000-000000000020";
const aging = (total: string, current: string, days1To30: string) => ({
  asOf: new Date().toISOString().slice(0, 10),
  summary: [{ currency: "USD", total, current, days1To30, days31To60: "0", days61To90: "0", daysOver90: "0" }],
  items: [], nextCursor: null,
});

// A role and exact fixture identifiers determine every result. This layer has no upstream client.
export function previewRead(role: PreviewRole, route: string, params: URLSearchParams): unknown {
  if (route === "/api/auth/me" && !params.size) return { workspace: { companyName: PREVIEW_COMPANY } };
  if (role === "planner" && route === "/api/analytics/operations-v1") {
    if (!allowedParams(params, ["cohort", "search", "limit", "timezone"])) return;
    const cohort = cohortsAvailable.find(key => key === params.get("cohort")) ?? "awaiting_assignment";
    const cohorts = {
      awaiting_assignment: [rows[0]], active_shipments: [rows[1], rows[2]],
      needs_attention: [rows[0]], delivered_today: [rows[3]],
    };
    const timezone = params.get("timezone") || "UTC";
    try { new Intl.DateTimeFormat("en", { timeZone: timezone }); } catch { return; }
    const now = new Date();
    const tomorrow = new Date(now);
    tomorrow.setUTCHours(24, 0, 0, 0);
    return {
      context: { tenantId: PREVIEW_ACCOUNT.tenantId, companyId: PREVIEW_ACCOUNT.companyId, membershipId: PREVIEW_ACCOUNT.companyMembershipId },
      definitionVersion: "reporting-foundation.v1", unit: "orders", exact: true, timezone,
      asOf: now.toISOString(), nextDayStart: tomorrow.toISOString(),
      completeness: { unverifiedLegacyDeliveredOrders: 0, deliveryHistory: "synthetic" },
      counts: { awaiting_assignment: 1, active_shipments: 2, needs_attention: 1, delivered_today: 1 },
      cohort, total: cohorts[cohort].filter(row => matches(row.number, params)).length,
      items: cohorts[cohort].filter(row => matches(row.number, params)).map(row => ({
        id: row.id, orderNumber: row.number, status: row.status,
        stages: [row.phase ?? "delivered"], reasons: cohort === "needs_attention" ? ["awaiting_assignment"] : [],
      })), nextCursor: null,
    } satisfies ReportList & { context: { tenantId: string; companyId: string; membershipId: string } };
  }
  if (role === "warehouse") {
    if (route === "/api/orders/receiving-warehouses" && !params.size) return [warehouse];
    if (route === "/api/orders/custody-work" && allowedParams(params, ["kind", "limit", "warehouseId", "search"])
      && params.get("kind") === "warehouse" && (!params.has("warehouseId") || params.get("warehouseId") === warehouse.id)) {
      return { items: work.filter(row => matches(row.orderNumber, params)), nextCursor: null };
    }
    const selected = rows.find(row => row.phase && route === "/api/orders/" + row.id + "/custody");
    if (selected && !params.size) {
      const row = work.find(item => item.orderId === selected.id)!;
      const parcels = Array.from({ length: selected.pieces }, (_, i) => ({
        id: selected.id + "-parcel-" + (i + 1), parcelCode: selected.number + "-" + (i + 1),
        pieceNo: i + 1, pieceTotal: selected.pieces,
      }));
      return {
        orderId: row.orderId, orderNumber: row.orderNumber, status: row.status, updatedAt: row.expectedUpdatedAt,
        actions: [], warehouses: [warehouse], parcelIds: parcels.map(parcel => parcel.id), parcels,
        custody: { id: row.orderId + "-custody", phase: row.phase, warehouseId: row.currentWarehouseId, destinationWarehouseId: warehouse.id },
      } satisfies CustodyPreflight;
    }
  }
  if (role === "finance" && allowedParams(params, ["asOf", "limit"])) {
    switch (route) {
      case "/api/finance/legal-entity":
        return { id: accountingId, companyId: PREVIEW_ACCOUNT.companyId, baseCurrency: "USD", reportingCurrency: "USD", isActive: true, fiscalYearStartMonth: 1, timezone: "UTC" };
      case "/api/finance/accounts":
        return page(["Cash", "Receivables", "Payables", "Freight revenue"].map((name, i) => ({ id: "preview-account-" + i, name, status: "active" })));
      case "/api/finance/periods": return page([{ id: "preview-period", name: "December", status: "open" }]);
      case "/api/finance/exceptions": return page([{ id: "preview-exception", status: "failed" }]);
      case "/api/finance/receivables/aging": return aging("4800.00", "3500.00", "1300.00");
      case "/api/finance/payables/aging": return aging("1260.00", "1060.00", "200.00");
    }
  }
}

function allowedParams(params: URLSearchParams, allowed: string[]) {
  return [...params].every(([key, value]) => allowed.includes(key) && value.length <= 100 && params.getAll(key).length === 1);
}
function matches(number: string, params: URLSearchParams) {
  return number.toLowerCase().includes((params.get("search") ?? "").trim().toLowerCase());
}
