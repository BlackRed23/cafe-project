// Read-only PostgreSQL demand backtest for AI02/03/04/12.
// This compares deterministic *forecast baselines*, not purchase outcomes,
// not a trained Agent vs. a human, and never claims superiority.
// Runs only through an explicitly confirmed test-owned cafedb proxy.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
require('dotenv').config({ path: 'apps/api/.env', quiet: true });
assert.equal(process.env.BACKTEST_CAFEDB_CONFIRMED, 'YES');
const dbUrl = new URL(process.env.DATABASE_URL);
assert.equal(dbUrl.pathname, '/cafedb');
dbUrl.hostname = '127.0.0.1'; dbUrl.port = process.env.BACKTEST_DB_PORT || '15432';
process.env.DATABASE_URL = dbUrl.toString();
process.env.NODE_ENV = 'test';
const { PrismaClient } = require('@prisma/client');
const { completedBusinessDayWindow, readDemandForecast } = require('@cafe-project/database');
const db = new PrismaClient({ datasources: { db: { url: dbUrl.toString() } } });
const folder = 'D:/KLTN/cafe-project-artifacts/reports/agent';
fs.mkdirSync(folder, { recursive: true });
const runId = 'ai-demand-backtest-' + randomUUID(), path = folder + '/' + runId + '.json';
const MAX_SUBJECTS_PER_KIND = 500;
const output = { runId, startedAt: new Date().toISOString(),
    database: 'cafedb', mode: 'REAL_POSTGRES_READ_ONLY_OFFLINE_LEDGER_BACKTEST',
    caseIds: ['AI02','AI03','AI04','AI12'], verdict: 'NOT_RUN',
    timezone: 'Asia/Ho_Chi_Minh', comparisons: [], approvedBusinessPolicy: false, humanBenchmarkAvailable: false,
    graphModelPredictionAvailable: false, noPredictionSuperiorityAsserted: true };
const json = x => JSON.stringify(x, (_key, value) =>
    typeof value === 'bigint' ? String(value) : value, 2);
async function main() {
    try {
        const at = new Date();
        const window = completedBusinessDayWindow(at);
        output.cutoffAt = window.windowEnd.toISOString();
        output.historyFrom = window.windowStart.toISOString();
        await db.$transaction(async tx => {
            await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
            const [identity] = await tx.$queryRawUnsafe("SELECT current_database() AS name, current_setting('transaction_read_only') AS read_only");
            assert.equal(identity.name, 'cafedb');
            assert.equal(identity.read_only, 'on');
            output.transactionReadOnly = true;
            const counts = () => Promise.all([
                tx.inventoryTransaction.count(), tx.purchaseRequest.count(),
                tx.purchaseOrder.count(), tx.agentPurchaseCommandReceipt.count()
            ]);
            const before = await counts();
            const [ingredients, products] = await Promise.all([
                tx.ingredient.findMany({ where: { isActive: true, deletedAt: null },
                    select: { id: true, sku: true, baseUnit: true }, orderBy: { id: 'asc' },
                    take: MAX_SUBJECTS_PER_KIND + 1 }),
                tx.product.findMany({ where: { isActive: true, deletedAt: null, requiresRecipe: false,
                    inventory: { isNot: null } }, select: { id: true, sku: true, inventory: { select: { unit: true } } },
                    orderBy: { id: 'asc' }, take: MAX_SUBJECTS_PER_KIND + 1 })
            ]);
            output.ingredientSeries = Math.min(ingredients.length, MAX_SUBJECTS_PER_KIND);
            output.productSeries = Math.min(products.length, MAX_SUBJECTS_PER_KIND);
            output.subjectLimitReached = ingredients.length > MAX_SUBJECTS_PER_KIND || products.length > MAX_SUBJECTS_PER_KIND;
            for (const subject of [
                ...ingredients.slice(0, MAX_SUBJECTS_PER_KIND).map(row => ({ itemType: 'INGREDIENT', id: row.id, sku: row.sku, unit: row.baseUnit })),
                ...products.slice(0, MAX_SUBJECTS_PER_KIND).map(row => ({ itemType: 'PRODUCT', id: row.id, sku: row.sku, unit: row.inventory.unit }))
            ]) {
                const forecast = await readDemandForecast(tx, subject.itemType, subject.id, at);
                output.comparisons.push({ ...subject, forecast, agentPredictionEvaluated: false,
                    humanPerformanceEvaluated: false });
            }
            output.beforeAfterCountsIdentical = json(before) === json(await counts());
            assert.equal(output.beforeAfterCountsIdentical, true);
            output.countComparisonScope = 'SAME_READ_ONLY_SNAPSHOT';
        }, { isolationLevel: 'RepeatableRead', timeout: 90000 });
        const forecasts = output.comparisons.map(row => row.forecast);
        output.eligibleSeries = forecasts.filter(f => f.validationStatus === 'VALIDATED_ON_OBSERVED_USAGE').length;
        output.sparseSeries = forecasts.filter(f => f.validationStatus === 'INSUFFICIENT_DATA').length;
        output.observedMovements30d = forecasts.reduce((n, f) => n + f.observedMovements30d, 0);
        output.truncated = output.subjectLimitReached || forecasts.some(f => f.validationStatus === 'HISTORY_TRUNCATED');
        output.unverifiedSeries = forecasts.filter(f => f.validationStatus === 'HISTORY_UNVERIFIED').length;
        output.anomalySeries = forecasts.filter(f => f.validationStatus === 'ANOMALY_REVIEW_REQUIRED').length;
        output.verdict = output.truncated ? 'PARTIAL_LEDGER_LIMIT_REACHED' :
            output.unverifiedSeries || output.anomalySeries ? 'PARTIAL_HISTORY_REVIEW_REQUIRED' :
            output.eligibleSeries ? 'BACKEND_PASS_BASELINE_BACKTEST_ONLY' :
                'BACKEND_PASS_READONLY_INSUFFICIENT_HISTORY';
        output.summary = output.eligibleSeries
            ? 'Common rolling one-day origins compare SMA7/14/30 for verified physical usage; selection metrics are not independent final-test metrics. No Agent/human or procurement superiority claim.'
            : 'Insufficient verified daily usage for model selection; null metrics/rates are not zero demand. No Agent/human or procurement superiority claim.';
    } catch (error) {
        output.verdict = 'FAIL'; output.error = String(error.stack || error).slice(0, 1300);
        process.exitCode = 1;
    } finally {
        await db.$disconnect();
        output.finishedAt = new Date().toISOString();
        fs.writeFileSync(path, json(output), 'utf8');
        console.log(json({ path, runId, verdict: output.verdict,
            observedMovements30d: output.observedMovements30d,
            ingredientSeries: output.ingredientSeries, productSeries: output.productSeries,
            eligibleSeries: output.eligibleSeries, sparseSeries: output.sparseSeries,
            error: output.error?.slice(0, 400) }));
    }
}
main().catch(error => { console.error(error); process.exitCode = 2; });
