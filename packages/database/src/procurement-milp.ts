import GLPK, { type LP } from 'glpk.js';
import { z } from 'zod';

// Pure optimization leaf. The caller must acquire and attest these values from
// Backend, not from an LLM or a catalog-only reference. Quantities use one
// consistent integer scale per item (e.g. 1000 per base unit); money uses
// integer hundredths of VND, including order-level conditions.
const id = z.string().min(1).max(150);
const amount = z.number().int().min(0).max(1e13);
const date = z.iso.datetime();
const itemSchema = z.strictObject({
    itemId: id, minimumBase: amount, maximumBase: amount,
    latestDeliveryAt: date, minimumShelfLifeDays: z.number().int().min(1).max(3650)
});
const supplierSchema = z.strictObject({
    supplierId: id, shippingFee: amount.nullable(), minimumOrderValue: amount.nullable(),
    // null is UNCONFIRMED, NEVER is explicitly no waiver.
    freeShipping: z.union([amount, z.literal('NEVER'), z.null()]),
    paymentTerms: z.string().max(500).nullable()
});
const offerSchema = z.strictObject({
    offerId: id, itemId: id, supplierId: id, basePerPack: amount.positive(),
    pricePerPack: amount.positive(), minimumPacks: z.number().int().min(1).max(1e9),
    availablePacks: z.number().int().min(0).max(1e9),
    // Independently derived consumption/storage bound; never infer from MOQ.
    maximumUsablePacks: z.number().int().min(0).max(1e9),
    quoteValidUntil: date.nullable(), deliveryAt: date.nullable(),
    shelfLifeDays: z.number().int().min(1).max(3650).nullable()
});
export const procurementMilpInput = z.strictObject({
    asOf: date,
    items: z.array(itemSchema).min(1).max(100),
    suppliers: z.array(supplierSchema).max(150),
    offers: z.array(offerSchema).max(400)
});
export type ProcurementMilpInput = z.infer<typeof procurementMilpInput>;
type Problem = ProcurementMilpInput;
type Offer = Problem['offers'][number];
type Supplier = Problem['suppliers'][number];
type Line = { offerId: string; itemId: string; packs: number;
    baseQuantity: number; pricePerPack: number; subtotal: number };
type Group = { supplierId: string; paymentTerms: string | null; lines: Line[];
    subtotal: number; shipping: number; total: number };
type Exclusion = { offerId: string; reason: string };
export type ProcurementMilpResult = {
    status: 'OPTIMAL' | 'INFEASIBLE' | 'NOT_PROVEN' | 'INVALID_INPUT';
    reason: string | null;
    scope: 'CONFIRMED_ELIGIBLE_OFFERS_ONLY';
    excluded: Exclusion[];
    groups: Group[];
    totalCost: number | null;
    // No approval, purchasing, or downstream writes are authorized by a solve.
    requiresHumanApproval: true;
};
const unique = (keys: string[]) => new Set(keys).size === keys.length;
const limit = BigInt(Number.MAX_SAFE_INTEGER);
const integer = (n: number) => Number.isSafeInteger(n) && n >= 0;
const safe = (n: bigint) => n >= 0n && n <= limit;

