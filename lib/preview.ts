export const PREVIEW_ROLES = ["planner", "warehouse", "finance"] as const;
export type PreviewRole = (typeof PREVIEW_ROLES)[number];
export const PREVIEW_PATH = "/dashboard/preview";
export const PREVIEW_COMPANY = "CargoPilot Preview Logistics";

export function isPreviewRole(value: unknown): value is PreviewRole {
  return PREVIEW_ROLES.some(role => role === value);
}
