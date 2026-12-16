import { z } from 'zod';
import {
    stocktakeReadInputSchema, inboundReadInputSchema,
    stocktakeToolReadOutputSchema, inboundToolReadOutputSchema
} from '../selection/tool-business-read';

const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9:_-]{0,119}$/);
const qty = z.number().finite().nonnegative().max(1e12);
const unit = z.enum(['g', 'ml', 'piece']);
const object = z.strictObject;
const ingredient = object({
    ingredientId: id.describe('Verified ingredient ID from the current inventory scope')
});
const product = object({
    productId: id.describe('Verified product ID from the current inventory scope')
});
export const demandForecastSchema = object({
    version: z.literal('BUSINESS_DAY_SMA_V1'), basis: z.literal('VERIFIED_PHYSICAL_ORDER_CONSUMPTION'),
    timezone: z.literal('Asia/Ho_Chi_Minh'), cutoffAt: z.iso.datetime(),
    historyDays: z.number().int().min(30).max(365), horizonDays: z.literal(1),
    validationStatus: z.enum(['VALIDATED_ON_OBSERVED_USAGE', 'INSUFFICIENT_DATA', 'ANOMALY_REVIEW_REQUIRED',
        'HISTORY_UNVERIFIED', 'HISTORY_TRUNCATED']),
    selectedWindowDays: z.union([z.literal(7), z.literal(14), z.literal(30)]).nullable(),
    dailyRate: qty.nullable(), referenceDailyRate: qty.nullable(), referenceWindowDays: z.literal(30),
    confidence: z.enum(['LOW', 'MEDIUM']), observedMovements30d: qty.int(),
    observedDays30d: z.number().int().min(0).max(30), unknownDays30d: z.number().int().min(0).max(30),
    anomalousDays: z.number().int().min(0).max(30), commonOrigins: z.number().int().min(0).max(365),
    candidates: z.array(object({
        windowDays: z.union([z.literal(7), z.literal(14), z.literal(30)]),
        observedDays: z.number().int().min(0).max(30), unknownDays: z.number().int().min(0).max(30),
        observedQuantity: qty, dailyRate: qty.nullable(), referenceDailyRate: qty.nullable(),
        metrics: object({ sampleCount: z.number().int().min(0).max(365), mae: qty.nullable(),
            wape: z.number().finite().nonnegative().nullable(), bias: z.number().finite().nullable() })
    })).length(3),
    evaluationBasis: z.literal('ROLLING_ONE_DAY_OBSERVED_USAGE')
}).superRefine((value, ctx) => {
    const valid = value.validationStatus === 'VALIDATED_ON_OBSERVED_USAGE';
    const chosen = value.candidates.find(c => c.windowDays === value.selectedWindowDays);
    if (new Set(value.candidates.map(c => c.windowDays)).size !== 3 ||
        value.observedDays30d + value.unknownDays30d !== 30 ||
        value.candidates.some(c => c.observedDays + c.unknownDays !== c.windowDays ||
            c.metrics.sampleCount !== value.commonOrigins) ||
        (valid ? !chosen || chosen.dailyRate === null || value.dailyRate !== chosen.dailyRate ||
            value.confidence !== 'MEDIUM' || value.commonOrigins < 7 || value.anomalousDays !== 0 :
            value.dailyRate !== null || value.selectedWindowDays !== null || value.confidence !== 'LOW'))
        ctx.addIssue({ code: 'custom', message: 'INCONSISTENT_DEMAND_FORECAST' });
});
export const productInventoryEvidenceSchema = object({
    productId: id, inventoryId: id, sku: z.string().min(1), unit: z.string().min(1),
    physical: qty.int(), reserved: qty.int(), available: qty.int(), minThreshold: qty.int(),
    batches: z.array(object({ id, quantity: qty.int(), expirationDate: z.iso.datetime() })).max(1000),
    suppliers: z.array(object({ supplierId: id, leadTimeDays: qty.int(),
        minOrderQuantity: qty.int().positive(), purchaseUnit: z.string().nullable(),
        conversionQuantity: z.number().finite().positive().nullable(),
        conversionTargetUnit: z.string().nullable(), price: qty })).max(100),
    openPurchaseRequests: z.array(object({ requestItemId: id, requestId: id,
        status: z.enum(['PENDING', 'APPROVED', 'SENT']), outstanding: qty.int() })).max(100),
    outstandingPurchaseOrders: z.array(object({ purchaseOrderItemId: id, purchaseOrderId: id,
        outstandingBase: qty })).max(100),
    consumed30d: qty, consumptionMovements30d: qty.int(), forecast: demandForecastSchema.optional(),
    sourceVersion: z.string().regex(/^[a-f0-9]{64}$/), capturedAt: z.iso.datetime()
});
const decimal = z.string().regex(/^(0|[1-9]\d*)(\.\d{1,3})?$|^-[1-9]\d*(\.\d{1,3})?$/);
const openPurchaseRequests = object({ ingredientId: id, ingredientName: z.string(), baseUnit: z.string(),
    ingredientVersion: z.number().int().nonnegative(), capturedAt: z.iso.datetime(),
    items: z.array(object({ requestId: id, requestItemId: id, status: z.enum(['PENDING', 'APPROVED', 'SENT']),
        supplierId: id.nullable(), purchaseUnit: z.string().nullable(), conversionToBase: decimal.nullable(),
        originalQuantity: qty.int(), receivedQuantity: qty.int(), outstandingBase: decimal.nullable(),
        purpose: z.string().nullable(), proposalVersion: z.number().int().positive().nullable(),
        contentHash: z.string().nullable(), purchaseOrderIds: z.array(id),
        requestUpdatedAt: z.iso.datetime(), issues: z.array(z.string()) })),
    evidenceComplete: z.boolean(), issues: z.array(z.string()) });
