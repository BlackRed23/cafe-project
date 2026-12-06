import { createHash, randomUUID } from 'node:crypto';
import { prisma, Prisma, type PrismaClient } from '@cafe-project/database';
import { z } from 'zod';
import { HttpError } from '../../common/http-error';
import { AI_LN_DUPLICATE_NEED, AI_LN_STALE_SOURCE,
    lockAutomaticIngredientSource, verifyAndLockAutomaticNeed, lockProductPurchaseSource, ensureNoProductPurchaseInProgress,
    type VerifiedPurchaseNeed } from '../purchase/purchase-need.guard';


// tạo, điều chỉnh phiên bản đề xuất phê duyệt và thực thi
const id = z.string().trim().min(1).max(200);
const amount = z.string().regex(/^(0|[1-9]\d{0,9})(\.\d{1,2})?$/);
export const proposalSnapshotSchema = z.object({
    supplierId: id,
    ingredientId: id.optional(),
    inventoryId: id.optional(),
    quantity: z.number().int().positive().max(2147483647),
    unit: id,
    baseUnit: id,
    unitsPerPack: z.string().max(32).regex(/^[1-9]\d*(\.\d{1,3})?$|^0\.\d{1,3}$/)
        .refine(value => new Prisma.Decimal(value).gt(0)).transform(value => new Prisma.Decimal(value).toString()),
    unitPrice: amount.transform(value => new Prisma.Decimal(value).toFixed(2)),
    planningPeriod: z.enum(['WEEKLY', 'MONTHLY', 'CUSTOM']).optional(),
    planningDays: z.number().int().positive().max(366).optional(),
    planningStartedAt: z.string().datetime().optional(),
    planningEndsAt: z.string().datetime().optional(),
    planningPolicy: z.literal('INGREDIENT_TARGET_STOCK_V1').optional(),
    notes: z.string().max(10000).default(''),
    emailContent: z.string().max(20000).nullable().default(null),
}).strict().refine(s => Boolean(s.ingredientId) !== Boolean(s.inventoryId), 'Exactly one stock identity required')
    .refine(s => ![s.planningPeriod, s.planningDays, s.planningStartedAt, s.planningEndsAt, s.planningPolicy].some(Boolean) ||
        Boolean(s.planningPeriod && s.planningDays && s.planningStartedAt && s.planningEndsAt && s.planningPolicy),
        'Incomplete planning evidence')
    .refine(s => !s.planningStartedAt || !s.planningEndsAt || Date.parse(s.planningEndsAt) > Date.parse(s.planningStartedAt),
        'Invalid planning interval');
