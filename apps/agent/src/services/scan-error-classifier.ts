import type { PurchaseScanItem } from './purchase-scan-session';

const TECHNICAL_ERROR_CODES = new Set([
    'PROVIDER_TIMEOUT',
    'PROVIDER_UNAVAILABLE',
    'PROVIDER_REQUEST_FAILED',
    'INVALID_TOOL_ARGUMENTS',
    'LLM_INVALID_RESPONSE',
    'LLM_REQUEST_FAILED',
    'LLM_READ_SELECTION_DENIED',
    'INVENTORY_LLM_UNAVAILABLE',
    'QUEUE_TIMEOUT',
    'RETRY_BUDGET_EXCEEDED',
    'TIMEOUT',
    'BACKEND_FAILURE',
    'INVENTORY_OBSERVATION_UNVERIFIED',
    'GRAPH_CHECKPOINT_INVALID',
    'GRAPH_ANALYSIS_INCOMPLETE',
    'INVALID_GRAPH_CHECKPOINT',
    'DRAFT_VERIFICATION_UNCONFIRMED',
    'SNAPSHOT_CHANGED',
    'STALE_CONTEXT',
    'SCAN_TIME_BUDGET',
]);

const BUSINESS_RESULT_CODES = new Set([
    'NO_SHORTAGE',
    'ACTIVE_REQUEST_EXISTS',
    'DRAFT_SUPPLIER_MISSING',
    'DRAFT_SUPPLIER_TERMS_INVALID',
    'DRAFT_DEMAND_HISTORY_UNVERIFIED',
    'DRAFT_SUPPLIER_CAPACITY',
    'DRAFT_SHELF_LIFE_RISK',
    'DRAFT_PRODUCT_INVALID',
    'AI_LN_DUPLICATE_VERIFIED_SHORTAGE',
    'AI_LN_SHORTAGE_SOURCE_REVIEW_REQUIRED',
    'PROCUREMENT_NO_ELIGIBLE_PLAN',
    'NO_ELIGIBLE_SUPPLY_FOR_REQUIRED_ITEM',
]);

export function classifyFailureCode(code?: string): 'TECHNICAL' | 'BUSINESS' {
    if (!code) return 'TECHNICAL';
    if (BUSINESS_RESULT_CODES.has(code)) return 'BUSINESS';
    if (TECHNICAL_ERROR_CODES.has(code)) return 'TECHNICAL';
    return 'TECHNICAL';
}

export function isTechnicalScanFailure(item: PurchaseScanItem): boolean {
    if (item.excluded) return false;
    if (!item.verified) return true;
    if (item.purchase?.state === 'UNCONFIRMED') return true;
    if (item.purchase?.state === 'BLOCKED') {
        // SCAN_INCOMPLETE marks a healthy verified item held back by another item's technical failure.
        if (item.purchase.reasonCode === 'SCAN_INCOMPLETE') return false;
        return classifyFailureCode(item.purchase.reasonCode) === 'TECHNICAL';
    }
    return false;
}