const purchaseReconciliation = object({ ingredientId: id, ingredientName: z.string(), baseUnit: z.string(),
    usableStock: qty.nullable(), targetStock: qty.nullable(), grossDemandBase: decimal.nullable(),
    outstandingBase: decimal.nullable(), deltaBase: decimal.nullable(),
    decision: z.enum(['INCREASE', 'DECREASE', 'KEEP', 'ADMIN_REVIEW']), reasons: z.array(z.string()),
    purchaseRequestIds: z.array(id), purchaseOrderIds: z.array(id),
    ingredientVersion: z.number().int().nonnegative(), capturedAt: z.iso.datetime(),
    evidenceComplete: z.boolean(), requiresHumanReview: z.literal(true) });
const availability = object({ ingredientId: id, baseUnit: unit, quantity: qty, reserved: qty,
    available: z.number().finite(), active: z.boolean(), rowVersion: z.number().int().nonnegative() });
const batch = object({ id, quantityRemaining: qty, expirationDate: z.iso.datetime().nullable(), receivedAt: z.iso.datetime() });
const supplier = object({ supplierId: id, ingredientId: id, purchaseUnit: z.string().min(1),
    conversionQuantity: qty.positive(), baseUnit: unit, pricePerBaseUnit: qty });
const dates = object({ productId: id, from: z.iso.datetime(), to: z.iso.datetime() })
    .refine(v => Date.parse(v.from) < Date.parse(v.to) && Date.parse(v.to) - Date.parse(v.from) <= 90 * 86400000);
