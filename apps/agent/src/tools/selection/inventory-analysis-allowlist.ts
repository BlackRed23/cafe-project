import type { AnalysisPurpose, InventoryAnalysisPurpose } from '@cafe-project/types';

export const PACKAGED_ANALYSIS_ALLOWED_TOOLS = [
    'getProductInventoryEvidence',
    'getSalesHistory',
    'getProductDemandForecast'
] as const;

export const PREPARED_ANALYSIS_ALLOWED_TOOLS = [
    'getIngredientAvailability',
    'getIngredientBatches',
    'getSalesHistory',
    'getRecipeRequirements',
    'getPreparedProducibility',
    'getIngredientDemandForecast'
] as const;

/**
 * Tools strictly forbidden in both PACKAGED_INVENTORY_ANALYSIS and PREPARED_INVENTORY_ANALYSIS.
 * Blocked unconditionally at server registry & selection layers regardless of LLM or client input.
 */
export const FORBIDDEN_PURCHASE_TOOLS = new Set<string>([
    'getPurchaseDraftPlan',
    'findIngredientSuppliers',
    'calculateReorderQuantity',
    'estimatePurchaseCost',
    'getOpenPurchaseRequests',
    'reconcilePurchaseDemand',
    'createDraftPurchaseRequest',
    'getInboundPurchaseOrder',
    'runProcurementMilp',
    'commitProcurementBatch',
    'createPurchaseRequest',
    'createPurchaseOrder'
]);

const ALLOWLIST_BY_PURPOSE: Record<InventoryAnalysisPurpose, ReadonlySet<string>> = {
    PACKAGED_INVENTORY_ANALYSIS: new Set<string>(PACKAGED_ANALYSIS_ALLOWED_TOOLS),
    PREPARED_INVENTORY_ANALYSIS: new Set<string>(PREPARED_ANALYSIS_ALLOWED_TOOLS)
};

export function isInventoryAnalysisPurpose(value: unknown): value is InventoryAnalysisPurpose {
    return value === 'PACKAGED_INVENTORY_ANALYSIS' || value === 'PREPARED_INVENTORY_ANALYSIS';
}

export function getAllowedToolsForInventoryAnalysis(purpose: InventoryAnalysisPurpose): readonly string[] {
    return purpose === 'PACKAGED_INVENTORY_ANALYSIS'
        ? PACKAGED_ANALYSIS_ALLOWED_TOOLS
        : PREPARED_ANALYSIS_ALLOWED_TOOLS;
}

export function isToolAllowedForPurpose(purpose: AnalysisPurpose | undefined, toolName: string): boolean {
    if (!isInventoryAnalysisPurpose(purpose)) return true;
    if (FORBIDDEN_PURCHASE_TOOLS.has(toolName)) return false;
    return ALLOWLIST_BY_PURPOSE[purpose].has(toolName);
}

export function assertToolAllowedForInventoryAnalysis(purpose: InventoryAnalysisPurpose, toolName: string): void {
    if (!isToolAllowedForPurpose(purpose, toolName)) {
        throw Object.assign(
            new Error(`TOOL_DENIED_BY_PURPOSE:${purpose}:${toolName}`),
            { statusCode: 403, code: 'TOOL_NOT_ALLOWED' }
        );
    }
}