export const proposalReferenceSchema = z.object({
    version: z.number().int().positive(), contentHash: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();
export const proposalExecuteSchema = proposalReferenceSchema.extend({ idempotencyKey: id }).strict();
export const proposalRejectSchema = proposalReferenceSchema.extend({
    reason: z.string().trim().min(3).max(1000),
}).strict();
export type ProposalSnapshot = z.infer<typeof proposalSnapshotSchema>;
type Reference = z.infer<typeof proposalReferenceSchema>;
type Tx = Prisma.TransactionClient;
type ContinueGraph = (tx: Tx, reference: Reference) => Promise<void>;
// Flat, schema-ordered scalar contracts; sort keys so JSONB storage order is irrelevant.
const digest = (value: object) => createHash('sha256').update(JSON.stringify(value, Object.keys(value).sort())).digest('hex');
const conflict = (code: string): never => { throw new HttpError(409, code); };
const includeRequest = { items: true } as const;

/** All business writes live here. No HTTP/LLM inside transactions. */
export class PurchaseProposalService {
    constructor(private readonly db: PrismaClient = prisma) {}

    private async transaction<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
        for (let attempt = 0; ; attempt++) {
            try { return await this.db.$transaction(work, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }); }
            catch (error) {
                const code = (error as { code?: string }).code;
                // A concurrent unique-key winner is reread by the entire transaction.
                if (attempt >= 3 || !['P2034', 'P2002'].includes(code ?? '')) throw error;
            }
        }
    }
    private async admin(tx: Tx, actorId: string) {
        const user = await tx.user.findUnique({ where: { id: actorId }, select: { id: true, role: true, isActive: true } });
        if (!user?.isActive || user.role !== 'ADMIN') throw new HttpError(403, 'ADMIN_REQUIRED');
    }
    /** A recorded approval is not current authority after its actor loses ADMIN.
     * Keep the original actor/timestamp immutable; a new revision must receive
     * a fresh decision instead of silently transferring another ADMIN's veto. */
    private async currentApprover(tx: Tx, actorId: string) {
        const actor = await tx.user.findUnique({
            where: { id: actorId }, select: { role: true, isActive: true }
        });
        if (!actor?.isActive || actor.role !== 'ADMIN') {
            throw new HttpError(409, 'APPROVER_NO_LONGER_ACTIVE', 'APPROVER_NO_LONGER_ACTIVE');
        }
    }
    private async current(tx: Tx, proposalId: string, reference?: Reference) {
        await tx.$queryRaw`SELECT "id" FROM "AgentPurchaseProposal" WHERE "id" = ${proposalId} FOR UPDATE`;
        const proposal = await tx.agentPurchaseProposal.findUnique({ where: { id: proposalId } });
        if (!proposal) throw new HttpError(404, 'PROPOSAL_NOT_FOUND');
        const revision = await tx.agentPurchaseProposalVersion.findUnique({ where: { proposalId_version: { proposalId, version: proposal.currentVersion } } });
        if (!revision) return conflict('MISSING_REVISION');
        // Corrupt/stale persisted JSON must NEVER surface as a generic 500
        // or be treated as a valid (possibly approved) purchasing revision.
        // Map this to an explicit integrity conflict so the Agent's backend
        // inspector can HOLD rather than misclassifying it as STALE_PROPOSAL.
        const parsedSnapshot = proposalSnapshotSchema.safeParse(revision.snapshot);
        if (!parsedSnapshot.success) {
            throw new HttpError(409, 'SNAPSHOT_INTEGRITY', 'SNAPSHOT_INTEGRITY');
        }
        const snapshot = parsedSnapshot.data;
        if (digest(snapshot) !== revision.contentHash ||
            !/^[0-9a-f]{64}$/.test(revision.contentHash) ||
            Boolean(revision.approvedById) !== Boolean(revision.approvedAt) ||
            Boolean(revision.rejectedById) !== Boolean(revision.rejectedAt) ||
            Boolean(revision.rejectionReason) !== Boolean(revision.rejectedAt)) {
            throw new HttpError(409, 'SNAPSHOT_INTEGRITY', 'SNAPSHOT_INTEGRITY');
        }
        // Check the supplied reference AFTER validating the authoritative
        // snapshot: corrupted DB state must never masquerade as a routine 409
        // stale revision/hash which a caller might automatically reconcile.
        if (reference && (reference.version !== revision.version || reference.contentHash !== revision.contentHash)) {
            return conflict('STALE_PROPOSAL');
        }
        return { revision, snapshot };
    }
    private async terms(tx: Tx, snapshot: ProposalSnapshot) {
        const supplier = await tx.supplier.findUnique({ where: { id: snapshot.supplierId } });
        if (!supplier || supplier.deletedAt || supplier.status !== 'ACTIVE') return conflict('SUPPLIER_UNAVAILABLE');
        if (snapshot.ingredientId) {
            const ingredient = await tx.ingredient.findUnique({ where: { id: snapshot.ingredientId } });
            const link = await tx.supplierIngredient.findUnique({ where: { supplierId_ingredientId: { supplierId: snapshot.supplierId, ingredientId: snapshot.ingredientId } } });
            if (!ingredient?.isActive || ingredient.deletedAt || !link) return conflict('INGREDIENT_UNAVAILABLE');
            if (snapshot.baseUnit !== ingredient.baseUnit || link.conversionTargetUnit !== ingredient.baseUnit ||
                snapshot.unit !== link.purchaseUnit || !new Prisma.Decimal(snapshot.unitsPerPack).eq(link.conversionQuantity) ||
                snapshot.quantity < link.minOrderQuantity ||
                !new Prisma.Decimal(snapshot.unitPrice).eq(new Prisma.Decimal(link.pricePerBaseUnit).mul(link.conversionQuantity).toDecimalPlaces(2))) return conflict('SUPPLIER_TERMS_CHANGED');
            return { ingredientId: ingredient.id };
        }
        const inventory = await tx.inventory.findUnique({ where: { id: snapshot.inventoryId! }, include: { product: true } });
        if (!inventory?.product.isActive || inventory.product.deletedAt) return conflict('INVENTORY_UNAVAILABLE');
        const link = await tx.supplierProduct.findUnique({ where: { supplierId_productId: { supplierId: snapshot.supplierId, productId: inventory.productId } } });
        if (!link || snapshot.unit !== inventory.unit || snapshot.baseUnit !== inventory.unit || snapshot.unitsPerPack !== '1' ||
            !new Prisma.Decimal(snapshot.unitPrice).eq(link.price)) return conflict('SUPPLIER_TERMS_CHANGED');
        return { inventoryId: inventory.id, productId: inventory.productId };
    }

    /** LN-15: proposal hash proves the proposed terms, not that stock is still current.
     * Recheck at ADMIN approval and immediately before the first procurement write.
     * A finished command replay is checked through its durable receipt separately. */
    private async stockStillCurrent(tx: Tx, snapshot: ProposalSnapshot, createdAt: Date) {
        if (snapshot.ingredientId) {
            await tx.$queryRaw`SELECT id FROM "Ingredient" WHERE id = ${snapshot.ingredientId} FOR UPDATE`;
            const ingredient = await tx.ingredient.findUnique({
                where: { id: snapshot.ingredientId }, select: { updatedAt: true, isActive: true, deletedAt: true }
            });
            if (!ingredient?.isActive || ingredient.deletedAt) return conflict('INGREDIENT_UNAVAILABLE');
            const changedLot = await tx.ingredientBatch.findFirst({
                where: { ingredientId: snapshot.ingredientId, updatedAt: { gt: createdAt } }, select: { id: true }
            });
            const changedPO = await tx.purchaseOrderItem.findFirst({
                where: { ingredientId: snapshot.ingredientId, purchaseOrder: { updatedAt: { gt: createdAt } } },
                select: { id: true }
            });
            if (ingredient.updatedAt > createdAt || changedLot || changedPO) return conflict('STALE_INVENTORY_REVIEW_REQUIRED');
            return;
        }
        const inventoryId = snapshot.inventoryId!;
        await tx.$queryRaw`SELECT id FROM "Inventory" WHERE id = ${inventoryId} FOR UPDATE`;
        const inventory = await tx.inventory.findUnique({ where: { id: inventoryId }, select: { updatedAt: true } });
        if (!inventory) return conflict('INVENTORY_UNAVAILABLE');
        const changedBatch = await tx.inventoryBatch.findFirst({
            where: { inventoryId, updatedAt: { gt: createdAt } }, select: { id: true }
        });
        if (inventory.updatedAt > createdAt || changedBatch) return conflict('STALE_INVENTORY_REVIEW_REQUIRED');
    }
    async create(proposalId: string, raw: unknown) {
        id.parse(proposalId);
        const snapshot = proposalSnapshotSchema.parse(raw), contentHash = digest(snapshot);
        return this.transaction(async tx => {
            const existing = await tx.agentPurchaseProposal.findUnique({ where: { id: proposalId } });
            if (existing) {
                const result = await this.current(tx, proposalId);
                if (result.revision.version !== 1 || result.revision.contentHash !== contentHash) return conflict('IDEMPOTENCY_CONFLICT');
                return result.revision;
            }
            await this.terms(tx, snapshot);
            await tx.agentPurchaseProposal.create({ data: { id: proposalId } });
            return tx.agentPurchaseProposalVersion.create({ data: { proposalId, version: 1, snapshot, contentHash } });
        });
    }
    async get(proposalId: string) {
        id.parse(proposalId);
        return this.transaction(async tx => {
            const { revision } = await this.current(tx, proposalId);
            const purchaseRequest = await tx.purchaseRequest.findUnique({ where: { agentProposalId_agentProposalVersion: { agentProposalId: proposalId, agentProposalVersion: revision.version } }, include: includeRequest });
            return { ...revision, purchaseRequest };
        });
    }
    /**
     * One serializable Backend decision read: ACTIVE ADMIN authorization,
     * integrity-checked current revision, exact reference comparison and PR
     * receipt lookup share a single transaction. No supplier terms/LLM data
     * leave this method and no purchase or approval is performed.
     */
    async readReviewStatus(proposalId: string, actorId: string, rawReference: unknown) {
        id.parse(proposalId);
        const reference = proposalReferenceSchema.parse(rawReference);
        return this.transaction(async tx => {
            await this.admin(tx, actorId);
            const { revision } = await this.current(tx, proposalId);
            if (revision.version !== reference.version || revision.contentHash !== reference.contentHash) {
                throw new HttpError(409, 'STALE_PROPOSAL', 'STALE_PROPOSAL');
            }
            const purchaseRequest = await tx.purchaseRequest.findUnique({
                where: { agentProposalId_agentProposalVersion: {
                    agentProposalId: proposalId, agentProposalVersion: revision.version
                } },
                select: { id: true }
            });
            // Do not publish an unexecuted old approval as usable authority
            // after its original ADMIN was disabled/demoted. Executed history
            // and an explicit later rejection remain independently auditable.
            if (revision.approvedById && !revision.rejectedAt && !purchaseRequest) {
                await this.currentApprover(tx, revision.approvedById);
            }
            return {
                proposalId,
                version: revision.version,
                contentHash: revision.contentHash,
                status: purchaseRequest ? 'EXECUTED' : revision.rejectedAt ? 'REJECTED' :
                    revision.approvedAt ? 'APPROVED_AWAITING_BACKEND' : 'PENDING_APPROVAL',
                approvedById: revision.approvedById ?? null,
                approvedAt: revision.approvedAt ?? null,
                rejectedById: revision.rejectedById ?? null,
                rejectedAt: revision.rejectedAt ?? null,
                rejectionReason: revision.rejectionReason ?? null,
                purchaseRequestId: purchaseRequest?.id ?? null,
                writesPerformed: false as const
            };
        });
    }
    async revise(proposalId: string, rawReference: unknown, rawSnapshot: unknown) {
        const reference = proposalReferenceSchema.parse(rawReference), snapshot = proposalSnapshotSchema.parse(rawSnapshot);
        return this.transaction(async tx => {
            const { revision } = await this.current(tx, proposalId, reference);
            if (await tx.purchaseRequest.findFirst({ where: { agentProposalId: proposalId } })) return conflict('PROPOSAL_ALREADY_EXECUTED');
            await this.terms(tx, snapshot);
            const version = revision.version + 1;
            await tx.agentPurchaseProposal.update({ where: { id: proposalId }, data: { currentVersion: version } });
            // Old approval remains auditable, but cannot authorize this new revision.
            return tx.agentPurchaseProposalVersion.create({ data: { proposalId, version, snapshot, contentHash: digest(snapshot) } });
        });
    }
    async approve(proposalId: string, actorId: string, raw: unknown, continueGraph?: ContinueGraph) {
        const reference = proposalReferenceSchema.parse(raw);
        return this.transaction(async tx => {
            await this.admin(tx, actorId);
            const { revision, snapshot } = await this.current(tx, proposalId, reference);
            if (revision.rejectedAt) return conflict('PROPOSAL_REJECTED');
            await this.terms(tx, snapshot);
            await this.stockStillCurrent(tx, snapshot, revision.createdAt);
            if (revision.approvedById) {
                await this.currentApprover(tx, revision.approvedById);
                await continueGraph?.(tx, reference);
                return revision;
            }
            const approved = await tx.agentPurchaseProposalVersion.update({ where: { proposalId_version: { proposalId, version: reference.version } }, data: { approvedById: actorId, approvedAt: new Date() } });
            await continueGraph?.(tx, reference);
            return approved;
        });
    }
    /** AI18: An authenticated current ADMIN may veto one exact persisted
     * revision/hash. Neither the model nor an internal service token can reject
     * or silently reverse an existing rejection. No procurement is issued. */
    async reject(proposalId: string, actorId: string, raw: unknown, continueGraph?: ContinueGraph) {
        id.parse(proposalId);
        const input = proposalRejectSchema.parse(raw);
        return this.transaction(async tx => {
            await this.admin(tx, actorId);
            const { revision } = await this.current(tx, proposalId, input);
            if (await tx.purchaseRequest.findFirst({
                where: { agentProposalId: proposalId }, select: { id: true }
            })) return conflict('PROPOSAL_ALREADY_EXECUTED');
            if (revision.rejectedAt) {
                if (revision.rejectedById === actorId && revision.rejectionReason === input.reason) {
                    await continueGraph?.(tx, input);
                    return revision;
                }
                return conflict('PROPOSAL_ALREADY_REJECTED');
            }
            const rejected = await tx.agentPurchaseProposalVersion.update({
                where: { proposalId_version: { proposalId, version: input.version } },
                data: { rejectedById: actorId, rejectedAt: new Date(), rejectionReason: input.reason }
            });
            await continueGraph?.(tx, input);
            return rejected;
        });
    }
    async execute(proposalId: string, raw: unknown) {
        id.parse(proposalId);
        const input = proposalExecuteSchema.parse(raw);
        const requestHash = digest({ operation: 'agent.purchase.execute', proposalId, version: input.version, contentHash: input.contentHash });
        let checkedApprover: string | null = null;
        try {
        return await this.transaction(async tx => {
            const { revision, snapshot } = await this.current(tx, proposalId, input);
            if (revision.rejectedAt) return conflict('PROPOSAL_REJECTED');
            const receipt = await tx.agentPurchaseCommandReceipt.findUnique({ where: { key: input.idempotencyKey } });
            if (receipt && receipt.requestHash !== requestHash) return conflict('IDEMPOTENCY_CONFLICT');
            let request = await tx.purchaseRequest.findUnique({ where: { agentProposalId_agentProposalVersion: { agentProposalId: proposalId, agentProposalVersion: input.version } }, include: includeRequest });
            if (receipt && (!request || receipt.purchaseRequestId !== request.id)) return conflict('RECEIPT_INTEGRITY');
            if (!request) {
                if (!revision.approvedById || !revision.approvedAt) throw new HttpError(403, 'APPROVAL_REQUIRED');
                await this.admin(tx, revision.approvedById);
                checkedApprover = revision.approvedById;
                const stock = await this.terms(tx, snapshot);
                if (snapshot.ingredientId) {
                    // Same advisory-then-row lock order as regular automatic PR
                    // writer. Prevents a concurrent stock import changing the
                    // authoritative source between verification and INSERT.
                    await lockAutomaticIngredientSource(tx, snapshot.ingredientId);
                } else if (stock.inventoryId && stock.productId) {
                    await lockProductPurchaseSource(tx, stock.inventoryId);
                    await ensureNoProductPurchaseInProgress(tx, stock.inventoryId, stock.productId);
                }
                await this.stockStillCurrent(tx, snapshot, revision.createdAt);
                // This is a SECOND, independent PR write boundary: direct
                // approved proposals MUST obey the exact same Backend shortage
                // guard as ordinary keyed Agent PRs. A different proposalId
                // or idempotencyKey never establishes a new purchasing need.
                const verifiedNeed: VerifiedPurchaseNeed | null = snapshot.ingredientId
                    ? await verifyAndLockAutomaticNeed(tx, snapshot.ingredientId) : null;
                const totalAmount = new Prisma.Decimal(snapshot.unitPrice).mul(snapshot.quantity);
                if (totalAmount.gte('10000000000')) return conflict('TOTAL_AMOUNT_OUT_OF_RANGE');
                request = await tx.purchaseRequest.create({ data: {
                    requestNumber: `AI-${randomUUID()}`, supplierId: snapshot.supplierId,
                    requestedBy: revision.approvedById, approvedBy: revision.approvedById, approvedAt: revision.approvedAt,
                    status: 'APPROVED', aiGenerated: true, notes: snapshot.notes, emailContent: snapshot.emailContent,
                    totalAmount, agentProposalId: proposalId, agentProposalVersion: input.version,
                    items: { create: { ...stock, quantity: snapshot.quantity, unitPrice: snapshot.unitPrice, notes: snapshot.notes } },
                }, include: includeRequest });
                if (verifiedNeed) await tx.agentLog.create({ data: {
                    action: 'AI_LN_APPROVED_PROPOSAL_PR_CREATED',
                    result: 'SUCCESS', fallback_used: false,
                    createdBy: revision.approvedById,
                    reference_type: 'PurchaseRequest', reference_id: request.id,
                    input: JSON.stringify({ proposalId, version: revision.version,
                        contentHash: revision.contentHash, verifiedNeed }),
                    output: JSON.stringify({ purchaseRequestId: request.id, status: request.status }),
                    reasoning: 'Current ADMIN, exact immutable proposal, stock and canonical automatic need attested before atomic PR and receipt.'
                } });
            }
            if (!receipt) await tx.agentPurchaseCommandReceipt.create({ data: { key: input.idempotencyKey, requestHash, purchaseRequestId: request.id } });
            return { proposalId, version: revision.version, contentHash: revision.contentHash, snapshot, purchaseRequest: request };
        });
        } catch (error) {
            if (checkedApprover && error instanceof HttpError &&
                (error.code === AI_LN_DUPLICATE_NEED || error.code === AI_LN_STALE_SOURCE)) {
                // The rejected serializable command rolled back. The separate,
                // bounded denial audit MUST survive without creating a receipt.
                await this.transaction(tx => tx.agentLog.create({ data: {
                    action: 'AI_LN_APPROVED_PROPOSAL_PR_HELD',
                    result: 'SKIPPED', fallback_used: false,
                    createdBy: checkedApprover!,
                    reference_type: 'AgentPurchaseProposal', reference_id: proposalId,
                    input: JSON.stringify({ proposalId, version: input.version,
                        contentHash: input.contentHash, actorId: checkedApprover }),
                    output: JSON.stringify({ code: error.code, purchaseRequestCreated: false,
                        nextAction: 'ADMIN_REVIEW_EXISTING_NEED_OR_SOURCE' }),
                    reasoning: 'Distinct proposal ID cannot bypass Backend canonical shortage or stale source guard.'
                } }));
            }
            throw error;
        }
    }
}

export const purchaseProposalService = new PurchaseProposalService();