export const purchaseDraftScopeSchema = object({
    itemType: z.enum(['INGREDIENT', 'PRODUCT']).describe('Verified item type: INGREDIENT or PRODUCT'),
    itemId: id.describe('Verified ingredientId or productId matching itemType')
});
export const purchaseDraftPlanSchema = purchaseDraftScopeSchema.extend({
    capturedAt: z.iso.datetime(), policy: z.literal('VERIFIED_THRESHOLD_REVIEW_V1'),
    decision: z.enum(['READY', 'EXISTING', 'BLOCKED']),
    reason: z.string().nullable(),
    requests: z.array(object({ id, requestNumber: z.string(), status: z.enum(['PENDING', 'APPROVED', 'SENT']),
        supplierId: id.nullable(), updatedAt: z.iso.datetime(), aiGenerated: z.boolean(),
        quantity: qty.int(), quantityReceived: qty.int(), unitPrice: z.string().nullable() })).max(100),
    review: object({ message: z.string().max(4000), grossDemandBase: z.string().nullable(), baseUnit: z.string().nullable(),
        reconciliation: object({ plannedBase: z.string().nullable(), plannedBasis: z.enum(['CURRENT_PACK_ESTIMATE', 'INVENTORY_UNIT']),
            inboundBase: z.string().nullable(), inboundEvidence: z.enum(['NONE', 'CONFIRMATION_PRESENT', 'UNCONFIRMED']),
            timelyNeedBase: z.string().nullable(),
            timely: object({ direction: z.enum(['CANCEL', 'INCREASE', 'DECREASE', 'KEEP', 'REVIEW']), deltaBase: z.string().nullable() }),
            late: object({ direction: z.enum(['CANCEL', 'INCREASE', 'DECREASE', 'KEEP', 'REVIEW']), deltaBase: z.string().nullable() }),
            suggestedTotalBase: z.string().optional(),
            suggestedAdjustment: object({ direction: z.enum(['CANCEL', 'INCREASE', 'DECREASE', 'KEEP', 'REVIEW']), deltaBase: z.string().nullable() }).optional(),
            decision: z.enum(['CANCEL', 'DECREASE', 'KEEP', 'INCREASE', 'REVIEW']).optional(),
            purchaseRequestId: id.optional(),
            purchaseRequestNumber: z.string().nullable().optional(),
            purchaseRequestStatus: z.enum(['PENDING', 'APPROVED', 'SENT']).optional(),
            availableStock: z.string().nullable().optional(),
            minThreshold: z.string().nullable().optional(),
            recalculatedDemandBase: z.string().nullable().optional(),
            currentPrQuantityBase: z.string().nullable().optional(),
            recommendedQuantityBase: z.string().nullable().optional(),
            canCancelEntirePr: z.boolean().optional(),
            multiItemPr: z.boolean().optional(),
            decisionReason: z.string().max(4000).optional(),
            dataCompleteness: z.enum(['COMPLETE', 'PRELIMINARY_NO_SALES_HISTORY', 'PRELIMINARY_NO_SUPPLIER', 'PRELIMINARY_NO_HISTORY_AND_NO_SUPPLIER', 'INCOMPLETE']).optional(),
            evaluatedAt: z.iso.datetime().optional(),
            stateVersion: z.string().regex(/^[a-f0-9]{64}$/).nullable().optional() }).optional() }).optional(),
    candidates: z.array(object({ supplierId: id, quantity: qty.int().positive(),
        unitPrice: z.string(), totalAmount: z.string(), planHash: z.string().regex(/^[a-f0-9]{64}$/), notes: z.string().max(4000) })).optional(),
    plan: object({ planHash: z.string().regex(/^[a-f0-9]{64}$/), supplierId: id, supplierName: z.string(), quantity: qty.int().positive(),
        unitPrice: z.string().regex(/^\d+\.\d{2}$/), quantityBasis: z.enum(['PURCHASE_PACK', 'INVENTORY_UNIT']),
        notes: z.string().max(4000) }).nullable()
}).refine(value => value.decision === 'READY' ? value.plan !== null && value.requests.length === 0 :
    value.plan === null && (value.decision !== 'EXISTING' || value.requests.length > 0));
export type PurchaseDraftPlan = z.infer<typeof purchaseDraftPlanSchema>;
// Versioned, narrowly scoped action. The original v1 READ registry contract
// remains blocked, including any generic planner/registry invocation.
export const pendingDraftActionInput = purchaseDraftScopeSchema.extend({
    auditId: id, planHash: z.string().regex(/^[a-f0-9]{64}$/),
    actionGraphId: z.string().regex(/^[a-f0-9]{64}$/)
});
export type PendingDraftActionInput = z.infer<typeof pendingDraftActionInput>;
export const pendingDraftActionOutput = object({
    status: z.enum(['CREATED', 'EXISTS']), purchaseRequestId: id,
    requestNumber: z.string().min(1),
    requestStatus: z.enum(['PENDING', 'APPROVED', 'SENT', 'RECEIVED', 'COMPLETED', 'REJECTED', 'MERGED']),
    supplierId: id, supplierName: z.string().min(1),
    quantity: qty.int().positive(), unitPrice: z.string().regex(/^\d+\.\d{2}$/),
    message: z.string()
});
export type PendingDraftActionResult = z.infer<typeof pendingDraftActionOutput>;
export const PENDING_DRAFT_ACTION_CONTRACT = Object.freeze({
    name: 'createDraftPurchaseRequest' as const, version: '2.0.0',
    category: 'WRITE' as const, status: 'IMPLEMENTED' as const,
    permission: 'purchase.pending.create', input: pendingDraftActionInput,
    output: pendingDraftActionOutput, purpose: 'Create only a PENDING purchase request from this exact verified inventory and purchase-plan audit. Never approve, order, send email or receive stock.',
    policy: { timeoutMs: 25000, attempts: 1 }
});

