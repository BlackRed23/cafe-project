'use strict';
// Backend-only focused contract. No database connection, no schema mutations,
// supplier dispatch, payment, PR/PO or approval. Fixtures are not attestations.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { Prisma } = require('@prisma/client');
const { createHash } = require('node:crypto');

const mod = { exports: {} };
const file = path.join(__dirname, '../src/modules/supplier/supplier-eligibility.read.ts');
const js = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
    esModuleInterop: true
} }).outputText;
class HttpError extends Error {
    constructor(statusCode, message) { super(message); this.statusCode = statusCode; }
}
vm.runInNewContext(js, { module: mod, exports: mod.exports, Date, JSON, Math,
    Number, String, Buffer, Set, RegExp, Promise,
    require(name) {
        if (name === 'node:crypto') return { createHash };
        if (name === '@cafe-project/database') return { Prisma, prisma: Object.freeze({}) };
        if (name === '../../common/http-error') return { HttpError };
        throw new Error('Unexpected module: ' + name);
    }
}, { filename: file });
const { projectSupplierSourcingRow, readIngredientSupplierEligibility } = mod.exports;

const d = value => new Prisma.Decimal(value);
const when = new Date('2026-11-21T13:00:00.000Z');
const link = overrides => ({
    supplierId: 'supplier-a',
    supplier: { name: 'Fixture supplier (no real verification)', status: 'ACTIVE', deletedAt: null },
    purchaseUnit: 'bottle', conversionQuantity: d('1000.000'),
    conversionTargetUnit: 'ml', pricePerBaseUnit: d('0.0500'),
    minOrderQuantity: 2, leadTimeDays: 3,
    isPreferred: true, updatedAt: when,
    ...overrides
});
function dbFixture(records = [link()], ingredient = {}) {
    const audit = { reads: [], transactions: 0, options: null };
    const tx = {
        ingredient: { findFirst: async input => {
            audit.reads.push('ingredient');
            assert.equal(input.where.id, 'milk');
            assert.equal(input.where.isActive, true);
            return ingredient === null ? null : { id: 'milk', baseUnit: 'ml',
                minThreshold: d('5000.000'), rowVersion: 12, movementCursor: 34n, ...ingredient };
        } },
        supplierIngredient: { findMany: async input => {
            audit.reads.push('supplierIngredient');
            assert.equal(input.where.ingredientId, 'milk');
            assert.equal(input.take, 251);
            return records;
        } }
    };
    return { audit, db: { $transaction: async (work, options) => {
        audit.transactions++;
        audit.options = options;
        return work(tx);
    } } };
}

test('ACTIVE catalog linkage is ELIGIBLE for draft, but supplier capacity stays UNKNOWN', () => {
    const result = projectSupplierSourcingRow(link(), 'ml');
    assert.equal(result.catalogEligibility, 'ELIGIBLE');
    assert.equal(result.draftProposalEligible, true);
    assert.equal(result.availabilityStatus, 'UNKNOWN');
    assert.equal(result.availabilitySource, 'NO_SUPPLIER_AVAILABILITY_EVIDENCE');
    assert.equal(result.supplierExternallyVerified, false);
    assert.equal(result.availableQuantityConfirmedBase, null);
    assert.equal(result.purchaseExecutionAuthorized, false);
    assert.equal(result.terms.conversionQuantityBase, '1000');
    assert.equal(result.terms.minOrderQuantityPacks, 2);
    assert.equal(result.terms.leadTimeDaysEstimate, 3);
    assert.equal(result.terms.priceStatus, 'CATALOG_REFERENCE_NOT_OFFER');
    assert.ok(result.holdCodes.includes('SUPPLIER_CAPACITY_UNVERIFIED'));
});

