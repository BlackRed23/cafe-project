import { createHash } from 'node:crypto';
import type { ScanItemKind } from '@cafe-project/types';

export type ItemFingerprintInput = {
    policyVersion: string;
    itemType: ScanItemKind;
    itemId: string;
    physical: string;
    reserved: string;
    available: string;
    threshold: string;
    rowVersion: number | null;
    movementCursor: string | null;
    /** Nearest non-expired batch expiration date (YYYY-MM-DD) or null */
    nearestExpiryDate: string | null;
    /** Current business date (YYYY-MM-DD) so expiry proximity rolls over daily */
    asOfDate: string;
    openPrIds: string[];
    openPoIds: string[];
    suppliers: Array<{
        supplierId: string;
        updatedAt: string;
        price: string;
        moq: number;
        conversion: string;
        leadTimeDays: number;
        quoteValid: boolean;
    }>;
};

/**
 * Pure deterministic SHA-256 fingerprint of an item's inventory, demand,
 * expiry-bucket, and active supplier/quote state.
 */
export function computeItemFingerprint(input: ItemFingerprintInput): string {
    const normalized = {
        policyVersion: input.policyVersion,
        itemType: input.itemType,
        itemId: input.itemId,
        physical: input.physical,
        reserved: input.reserved,
        available: input.available,
        threshold: input.threshold,
        rowVersion: input.rowVersion,
        movementCursor: input.movementCursor,
        nearestExpiryDate: input.nearestExpiryDate,
        asOfDate: input.asOfDate,
        openPrIds: [...input.openPrIds].sort(),
        openPoIds: [...input.openPoIds].sort(),
        suppliers: [...input.suppliers].sort((a, b) => a.supplierId.localeCompare(b.supplierId)),
    };
    return createHash('sha256').update(JSON.stringify(normalized)).digest('hex');
}
