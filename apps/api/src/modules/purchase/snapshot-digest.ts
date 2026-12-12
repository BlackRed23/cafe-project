import { createHash } from 'node:crypto';

/**
 * Recursively canonicalize a value so object key order is deterministic.
 */
function canonicalize(value: unknown): unknown {
    if (value === null || value === undefined) return null;
    if (value instanceof Date) return value.toISOString();
    if (typeof value === 'bigint') return value.toString();
    if (Array.isArray(value)) return value.map(canonicalize);
    if (typeof value === 'object') {
        const obj = value as Record<string, unknown>;
        if (typeof (obj as { toJSON?: unknown }).toJSON === 'function') {
            return canonicalize((obj as { toJSON: () => unknown }).toJSON());
        }
        const sorted: Record<string, unknown> = {};
        for (const key of Object.keys(obj).sort()) {
            const v = obj[key];
            if (v !== undefined) sorted[key] = canonicalize(v);
        }
        return sorted;
    }
    return value;
}

/**
 * Pure deterministic SHA-256 digest of a procurement snapshot.
 * Keys are sorted recursively before hashing.
 */
export function computeSnapshotDigest(snapshot: unknown): string {
    return createHash('sha256')
        .update(JSON.stringify(canonicalize(snapshot)))
        .digest('hex');
}

export type CommitIdempotencyLine = {
    itemId: string;
    qty: number;
    supplierId: string;
    unitPrice: string;
};

/**
 * Pure deterministic SHA-256 hash of PR commit lines for idempotency payload verification.
 */
export function computeCommitRequestHash(supplierId: string, lines: CommitIdempotencyLine[]): string {
    const normalized = [...lines]
        .map(line => {
            const qtyNum = Number(line.qty);
            const priceNum = Number(line.unitPrice);
            return {
                itemId: line.itemId,
                qty: Number.isFinite(qtyNum) ? qtyNum.toFixed(3) : String(line.qty),
                supplierId,
                unitPrice: Number.isFinite(priceNum) ? priceNum.toFixed(3) : String(line.unitPrice),
            };
        })
        .sort((a, b) => a.itemId.localeCompare(b.itemId));
    return createHash('sha256')
        .update(JSON.stringify(canonicalize({ supplierId, lines: normalized })))
        .digest('hex');
}