export function solveProcurementMilp(input: unknown): ProcurementMilpResult {
    const excluded: Exclusion[] = [];
    const finish = (status: ProcurementMilpResult['status'], reason: string | null,
        groups: Group[] = [], totalCost: number | null = null): ProcurementMilpResult =>
        ({ status, reason, groups, totalCost, excluded, scope: 'CONFIRMED_ELIGIBLE_OFFERS_ONLY',
            requiresHumanApproval: true });
    const parsed = procurementMilpInput.safeParse(input);
    if (!parsed.success) return finish('INVALID_INPUT', 'INPUT_SCHEMA_INVALID');
    const p = parsed.data;
    const now = Date.parse(p.asOf);
    const items = new Map(p.items.map(item => [item.itemId, item]));
    const suppliers = new Map(p.suppliers.map(s => [s.supplierId, s]));
    if (items.size !== p.items.length || suppliers.size !== p.suppliers.length ||
        !unique(p.offers.map(o => o.offerId)) ||
        !unique(p.offers.map(o => JSON.stringify([o.itemId, o.supplierId]))) ||
        p.items.some(i => i.maximumBase < i.minimumBase ||
            (i.minimumBase > 0 && Date.parse(i.latestDeliveryAt) < now)) ||
        p.offers.some(o => !items.has(o.itemId) || !suppliers.has(o.supplierId)))
        return finish('INVALID_INPUT', 'DUPLICATE_OR_INCONSISTENT_INPUT');

    type Candidate = Offer & { upper: number; x: string; z: string };
    const candidates: Candidate[] = [];
    for (const offer of p.offers) {
        const item = items.get(offer.itemId)!;
        const supplier = suppliers.get(offer.supplierId)!;
        const upper = Math.min(offer.availablePacks, offer.maximumUsablePacks,
            Math.floor(item.maximumBase / offer.basePerPack));
        let reason: string | null = null;
        if (supplier.shippingFee === null || supplier.minimumOrderValue === null ||
            (supplier.shippingFee !== 0 && supplier.freeShipping === null))
            reason = 'ORDER_COST_UNCONFIRMED';
        else if (!offer.quoteValidUntil || Date.parse(offer.quoteValidUntil) <= now)
            reason = 'QUOTE_MISSING_OR_EXPIRED';
        else if (!offer.deliveryAt || Date.parse(offer.deliveryAt) < now ||
            Date.parse(offer.deliveryAt) > Date.parse(item.latestDeliveryAt))
            reason = 'DELIVERY_NOT_ELIGIBLE';
        else if (offer.shelfLifeDays === null || offer.shelfLifeDays < item.minimumShelfLifeDays)
            reason = 'SHELF_LIFE_NOT_ELIGIBLE';
        else if (upper < offer.minimumPacks || item.minimumBase === 0)
            reason = 'NO_NEED_OR_INSUFFICIENT_CAPACITY';
        if (reason) { excluded.push({ offerId: offer.offerId, reason }); continue; }
        candidates.push({ ...offer, upper, x: 'x' + candidates.length, z: 'z' + candidates.length });
    }
    if (p.items.every(i => i.minimumBase === 0)) return finish('OPTIMAL', null, [], 0);
    const positiveItems = p.items.filter(i => i.minimumBase > 0);
    if (positiveItems.some(i => !candidates.some(c => c.itemId === i.itemId)))
        return finish('INFEASIBLE', 'NO_ELIGIBLE_SUPPLY_FOR_REQUIRED_ITEM');
    const activeSuppliers = p.suppliers.filter(s => candidates.some(c => c.supplierId === s.supplierId));
    // Bound integer arithmetic before converting to the solver's double format.
    const totalUpper = candidates.reduce((sum, c) => sum + BigInt(c.upper) * BigInt(c.pricePerPack), 0n)
        + activeSuppliers.reduce((sum, s) => sum + BigInt(s.shippingFee!), 0n);
    if (!safe(totalUpper) || positiveItems.some(i => !safe(candidates.filter(c => c.itemId === i.itemId)
        .reduce((sum, c) => sum + BigInt(c.upper) * BigInt(c.basePerPack), 0n))))
        return finish('INVALID_INPUT', 'NUMERIC_RANGE_EXCEEDED');

    try {
        const glpk = GLPK();
        const lp: LP = { name: 'procurement', objective: { direction: glpk.GLP_MIN,
            name: 'landed_cost', vars: [] }, subjectTo: [], bounds: [], binaries: [], generals: [] };
        let n = 0;
        type Vars = LP['objective']['vars'];
        const constraint = (vars: Vars, type: number, lb = 0, ub = 0) =>
            lp.subjectTo.push({ name: 'c' + n++, vars, bnds: { type, lb, ub } });
        const term = (name: string, coef: number) => ({ name, coef });
        for (const c of candidates) {
            lp.generals!.push(c.x);
            lp.binaries!.push(c.z);
            lp.bounds!.push({ name: c.x, type: glpk.GLP_DB, lb: 0, ub: c.upper });
            lp.objective.vars.push(term(c.x, c.pricePerPack));
            constraint([term(c.x, 1), term(c.z, -c.upper)], glpk.GLP_UP, 0, 0);
            constraint([term(c.x, 1), term(c.z, -c.minimumPacks)], glpk.GLP_LO, 0);
        }
        for (const i of positiveItems) {
            constraint(candidates.filter(c => c.itemId === i.itemId).map(c => term(c.x, c.basePerPack)),
                i.minimumBase === i.maximumBase ? glpk.GLP_FX : glpk.GLP_DB, i.minimumBase, i.maximumBase);
        }
        activeSuppliers.forEach((s, index) => {
            const y = 'y' + index, f = 'f' + index;
            const lines = candidates.filter(c => c.supplierId === s.supplierId);
            const subtotal = lines.map(c => term(c.x, c.pricePerPack));
            lp.binaries!.push(y, f);
            lp.objective.vars.push(term(f, s.shippingFee!));
            for (const c of lines) constraint([term(c.z, 1), term(y, -1)], glpk.GLP_UP, 0, 0);
            constraint([term(y, 1), ...lines.map(c => term(c.z, -1))], glpk.GLP_UP, 0, 0);
            constraint([...subtotal, term(y, -s.minimumOrderValue!)], glpk.GLP_LO, 0);
            constraint([term(f, 1), term(y, -1)], glpk.GLP_UP, 0, 0);
            if (typeof s.freeShipping === 'number') {
                // f=0 for an active order requires the aggregate spend to reach the waiver threshold.
                constraint([...subtotal, term(y, -s.freeShipping), term(f, s.freeShipping)], glpk.GLP_LO, 0);
            } else if (s.shippingFee !== 0) {
                constraint([term(f, 1), term(y, -1)], glpk.GLP_FX, 0, 0);
            }
        });
        const solution = glpk.solve(lp, { tmlim: 5, mipgap: 0, msglev: glpk.GLP_MSG_OFF, presol: true }).result;
        if (solution.status === glpk.GLP_NOFEAS) return finish('INFEASIBLE', 'CONSTRAINTS_INFEASIBLE');
        if (solution.status !== glpk.GLP_OPT) return finish('NOT_PROVEN', 'OPTIMALITY_NOT_ESTABLISHED');

        // Independent verification: never trust rounded solver values or the
        // claimed objective without checking pack, capacity, quantity and costs.
        const bySupplier = new Map<string, Line[]>();
        const totals = new Map<string, number>();
        for (const c of candidates) {
            const raw = solution.vars[c.x];
            const packs = Math.round(raw);
            if (!integer(packs) || Math.abs(raw - packs) > 1e-6 || packs > c.upper ||
                (packs > 0 && packs < c.minimumPacks))
                return finish('NOT_PROVEN', 'SOLUTION_PACK_CONSTRAINT_FAILED');
            if (packs === 0) continue;
            const baseQuantity = packs * c.basePerPack, subtotal = packs * c.pricePerPack;
            const line = { offerId: c.offerId, itemId: c.itemId, packs, baseQuantity,
                pricePerPack: c.pricePerPack, subtotal };
            totals.set(c.itemId, (totals.get(c.itemId) ?? 0) + baseQuantity);
            const lines = bySupplier.get(c.supplierId) ?? [];
            lines.push(line);
            bySupplier.set(c.supplierId, lines);
        }
        if (p.items.some(i => (totals.get(i.itemId) ?? 0) < i.minimumBase ||
            (totals.get(i.itemId) ?? 0) > i.maximumBase))
            return finish('NOT_PROVEN', 'SOLUTION_DEMAND_CONSTRAINT_FAILED');
        const groups: Group[] = [];
        for (const [supplierId, lines] of bySupplier) {
            const s: Supplier = suppliers.get(supplierId)!;
            const subtotal = lines.reduce((sum, line) => sum + line.subtotal, 0);
            if (subtotal < s.minimumOrderValue!)
                return finish('NOT_PROVEN', 'SOLUTION_MINIMUM_ORDER_FAILED');
            const shipping = typeof s.freeShipping === 'number' && subtotal >= s.freeShipping
                ? 0 : s.shippingFee!;
            groups.push({ supplierId, paymentTerms: s.paymentTerms, lines, subtotal, shipping, total: subtotal + shipping });
        }
        const totalCost = groups.reduce((sum, group) => sum + group.total, 0);
        if (!integer(totalCost) || !Number.isFinite(solution.z) || Math.abs(solution.z - totalCost) > 0.01)
            return finish('NOT_PROVEN', 'SOLUTION_OBJECTIVE_CHECK_FAILED');
        return finish('OPTIMAL', null, groups, totalCost);
    } catch {
        return finish('NOT_PROVEN', 'SOLVER_FAILURE');
    }
}
