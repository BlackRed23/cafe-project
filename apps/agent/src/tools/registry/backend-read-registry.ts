/**
 * Production-bound, scoped READ adapters for existing UnifiedToolRegistry.
 *
 * Source is the same authoritative PostgreSQL as Backend, not a mock. Registry
 * enforces strict Backend tool contracts, role checks, versions and WRITE denial.
 * No purchase/stock mutation handler is registered; API's financial and
 * demand-risk policy remains exclusively Backend-owned.
 */
import { prisma, Prisma } from '@cafe-project/database';
import { requireAgentUser } from '../../internal-auth';
import { createToolRegistry } from './tool-registry';
import { createD4LiveToolBindings } from './d4-tool-bindings';
import { requireInternalSecret } from '../../internal-auth';
import { backendReadBaseUrl, fetchBackendRiskJson } from '../../integrations/backend/demand-risk';
import { TOOL_CONTRACTS } from '../contracts/tool-contracts';
import { requireRestrictedProductReadScope, requireRestrictedReadScope } from '../../integrations/backend/restricted-read-identity';

const readPurchaseDraftPlan = async (itemType: 'INGREDIENT' | 'PRODUCT', itemId: string, actorId: string) => {
    const url = new URL('/api/agent/internal/purchase-draft-plan/' + itemType + '/' + encodeURIComponent(itemId), backendReadBaseUrl());
    url.searchParams.set('actorId', actorId);
    const response = await fetchBackendRiskJson(url, requireInternalSecret());
    const result = TOOL_CONTRACTS.getPurchaseDraftPlan.output.parse((response as { data?: unknown })?.data);
    if (result.itemType !== itemType || result.itemId !== itemId ||
        Math.abs(Date.now() - Date.parse(result.capturedAt)) > 300000) throw new Error('STALE_CONTEXT');
    return result;
};

export function createLiveProductReadRegistry(productIds: readonly string[], principal = 'SYSTEM_READ_ONLY',
    purchasePlanning = false) {
    const scope = new Set(productIds);
    if (!scope.size || scope.size > 4 ||
        [...scope].some(id => !/^[A-Za-z0-9][A-Za-z0-9:_-]{0,119}$/.test(id)))
        throw new Error('INVALID_INVENTORY_SCOPE');
    return createToolRegistry({
        authorize: async (actor, permission) => {
            if (actor !== principal || (permission !== 'inventory.read' &&
                !(purchasePlanning && permission === 'purchase.plan')))
                throw Object.assign(new Error('FORBIDDEN'), { statusCode: 403 });
            return principal === 'SYSTEM_READ_ONLY' ? actor : requireAgentUser(actor, ['ADMIN']);
        },
        ...(purchasePlanning ? { purchaseDraftPlan: async (input: { itemType: 'INGREDIENT' | 'PRODUCT'; itemId: string }, actor: string) => {
            if (actor !== principal || input.itemType !== 'PRODUCT' || !scope.has(input.itemId))
                throw Object.assign(new Error('FORBIDDEN'), { statusCode: 403 });
            if (principal === 'SYSTEM_READ_ONLY') requireRestrictedProductReadScope(principal, input.itemId);
            return readPurchaseDraftPlan(input.itemType, input.itemId, actor);
        } } : {}),
        productInventory: async productId => {
            if (!scope.has(productId))
                throw Object.assign(new Error('FORBIDDEN'), { statusCode: 403 });
            if (principal === 'SYSTEM_READ_ONLY') requireRestrictedProductReadScope(principal, productId);
            else await requireAgentUser(principal, ['ADMIN']);
            const url = new URL(`/api/agent/internal/products/${encodeURIComponent(productId)}/inventory-evidence`,
                backendReadBaseUrl());
            url.searchParams.set('actorId', principal);
            const payload = await fetchBackendRiskJson(url, requireInternalSecret());
            const parsed = TOOL_CONTRACTS.getProductInventoryEvidence.output.safeParse(
                (payload as { data?: unknown } | null)?.data);
            if (!parsed.success || parsed.data.productId !== productId ||
                Math.abs(Date.now() - Date.parse(parsed.data.capturedAt)) > 300000)
                throw new Error('PRODUCT_EVIDENCE_UNVERIFIED');
            return parsed.data;
        }
    }, 'BACKEND');
}

const bounded = (value: Prisma.Decimal | number): number => {
    const number = Number(value);
    if (!Number.isFinite(number) || number < 0 || number > 1e12) throw new Error('ANOMALOUS_INVENTORY');
    return number;
};