test('INACTIVE supplier and invalid conversion are INELIGIBLE; neither proves supplier stock UNAVAILABLE', () => {
    for (const row of [
        link({ supplier: { name: 'x', status: 'INACTIVE', deletedAt: null } }),
        link({ conversionTargetUnit: 'g' }),
        link({ minOrderQuantity: 0 }),
        link({ pricePerBaseUnit: d('-1') }),
        link({ supplier: { name: 'x', status: 'ACTIVE', deletedAt: when } })
    ]) {
        const r = projectSupplierSourcingRow(row, 'ml');
        assert.equal(r.catalogEligibility, 'INELIGIBLE');
        assert.equal(r.availabilityStatus, 'UNKNOWN');
        assert.equal(r.draftProposalEligible, false);
        assert.equal(r.purchaseExecutionAuthorized, false);
        assert.ok(r.catalogEligibilityReasons.length > 0);
    }
});

test('READ transaction outputs exact source versions, policy UNKNOWN and no procurement authority', async () => {
    const { db, audit } = dbFixture([link()]);
    const result = await readIngredientSupplierEligibility('milk', db);
    assert.deepEqual(audit.reads, ['ingredient', 'supplierIngredient']);
    assert.equal(audit.transactions, 1);
    assert.equal(audit.options.isolationLevel, Prisma.TransactionIsolationLevel.RepeatableRead);
    assert.equal(result.stockSource.rowVersion, 12);
    assert.equal(result.stockSource.movementCursor, '34');
    assert.equal(result.stockSource.thresholdBase, '5000');
    assert.equal(result.reorderPolicy.safetyStockBase, null);
    assert.equal(result.reorderPolicy.safetyStockApproved, false);
    assert.equal(result.reorderPolicy.forecastApproved, false);
    assert.equal(result.reorderPolicy.reorderQuantityComputed, false);
    assert.equal(result.reorderPolicy.disposition, 'REVIEW_ONLY');
    assert.equal(result.writesPerformed, false);
    assert.equal(result.noSupplierMessages, true);
    assert.equal(result.noPurchaseRequestOrOrderCreated, true);
    assert.match(result.catalogDigest, /^[a-f0-9]{64}$/);
});

test('No linked supplier is no procurement capability, not synthetic confirmed availability', async () => {
    const { db } = dbFixture([]);
    const result = await readIngredientSupplierEligibility('milk', db);
    assert.equal(result.suppliers.length, 0);
    assert.equal(result.reorderPolicy.reorderQuantityComputed, false);
    assert.equal(result.writesPerformed, false);
});

test('Catalog over 250 rows fails closed rather than silently omitting sourcing choices', async () => {
    const { db } = dbFixture(Array.from({ length: 251 }, (_, i) =>
        link({ supplierId: 'supplier-' + i })));
    await assert.rejects(readIngredientSupplierEligibility('milk', db),
        error => error.statusCode === 409 && error.message === 'SUPPLIER_CATALOG_TRUNCATED');
});

test('Missing or disabled ingredient and invalid IDs fail without database mutations', async () => {
    const { db } = dbFixture([], null);
    await assert.rejects(readIngredientSupplierEligibility('milk', db),
        error => error.statusCode === 404 && error.message === 'INGREDIENT_UNAVAILABLE');
    for (const id of ['', '../../admin', 'space bad', 'x'.repeat(121)]) {
        await assert.rejects(readIngredientSupplierEligibility(id, db),
            error => error.statusCode === 400 && error.message === 'INVALID_INGREDIENT_ID');
    }
});

test('Same catalog stock version and terms yield same SHA provenance; changing terms changes SHA', async () => {
    const a = await readIngredientSupplierEligibility('milk', dbFixture([link()]).db);
    const b = await readIngredientSupplierEligibility('milk', dbFixture([link()]).db);
    const c = await readIngredientSupplierEligibility('milk', dbFixture([
        link({ minOrderQuantity: 4 })
    ]).db);
    const d = await readIngredientSupplierEligibility('milk',
        dbFixture([link()], { minThreshold: new Prisma.Decimal('5001') }).db);
    assert.equal(a.catalogDigest, b.catalogDigest);
    assert.notEqual(a.catalogDigest, c.catalogDigest);
    assert.notEqual(a.catalogDigest, d.catalogDigest);
    assert.equal(a.suppliers[0].availabilityStatus, 'UNKNOWN');
    assert.equal(c.suppliers[0].availabilityStatus, 'UNKNOWN');
});
