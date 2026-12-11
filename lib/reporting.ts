import { api } from './api';
import { limited } from './reporting-request-limit';
import { authContext, authEpoch, getUser } from './auth';
export const COHORTS = ['awaiting_assignment','active_shipments','needs_attention','delivered_today'] as const;
export type Cohort = typeof COHORTS[number];
export type ReportBasis = { definitionVersion:string; unit:'orders'; exact:true; timezone:string; timezoneSource?:'company'|'explicit'; asOf:string; nextDayStart:string };
export type ReportSummary = ReportBasis & { counts:Record<Cohort,number>; completeness:{unverifiedLegacyDeliveredOrders:number;deliveryHistory:string} };
export type ReportList = ReportSummary & { cohort:Cohort; total:number; items:Array<{id:string;orderNumber:string;status:string;stages:string[];reasons:string[]}>; nextCursor:string|null };
export async function reportRead<T extends ReportBasis>(params:object, signal:AbortSignal):Promise<T> {
  const context=authContext(), epoch=authEpoch(),user=getUser();
  if(!context)throw new Error('Reporting login required');
  const response=await limited(signal, () => {
    if(context!==authContext()||epoch!==authEpoch())throw new Error('Reporting context changed');
    return api.get('/api/analytics/operations-v1',{params,signal});
  });
  if(context!==authContext()||epoch!==authEpoch())throw new Error('Reporting context changed; response discarded');
  const r=response.data;
  if(!user||r?.context?.tenantId!==user.tenantId||r?.context?.companyId!==user.companyId||r?.context?.membershipId!==user.companyMembershipId)throw new Error('Reporting response belongs to another workspace');
  if(!r||r.definitionVersion!=='reporting-foundation.v1'||r.unit!=='orders'||r.exact!==true||
    !Number.isFinite(Date.parse(r.asOf))||!Number.isFinite(Date.parse(r.nextDayStart))||typeof r.timezone!=='string')throw new Error('Reporting response unavailable');
  if(!r.counts||COHORTS.some(k=>!Number.isSafeInteger(r.counts[k])||r.counts[k]<0)||!r.completeness||!Number.isSafeInteger(r.completeness.unverifiedLegacyDeliveredOrders))throw new Error('Reporting totals unavailable');
  if('cohort' in params&&(r.cohort!==params.cohort||!Array.isArray(r.items)||r.items.length>100||!Number.isSafeInteger(r.total)||r.total<0||(r.nextCursor!==null&&typeof r.nextCursor!=='string')||r.items.some((v:Record<string,unknown>)=>typeof v.id!=='string'||!Array.isArray(v.reasons)||!Array.isArray(v.stages))))throw new Error('Reporting list unavailable');
  return r;
}