/** No unscoped inventory access: only ingredients from the verified scan. */
export function createLiveBackendReadRegistry(ingredientIds: readonly string[],
    restrictedPrincipal?: string, purchasePlanning = false) {
    const scope = new Set(ingredientIds);
    if (!scope.size || scope.size > 30 || [...scope].some(id => !/^[A-Za-z0-9][A-Za-z0-9:_-]{0,119}$/.test(id))) {
        throw new Error('INVALID_INVENTORY_SCOPE');
    }
    const read = async (id: string) => {
        if (!scope.has(id)) throw Object.assign(new Error('FORBIDDEN'), { statusCode: 403 });
        if (restrictedPrincipal) requireRestrictedReadScope(restrictedPrincipal, id);
        const ingredient = await prisma.ingredient.findFirst({
            where: { id, isActive: true, deletedAt: null },
            include: { batches: { orderBy: [{ expirationDate: 'asc' }, { id: 'asc' }] } }
        });
        if (!ingredient) throw Object.assign(new Error('NOT_FOUND'), { statusCode: 404 });
        if (!['g', 'ml', 'piece'].includes(ingredient.baseUnit) ||
            !Number.isSafeInteger(ingredient.rowVersion) || ingredient.rowVersion < 0 ||
            ingredient.batches.length > 1000) throw new Error('ANOMALOUS_INVENTORY');
        const sum = ingredient.batches.reduce((total, batch) => total.plus(batch.quantityRemaining), new Prisma.Decimal(0));
        if (!sum.eq(ingredient.quantity) || bounded(ingredient.reserved) > bounded(ingredient.quantity)) {
            throw new Error('ANOMALOUS_INVENTORY');
        }
        return ingredient;
    };
    const d4Reads = createD4LiveToolBindings(ingredientIds);
    const purchaseRead = async (id: string, actorId: string,
        path: 'open-purchase-requests' | 'reconcile-purchase-demand') => {
        await read(id);
        const url = new URL(`/api/agent/internal/ingredients/${encodeURIComponent(id)}/${path}`,
            backendReadBaseUrl());
        url.searchParams.set('actorId', actorId);
        const payload = await fetchBackendRiskJson(url, requireInternalSecret());
        const data = (payload as { data?: unknown } | null)?.data;
        const schema = path === 'open-purchase-requests'
            ? TOOL_CONTRACTS.getOpenPurchaseRequests.output
            : TOOL_CONTRACTS.reconcilePurchaseDemand.output;
        const parsed = schema.safeParse(data);
        if (!parsed.success || parsed.data.ingredientId !== id ||
            Math.abs(Date.now() - Date.parse(parsed.data.capturedAt)) > 300000) {
            throw new Error('BACKEND_PURCHASE_EVIDENCE_UNVERIFIED');
        }
        return parsed.data;
    };
    return createToolRegistry({
        authorize: async (actorId, permission) => {
            if (restrictedPrincipal) {
                if (actorId !== restrictedPrincipal || !['inventory.read', 'supplier.read',
                    'purchase.plan', 'purchase.read'].includes(permission)) {
                    throw Object.assign(new Error('FORBIDDEN'), { statusCode: 403 });
                }
                return actorId;
            }
            if (!['inventory.read', 'supplier.read', 'purchase.plan', 'purchase.read'].includes(permission)) {
                throw Object.assign(new Error('FORBIDDEN'), { statusCode: 403 });
            }
            return requireAgentUser(actorId, ['ADMIN']);
        },
        ...(purchasePlanning ? { purchaseDraftPlan: async (input: { itemType: 'INGREDIENT' | 'PRODUCT'; itemId: string }, actor: string) => {
            if (input.itemType !== 'INGREDIENT' || !scope.has(input.itemId))
                throw Object.assign(new Error('FORBIDDEN'), { statusCode: 403 });
            await read(input.itemId);
            return readPurchaseDraftPlan(input.itemType, input.itemId, actor);
        } } : {}),
        availability: async id => {
            const row = await read(id);
            return {
                ingredientId: id, baseUnit: row.baseUnit, quantity: bounded(row.quantity),
                reserved: bounded(row.reserved),
                // Aggregate stock only. Not quality/expiry-safe sellable stock.
                available: bounded(row.quantity.minus(row.reserved)),
                active: row.isActive, rowVersion: row.rowVersion
            };
        },
        suppliers: async id => {
            await read(id); // ingredient scope, live status and current role are all revalidated
            const rows = await prisma.supplierIngredient.findMany({
                where: { ingredientId: id, supplier: { status: 'ACTIVE', deletedAt: null } },
                include: { supplier: { select: { status: true, deletedAt: true } } },
                orderBy: [{ isPreferred: 'desc' }, { pricePerBaseUnit: 'asc' }, { supplierId: 'asc' }]
            });
            if (rows.length > 100) throw new Error('ANOMALOUS_INVENTORY');
            return rows.map(row => ({
                supplierId: row.supplierId, ingredientId: row.ingredientId,
                purchaseUnit: row.purchaseUnit, conversionQuantity: bounded(row.conversionQuantity),
                baseUnit: row.conversionTargetUnit, pricePerBaseUnit: bounded(row.pricePerBaseUnit)
            }));
        },
        // Only committed-inventory purchasing reads are bound for new runs.
        // The legacy stocktake contract is retained for historical evidence.
        reorder: d4Reads.reorder,
        inbound: d4Reads.inbound,
        openPurchaseRequests: (id, actorId) => purchaseRead(id, actorId, 'open-purchase-requests'),
        purchaseReconciliation: (id, actorId) => purchaseRead(id, actorId, 'reconcile-purchase-demand'),
        batches: async id => {
            const row = await read(id);
            return {
                ingredientId: id, baseUnit: row.baseUnit,
                batches: row.batches.map(batch => ({
                    id: batch.id, quantityRemaining: bounded(batch.quantityRemaining),
                    expirationDate: batch.expirationDate?.toISOString() ?? null,
                    receivedAt: batch.receivedAt.toISOString()
                }))
            };
        }
    }, 'BACKEND');
}
