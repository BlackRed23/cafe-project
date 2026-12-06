export type SimulationItem = { productId: string; quantity: number };
export type SimulationDay = { date: string; items: SimulationItem[] };
export type SimulationPreviewDay = SimulationDay & { plannedProductIds: string[] };
export type AllocationRequest =
    | { items: SimulationItem[] }
    | { productCount: number; minQuantity: number; maxQuantity: number };
export type SaleCandidate = {
    productId: string;
    needs: Array<{ key: string; perUnit: number }>;
};
export type AllocationSummary = {
    productId: string;
    requestedQuantity: number;
    allocatedQuantity: number;
    initiallySellable: boolean;
};

// Reserve conservatively at the ledger's precision, including fractional BOM
// consumption. The Apply transaction still checks all live balances and lots.
const SCALE = 1000;
const charge = (perUnit: number, quantity: number) =>
    Math.ceil(perUnit * quantity * SCALE - 1e-8);
const validConsumption = (candidate: SaleCandidate, quantity: number) =>
    candidate.needs.every(need => Math.round(need.perUnit * quantity * SCALE) > 0);

const shuffle = <T>(items: T[], random: () => number): T[] => {
    const copy = [...items];
    for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [copy[i], copy[j]] = [copy[j]!, copy[i]!];
    }
    return copy;
};

type Slot = { day: number; productId: string; limit: number; quantity: number };

/**
 * Plan the entire horizon before spending a single stock budget.
 * Give randomly ordered days a first opportunity to sell, then distribute
 * remaining units. Days with zero sales remain in the returned timeline.
 * All products share the same ingredient budgets.
 */
export function allocateSimulation(
    dates: string[],
    candidates: SaleCandidate[],
    stock: ReadonlyMap<string, number>,
    request: AllocationRequest,
    random: () => number = Math.random
): { days: SimulationPreviewDay[]; allocations: AllocationSummary[] } {
    const days: SimulationPreviewDay[] = dates.map(date => ({ date, items: [], plannedProductIds: [] }));
    const remaining = new Map([...stock].map(([key, value]) =>
        [key, Math.max(0, Math.round(value * SCALE))]));
    const byId = new Map(candidates.map(candidate => [candidate.productId, candidate]));
    const initiallySellable = new Set(candidates.filter(candidate => candidate.needs.length > 0 &&
        candidate.needs.every(need => charge(need.perUnit, 1) <= (remaining.get(need.key) ?? 0)) &&
        validConsumption(candidate, 1)).map(candidate => candidate.productId));
    const requested = new Map<string, number>();
    const allocated = new Map<string, number>();
    const slots: Slot[] = [];

    if ('items' in request) {
        for (const item of request.items) {
            requested.set(item.productId, item.quantity);
            for (let day = 0; day < dates.length; day++) {
                slots.push({ day, productId: item.productId, limit: item.quantity, quantity: 0 });
            }
        }
    } else {
        // Keep the requested number of distinct products in the daily plan.
        // Prioritize products with usable stock; fill remaining target slots
        // from the catalog, without pretending unavailable stock can be sold.
        const sellable = candidates.filter(candidate => initiallySellable.has(candidate.productId));
        const unavailable = candidates.filter(candidate => !initiallySellable.has(candidate.productId));
        for (let day = 0; day < dates.length; day++) {
            const selected = [...shuffle(sellable, random), ...shuffle(unavailable, random)].slice(0, request.productCount);
            for (const candidate of selected) {
                const limit = request.minQuantity + Math.floor(random() * (request.maxQuantity - request.minQuantity + 1));
                slots.push({ day, productId: candidate.productId, limit, quantity: 0 });
                requested.set(candidate.productId, (requested.get(candidate.productId) ?? 0) + limit);
            }
        }
    }

    const availableTarget = (slot: Slot) =>
        Math.min(slot.limit - slot.quantity,
            (requested.get(slot.productId) ?? 0) - (allocated.get(slot.productId) ?? 0));

    // Find the greatest safe increase without looping over every unit of stock.
    const capacity = (slot: Slot, candidate: SaleCandidate, limit: number): number => {
        let low = 0;
        let high = Math.max(0, Math.min(availableTarget(slot), limit));
        while (low < high) {
            const mid = Math.floor((low + high + 1) / 2);
            const fits = candidate.needs.every(need =>
                charge(need.perUnit, slot.quantity + mid) - charge(need.perUnit, slot.quantity)
                    <= (remaining.get(need.key) ?? 0));
            if (fits) low = mid;
            else high = mid - 1;
        }
        return low;
    };
    const allocate = (slot: Slot, limit: number, exact = false) => {
        const candidate = byId.get(slot.productId);
        if (!candidate?.needs.length) return;
        const quantity = capacity(slot, candidate, limit);
        if (quantity <= 0 || (exact && quantity !== limit) ||
            !validConsumption(candidate, slot.quantity + quantity)) return;
        for (const need of candidate.needs) {
            const cost = charge(need.perUnit, slot.quantity + quantity) - charge(need.perUnit, slot.quantity);
            remaining.set(need.key, (remaining.get(need.key) ?? 0) - cost);
        }
        slot.quantity += quantity;
        allocated.set(slot.productId, (allocated.get(slot.productId) ?? 0) + quantity);
    };

    // Seed distinct randomly selected days first: two available units over
    // three days occupy two days, never both on the earliest date.
    const ordered = shuffle(slots, random);
    for (const slot of ordered) {
        const candidate = byId.get(slot.productId);
        if (!candidate?.needs.length) continue;
        const minimum = Math.max(1, ...candidate.needs.map(need => Math.ceil(0.5 / (need.perUnit * SCALE))));
        allocate(slot, minimum, true);
    }
    const byProduct = new Map<string, Slot[]>();
    for (const slot of ordered) {
        const group = byProduct.get(slot.productId) ?? [];
        group.push(slot);
        byProduct.set(slot.productId, group);
    }
    // Spread the rest across the horizon with randomized shares. The second
    // pass uses any budget still available after capped/rounded allocations.
    for (const group of byProduct.values()) {
        for (const [index, slot] of group.entries()) {
            const left = (requested.get(slot.productId) ?? 0) - (allocated.get(slot.productId) ?? 0);
            const share = Math.ceil(left / (group.length - index));
            if (share > 0) allocate(slot, 1 + Math.floor(random() * Math.min(left, share * 2)));
        }
        for (const slot of group) allocate(slot, availableTarget(slot));
    }
    for (const slot of slots) {
        days[slot.day]!.plannedProductIds.push(slot.productId);
        if (slot.quantity > 0) days[slot.day]!.items.push({ productId: slot.productId, quantity: slot.quantity });
    }
    return {
        days,
        allocations: [...requested].map(([productId, requestedQuantity]) =>
            ({ productId, requestedQuantity, allocatedQuantity: allocated.get(productId) ?? 0,
                initiallySellable: initiallySellable.has(productId) }))
    };
}