/** Contract catalog only; no planner, executor, database access or write registration. */
const definitions = {
    getPurchaseDraftPlan: { category: 'CALCULATION', purpose: 'Read Backend-verified threshold shortage, eligible supplier terms and active purchase commitments for one item; never creates a request.',
        permission: 'purchase.plan', service: 'readAutomaticPurchasePlan', status: 'IMPLEMENTED',
        input: purchaseDraftScopeSchema, output: purchaseDraftPlanSchema },
    getProductInventoryEvidence: { category: 'READ', purpose: 'Read scoped committed product stock, batches, supplier, purchasing and sales evidence; no writes.',
        permission: 'inventory.read', service: 'Backend product inventory evidence', status: 'IMPLEMENTED',
        input: product, output: productInventoryEvidenceSchema },
    getOpenPurchaseRequests: { category: 'READ', purpose: 'Read active purchase request and linked order transaction evidence.',
        permission: 'purchase.read', service: 'Backend purchase reconciliation', status: 'IMPLEMENTED',
        input: ingredient, output: openPurchaseRequests },
    reconcilePurchaseDemand: { category: 'CALCULATION', purpose: 'Compare current gross demand with verified outstanding commitments; recommendation only.',
        permission: 'purchase.plan', service: 'Backend purchase reconciliation', status: 'IMPLEMENTED',
        input: ingredient, output: purchaseReconciliation },
    getIngredientAvailability: { category: 'READ', purpose: 'Read aggregate stock; not sellable/FEFO stock.',
        permission: 'inventory.read', service: 'ingredientService.getById', status: 'IMPLEMENTED',
        input: ingredient, output: availability },
    getIngredientBatches: { category: 'READ', purpose: 'Inspect batches; no reservation allocation.',
        permission: 'inventory.read', service: 'ingredientService.getById', status: 'IMPLEMENTED',
        input: ingredient, output: object({ ingredientId: id, baseUnit: unit, batches: z.array(batch) }) },
    getRecipeRequirements: { category: 'READ', purpose: 'Read active recipe base quantities per recipe yield; optional lines explicit.',
        permission: 'recipe.read', service: 'recipeService.getActiveByProduct', status: 'IMPLEMENTED',
        input: object({ productId: id }), output: object({ recipeId: id, productId: id, version: z.number().int().positive(),
            yieldQuantity: qty.positive(), ingredients: z.array(object({ ingredientId: id, baseUnit: unit, quantityBase: qty, optional: z.boolean() })) }) },
    getSalesHistory: { category: 'READ', purpose: 'Paid completed sales by committedAt; exclude any refunded order; report missing timestamps, max 90 days.',
        permission: 'sales.read', service: 'getSalesHistory', status: 'IMPLEMENTED',
        input: dates, output: object({ productId: id, from: z.iso.datetime(), to: z.iso.datetime(), soldQuantity: qty,
            includedItems: qty.int(), excludedCancelledQuantity: qty, excludedRefundedQuantity: qty, excludedUnpaidQuantity: qty,
            excludedUncommittedQuantity: qty, missingCommittedAtItems: qty.int(), complete: z.boolean(),
            timeBasis: z.literal('OrderItem.committedAt'), refundPolicy: z.literal('EXCLUDE_ANY_REFUNDED_ORDER') }) },
    getStocktakeStatus: { category: 'READ', purpose: 'Read pending physical count and unapproved variance; never approve or adjust inventory.',
        permission: 'inventory.read', service: 'GET /api/stocktakes/:id', status: 'IMPLEMENTED',
        input: stocktakeReadInputSchema, output: stocktakeToolReadOutputSchema },
    getInboundPurchaseOrder: { category: 'READ', purpose: 'Read outstanding PO and receipt provenance; not supplier confirmation or physical inventory.',
        permission: 'purchase.read', service: 'GET /api/purchase-orders/:id + ingredient batches', status: 'IMPLEMENTED',
        input: inboundReadInputSchema, output: inboundToolReadOutputSchema },
    findIngredientSuppliers: { category: 'READ', purpose: 'Read active supplier mappings; prices are references, not confirmed quotes.',
        permission: 'supplier.read', service: 'supplierService.findIngredientSuppliers', status: 'IMPLEMENTED',
        input: ingredient, output: z.array(supplier) },
    calculateReorderQuantity: { category: 'CALCULATION', purpose: 'Backend policy and observed CONSUME demand; conservative usable stock, supplier packs/MOQ; recommendation only.',
        permission: 'purchase.plan', service: 'ingredientService.calculateReorderQuantity', status: 'IMPLEMENTED',
        input: object({ ingredientId: id, supplierId: id.optional() }), output: object({ ingredientId: id, supplierId: id, baseUnit: unit,
            quantity: qty, packs: qty.int(), purchaseUnit: z.string().min(1), conversionQuantity: qty.positive(), minOrderQuantity: qty.int().positive(),
            aggregateAvailable: z.number().finite(), eligibleStock: qty, usableStock: qty, unknownExpiryStock: qty,
            observedConsumption: qty, dailyConsumption: qty, demandRecords: qty.int(), demandBasis: z.literal('OBSERVED_ORDER_CONSUME'),
            demandFrom: z.iso.datetime(), demandTo: z.iso.datetime(),
            targetStock: qty, planningDays: qty.int().positive(), leadTimeDays: qty.int(), safetyDays: qty.int(),
            ingredientVersion: qty.int(), supplierUpdatedAt: z.iso.datetime(), capturedAt: z.iso.datetime(),
            settingsSource: z.enum(['DATABASE', 'DEFAULT_POLICY']), estimatedCost: z.string().regex(/^\d+\.\d{2}$/),
            policyVersion: z.literal('OBSERVED_CONSUMPTION_V1'), reservationPolicy: z.literal('ALL_RESERVED_FROM_ELIGIBLE'), priceKind: z.literal('REFERENCE') }) },
    estimatePurchaseCost: { category: 'CALCULATION', purpose: 'Estimate base quantity using reference price; not confirmed quote; excludes tax/shipping/pack minimums.',
        permission: 'supplier.read', service: 'estimateBasePurchaseCost + supplierService.findIngredientSuppliers', status: 'IMPLEMENTED',
        input: object({ ingredientId: id, supplierId: id, quantityBase: z.string().regex(/^(0|[1-9]\d{0,11})(\.\d{1,3})?$/) }),
        output: object({ ingredientId: id, supplierId: id, baseUnit: unit, quantityBase: z.string(), total: z.string().regex(/^\d+\.\d{2}$/) }) },
    createDraftPurchaseRequest: { category: 'WRITE', purpose: 'Proposed approval-bound idempotent draft creation; disabled.',
        permission: 'purchase.write', service: 'BLOCKED: purchaseService.create lacks durable idempotency/approval binding', status: 'BLOCKED',
        input: object({ supplierId: id, idempotencyKey: id, approvalId: id, proposalHash: z.string().regex(/^[a-f0-9]{64}$/),
            sourceVersions: z.record(id, z.string().min(1).max(120)), expiresAt: z.iso.datetime(),
            lines: z.array(object({ ingredientId: id, quantityBase: z.string().regex(/^(0|[1-9]\d{0,10})(\.\d{1,3})?$/).refine(v => Number(v) > 0) })).min(1).max(100) }),
        output: object({ requestId: id, status: z.literal('PENDING') }) },
} as const;
export const TOOL_POLICY = Object.freeze({ timeoutMs: 5000, attempts: 1, idempotency: 'READ/CALCULATION: no mutation; WRITE disabled' });
export const TOOL_ERRORS = Object.freeze([
    'INVALID_INPUT', 'FORBIDDEN', 'NOT_FOUND', 'INGREDIENT_NOT_FOUND', 'SUPPLIER_NOT_FOUND',
    'INVALID_OUTPUT', 'TIMEOUT', 'BACKEND_FAILURE', 'BLOCKED', 'UNKNOWN_TOOL', 'VERSION_MISMATCH'
] as const);
const bindings = {
    getPurchaseDraftPlan: 'purchaseDraftPlan',
    getProductInventoryEvidence: 'productInventory',
    getOpenPurchaseRequests: 'openPurchaseRequests', reconcilePurchaseDemand: 'purchaseReconciliation',
    getIngredientAvailability: 'availability', getIngredientBatches: 'batches', getRecipeRequirements: 'recipe',
    findIngredientSuppliers: 'suppliers', estimatePurchaseCost: 'estimate',
    getSalesHistory: 'sales', calculateReorderQuantity: 'reorder', createDraftPurchaseRequest: null,
    getStocktakeStatus: 'stocktake', getInboundPurchaseOrder: 'inbound',
} as const;
// Single runtime definition: schemas, capability, policy and adapter service binding.
export const TOOL_CONTRACTS = Object.freeze(Object.fromEntries(Object.entries(definitions).map(([name, definition]) =>
    [name, Object.freeze({ ...definition, name, version: '1.0.0', policy: TOOL_POLICY, errors: TOOL_ERRORS,
        binding: bindings[name as keyof typeof bindings] })])) as {
    readonly [N in keyof typeof definitions]: typeof definitions[N] & {
        readonly name: N; readonly version: '1.0.0'; readonly policy: typeof TOOL_POLICY;
        readonly errors: typeof TOOL_ERRORS; readonly binding: typeof bindings[N];
    }
});
export type P1ToolName = keyof typeof TOOL_CONTRACTS;
export class ToolError extends Error {
    constructor(readonly code: typeof TOOL_ERRORS[number]) { super(code); }
}
