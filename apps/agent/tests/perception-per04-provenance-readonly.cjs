'use strict';
/**
 * PER-04 historical provenance — READ-ONLY opt-in.
 *
 * Uses an owned localhost HTTP GET route with the real ADMIN JWT middleware
 * and the unchanged production ingredientLotService.trace implementation.
 * Reconciles all four original lot identities, immutable receipt ledgers,
 * status transitions as-of the archived Graph observation, and eligible FEFO
 * order. No API mutation, business SQL write, graph run, checkpoint write,
 * fixture creation, or removal of historical data occurs here.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const { randomUUID } = require('node:crypto');
const { execFileSync } = require('node:child_process');
require('dotenv').config({ path: 'apps/api/.env', quiet: true });

const historicalRunId = 'per-c79c8a8d-3a8a-4d57-ad2f-ea9e15873e17';
const ingredientId = 'cmwngawii000d73rkurx3zif4';
const expectedLotIds = Object.freeze([
    'cmwngawsh000n73rkbegtblvq', // expired 3g
    'cmwngawp7000j73rkw21mftf0', // early eligible 1g
    'cmwngawlg000f73rko0ov37j1', // later eligible 5g
    'cmwngawvz000r73rkv6k3cpaj'  // later RECALL after original QUARANTINE
]);
const originalReportFile =
    'D:/KLTN/cafe-project-artifacts/reports/agent/perception/' +
    historicalRunId + '/business-e2e.json';
const runId = 'per04-provenance-' + randomUUID();
const reportFile =
    'D:/KLTN/cafe-project-artifacts/reports/agent/perception/' +
    runId + '-readonly.json';
const evidence = {
    runId, historicalRunId, historicalReportFile: originalReportFile,
    historicalIngredientId: ingredientId,
    startedAt: new Date().toISOString(), status: 'NOT_RUN',
    assertions: {}, http: [], lots: [], graph: {}, baseline: {}, after: {},
    limitations: ['No FEFO physical deduction is asserted: historical PER04 has only IMPORT ledger, not CONSUME.'],
    safeguards: {
        onlyAuthenticatedGet: true, noBusinessApiWrites: true, noBusinessSqlWrites: true,
        noGraphExecution: true, noCheckpointMutation: true, noHistoricalEvidenceEdits: true
    },
    proxy: {}, cleanup: {}
};
const save = () => {
    fs.mkdirSync('D:/KLTN/cafe-project-artifacts/reports/agent/perception',
        { recursive: true });
    fs.writeFileSync(reportFile, JSON.stringify(evidence, (_key, value) =>
        typeof value === 'bigint' ? value.toString() : value, 2));
};
const docker = (args, timeout = 20000) =>
    execFileSync('docker', args, {
        encoding: 'utf8', timeout, windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe']
    }).trim();
const listen = server => new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
});
const close = server => !server ? Promise.resolve() : new Promise(resolve => {
    server.close(() => resolve());
    server.closeAllConnections?.();
});
async function freePort() {
    const server = net.createServer();
    const port = await listen(server);
    await close(server);
    return port;
}
async function ready(port) {
    for (let i = 0; i < 35; i++) {
        try {
            await new Promise((resolve, reject) => {
                const s = net.connect(port, '127.0.0.1');
                s.once('connect', () => { s.end(); resolve(); });
                s.once('error', reject);
                s.setTimeout(600, () => s.destroy(Error('PROXY_SOCKET_TIMEOUT')));
            });
            return true;
        } catch { await new Promise(resolve => setTimeout(resolve, 180)); }
    }
    return false;
}
function serializedQuantity(value) {
    return String(value).replace(/(?:\.0+|(?<=\..*?)0+)$/, '');
}
function normalizeQty(value) {
    // Prisma Decimal/JSON number conversion; exact three-decimal domain.
    const s = String(value);
    assert.match(s, /^(0|[1-9]\d*)(?:\.\d{1,3})?$/);
    const [whole, part = ''] = s.split('.');
    return (BigInt(whole) * 1000n + BigInt(part.padEnd(3, '0'))).toString();
}
function sameQty(a, b) { return normalizeQty(a) === normalizeQty(b); }
const iso = value => value instanceof Date ? value.toISOString() :
    value == null ? null : new Date(value).toISOString();
function snapshot(ingredient, lots, transactions, events) {
    return {
        ingredient: {
            id: ingredient.id, sku: ingredient.sku, isActive: ingredient.isActive,
            deletedAt: iso(ingredient.deletedAt),
            quantity: ingredient.quantity.toString(), reserved: ingredient.reserved.toString(),
            rowVersion: ingredient.rowVersion,
            movementCursor: ingredient.movementCursor.toString()
        },
        lots: lots.map(b => ({
            id: b.id, ingredientId: b.ingredientId, batchCode: b.batchCode,
            quantityRemaining: b.quantityRemaining.toString(),
            qualityStatus: b.qualityStatus, expirationDate: iso(b.expirationDate)
        })).sort((a, b) => a.id.localeCompare(b.id)),
        imports: transactions.map(t => ({
            id: t.id, ingredientId: t.ingredientId, batchId: t.batchId,
            type: t.type, quantity: t.quantity.toString(), createdAt: iso(t.createdAt)
        })).sort((a, b) => a.id.localeCompare(b.id)),
        events: events.map(e => ({
            id: e.id, batchId: e.batchId, action: e.action,
            previousStatus: e.previousStatus, newStatus: e.newStatus,
            createdAt: iso(e.createdAt)
        })).sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    };
}
async function main() {
    let db, proxyId, proxyStarted = false, appServer;
    const proxyName = 'cafe-per04-readonly-' + randomUUID().slice(0, 9);
    try {
        if (process.env.PER04_PROVENANCE_READONLY_CONFIRMED !== 'YES')
            throw Error('BLOCKED_ENVIRONMENT: PER04_PROVENANCE_READONLY_CONFIRMED=YES required');
        assert.ok(fs.existsSync(originalReportFile), 'BLOCKED_ENVIRONMENT: old raw absent');
        const old = JSON.parse(fs.readFileSync(originalReportFile, 'utf8'));
        assert.equal(old.runId, historicalRunId);
        const case04 = old.cases?.find(c => c.id === 'PER-04');
        const archivedGraph = old.graphAudits?.find(g => g.case === 'PER-04');
        assert.ok(case04?.evidence && archivedGraph, 'BLOCKED_ENVIRONMENT: original PER04 graph missing');
        assert.equal(case04.evidence.ingredientId, ingredientId);
        assert.equal(archivedGraph.ingredientId, ingredientId);
        assert.equal(case04.evidence.graphId, archivedGraph.graphId);
        assert.equal(archivedGraph.graphStatus, 'HELD_POLICY');
        assert.equal(archivedGraph.resultSource, 'LANGGRAPH_STATEGRAPH');
        assert.equal(archivedGraph.checkpointDurable, true);
        assert.equal(archivedGraph.backendRiskReached, true);
        assert.equal(archivedGraph.unchangedBusinessSnapshot, true);
        assert.ok(archivedGraph.graphTrace.some(e => e.node === 'perception_collection' &&
            e.status === 'LOT_AWARE_READ_VERIFIED'));
        assert.ok(archivedGraph.graphTrace.some(e => e.node === 'backend_demand_risk' &&
            e.code === 'EXPIRED_STOCK_PRESENT'));
        assert.ok(archivedGraph.graphTrace.some(e => e.node === 'backend_demand_risk' &&
            e.code === 'NON_AVAILABLE_LOT_PRESENT'));
        assert.ok(archivedGraph.graphTrace.some(e => e.node === 'backend_demand_risk' &&
            e.status === 'POLICY_HOLD'));
        const historical = archivedGraph.perception?.find(p => p.ingredientId === ingredientId);
        assert.ok(historical?.lotBreakdown?.length === 4, 'BLOCKED_ENVIRONMENT: historical lot observation absent');
        const at = Date.parse(historical.sourceReadAt);
        assert.ok(Number.isFinite(at));
        assert.deepEqual([...historical.lotBreakdown.map(l => l.id)].sort(),
            [...expectedLotIds].sort(), 'Original 4 lot IDs differ');
        evidence.graph = { graphId: archivedGraph.graphId,
            agentLogId: archivedGraph.agentLogId, sourceReadAt: historical.sourceReadAt,
            status: archivedGraph.graphStatus, persistedCheckpointAtOriginalRun: true,
            historicalTrace: archivedGraph.graphTrace,
            backendRiskReached: true, registeredReads: archivedGraph.registeredBackendReads,
            historicalPerception: historical };

        const uri = new URL(process.env.DATABASE_URL ?? '');
        if (uri.pathname !== '/cafedb') throw Error('BLOCKED_ENVIRONMENT: cafedb only');
        assert.equal(docker(['inspect', 'cafe_postgres', '--format', '{{.State.Running}}']),
            'true', 'BLOCKED_ENVIRONMENT: cafe_postgres offline');
        docker(['image', 'inspect', 'cafe-agent:local', '--format', '{{.Id}}']);
        const networks = JSON.parse(docker([
            'inspect', 'cafe_postgres', '--format', '{{json .NetworkSettings.Networks}}'
        ]));
        const pgIp = networks.bridge?.IPAddress;
        if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(pgIp ?? ''))
            throw Error('BLOCKED_ENVIRONMENT: Docker bridge unknown');
        const port = await freePort();
        const insidePort = 25000 + Math.floor(Math.random() * 20000);
        const proxySource = [
            'const net=require("node:net");',
            'net.createServer(c=>{const u=net.connect(5432,process.env.READONLY_PG_IP);',
            'c.on("error",()=>u.destroy());u.on("error",()=>c.destroy());',
            'c.pipe(u);u.pipe(c);}).listen(Number(process.env.READONLY_PG_LISTEN),"0.0.0.0");'
        ].join('');
        proxyId = docker(['run', '--rm', '-d', '--name', proxyName,
            '--label', 'perception.readonly-owner=' + runId, '--network', 'bridge',
            '-p', '127.0.0.1:' + port + ':' + insidePort,
            '-e', 'READONLY_PG_IP=' + pgIp,
            '-e', 'READONLY_PG_LISTEN=' + insidePort,
            '--entrypoint', 'node', 'cafe-agent:local', '-e', proxySource], 30000);
        proxyStarted = true;
        evidence.proxy = { name: proxyName, port, createdByThisRun: true,
            noDatabaseWrites: true, removed: false };
        if (!await ready(port)) throw Error('BLOCKED_ENVIRONMENT: DB socket proxy unavailable');
        uri.hostname = '127.0.0.1'; uri.port = String(port);
        process.env.DATABASE_URL = uri.toString();
        require('ts-node').register({ project: 'apps/api/tsconfig.json', transpileOnly: true });
        const { prisma, UserRole } = require('@cafe-project/database');
        db = prisma;
        let cluster;
        for (let n = 0; n < 12; n++) {
            try {
                cluster = (await db.$queryRawUnsafe(
                    'SELECT current_database() AS name, system_identifier::text AS id FROM pg_control_system()'))[0];
                break;
            } catch (error) {
                if (n === 11) throw Error('BLOCKED_ENVIRONMENT: proxy does not execute PostgreSQL SELECT ' +
                    String(error.code ?? error.message).slice(0, 180));
                await new Promise(resolve => setTimeout(resolve, 250));
            }
        }
        assert.equal(cluster?.name, 'cafedb', 'BLOCKED_ENVIRONMENT: wrong database');
        const role = decodeURIComponent(uri.username);
        assert.match(role, /^[A-Za-z0-9_-]{1,100}$/);
        const hostCluster = docker(['exec', 'cafe_postgres', 'psql',
            '-U', role, '-d', 'cafedb', '-At', '-c',
            'SELECT system_identifier FROM pg_control_system()'], 12000);
        assert.equal(cluster.id, hostCluster, 'BLOCKED_ENVIRONMENT: wrong DB cluster');
        evidence.baseline.database = 'cafedb';
        evidence.baseline.postgresqlClusterIdentical = true;
        const actor = await db.user.findFirst({
            where: { role: 'ADMIN', isActive: true },
            select: { id: true, email: true, role: true, isActive: true }
        });
        if (!actor) throw Error('BLOCKED_ENVIRONMENT: no active ADMIN for authenticated GET');
        const ingredient = await db.ingredient.findUniqueOrThrow({
            where: { id: ingredientId },
            select: { id: true, sku: true, isActive: true, deletedAt: true,
                quantity: true, reserved: true, rowVersion: true, movementCursor: true }
        });
        assert.equal(ingredient.sku, historicalRunId + '-per03');
        const lots = await db.ingredientBatch.findMany({
            where: { ingredientId }, select: {
                id: true, ingredientId: true, batchCode: true, quantityRemaining: true,
                qualityStatus: true, expirationDate: true
            }
        });
        assert.equal(lots.length, 4);
        assert.deepEqual(lots.map(l => l.id).sort(), [...expectedLotIds].sort());
        const imports = await db.inventoryTransaction.findMany({
            where: { ingredientId },
            select: { id: true, ingredientId: true, batchId: true,
                quantity: true, type: true, createdAt: true }
        });
        const events = await db.lotEvent.findMany({
            where: { batchId: { in: [...expectedLotIds] } },
            select: { id: true, batchId: true, action: true,
                previousStatus: true, newStatus: true, createdAt: true },
            orderBy: { createdAt: 'asc' }
        });
        const prior = snapshot(ingredient, lots, imports, events);
        evidence.baseline.snapshotBefore = prior;
        assert.equal(ingredient.isActive, false, 'Expected historical inactive ingredient');
        assert.ok(sameQty(ingredient.quantity, 11));
        assert.ok(sameQty(ingredient.reserved, 0));
        assert.equal(imports.length, 4, 'Expected exactly 4 immutable inbound IMPORT entries');
        assert.ok(imports.every(t => t.type === 'IMPORT' && t.batchId &&
            Date.parse(iso(t.createdAt)) <= at));
        assert.equal(imports.reduce((acc, t) => acc + BigInt(normalizeQty(t.quantity)), 0n),
            BigInt(normalizeQty(11)));
        const originalAudit = await db.agentLog.findFirst({
            where: { id: archivedGraph.agentLogId,
                reference_type: 'AgentGraphReadOnly', reference_id: archivedGraph.graphId },
            select: { id: true, action: true, output: true, triggered_at: true }
        });
        assert.ok(originalAudit, 'Independent historic Graph AgentLog not found');
        const audit = JSON.parse(originalAudit.output);
        assert.equal(audit.graphId, archivedGraph.graphId);
        assert.equal(audit.status, 'HELD_POLICY');
        assert.deepEqual(audit.trace, archivedGraph.graphTrace);
        assert.deepEqual(audit.perception, archivedGraph.perception);
        evidence.graph.independentAgentLogVerified = true;
        evidence.graph.agentLogTriggeredAt = iso(originalAudit.triggered_at);
        evidence.graph.agentLogAction = originalAudit.action;

        // Exact equivalent of the real route's auth/role chain and service,
        // with NO other POST, PATCH, DELETE or supplier routes mounted.
        const express = require('express');
        const jwt = require('jsonwebtoken');
        const { authMiddleware, roleMiddleware } =
            require('../../api/src/modules/auth/auth.middleware.ts');
        const { asyncHandler } = require('../../api/src/common/async-handler.ts');
        const { sendSuccess } = require('../../api/src/common/response.ts');
        const { ingredientLotService } =
            require('../../api/src/modules/ingredient/ingredient-lot.service.ts');
        const app = express();
        app.set('json replacer', (_key, value) =>
            typeof value === 'bigint' ? value.toString() : value);
        app.get('/api/ingredients/:id/batches/:batchId/trace',
            authMiddleware, roleMiddleware(UserRole.ADMIN, UserRole.STAFF),
            asyncHandler(async (req, res) => {
                sendSuccess(res, 200, 'Lot traceability.',
                    await ingredientLotService.trace(req.params.id, req.params.batchId));
            }));
        app.use(require('../../api/src/common/error-handler.ts').errorHandler);
        appServer = http.createServer(app);
        const base = 'http://127.0.0.1:' + await listen(appServer);
        const signed = jwt.sign(actor, process.env.JWT_SECRET, { expiresIn: '15m' });
        evidence.baseline.actualActiveAdminJwt = true;
        evidence.baseline.ownLoopbackGetOnly = true;
        const get = async lotId => {
            assert.ok(expectedLotIds.includes(lotId),
                'BLOCKED_ENVIRONMENT: unknown/unowned lot ID');
            const path = '/api/ingredients/' + ingredientId + '/batches/' + lotId + '/trace';
            const startedAt = new Date().toISOString();
            const res = await fetch(base + path, {
                method: 'GET', headers: { authorization: 'Bearer ' + signed },
                signal: AbortSignal.timeout(16000)
            });
            const parsed = await res.json();
            evidence.http.push({
                method: 'GET', path, lotId, at: startedAt,
                completedAt: new Date().toISOString(), status: res.status,
                authenticatedAdmin: true
            });
            if (res.status !== 200 || parsed?.success === false) {
                evidence.status = 'PER04_PROVENANCE_PARTIAL_AUTHENTICATED_GET_UNAVAILABLE';
                evidence.limitations.push('Actual authenticated GET lot trace did not return 200 for ' +
                    lotId + ' (HTTP ' + res.status + '); never bypass inactive/permission checks.');
                save();
                return null;
            }
            return parsed.data;
        };
        for (const lotId of expectedLotIds) {
            const result = await get(lotId);
            if (!result) return;
            assert.equal(result.batch.id, lotId);
            assert.equal(result.batch.ingredientId, ingredientId);
            const lot = lots.find(b => b.id === lotId);
            const graphLot = historical.lotBreakdown.find(b => b.id === lotId);
            assert.ok(lot && graphLot);
            assert.equal(result.batch.qualityStatus, lot.qualityStatus);
            assert.ok(sameQty(result.batch.quantityRemaining, lot.quantityRemaining));
            assert.equal(iso(result.batch.expirationDate), iso(lot.expirationDate));
            assert.equal(iso(result.batch.expirationDate), graphLot.expirationDate);
            assert.ok(sameQty(lot.quantityRemaining, graphLot.quantityRemaining));
            const ledger = imports.filter(t => t.batchId === lotId);
            assert.equal(ledger.length, 1, 'One authoritative original IMPORT row per lot');
            assert.ok(sameQty(ledger[0].quantity, lot.quantityRemaining));
            assert.equal(lot.batchCode.startsWith(historicalRunId), true);
            assert.deepEqual(result.events.map(e => ({
                id: e.id, batchId: e.batchId, action: e.action,
                previousStatus: e.previousStatus, newStatus: e.newStatus,
                createdAt: iso(e.createdAt)
            })).sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
            prior.events.filter(e => e.batchId === lotId));
            assert.deepEqual(result.outbound, [], 'PER04 did not execute lot consumption');
            assert.deepEqual(result.returns, [], 'No lot returns in this historical fixture');
            let qualityAtScan = lot.qualityStatus;
            const orderedEvents = events.filter(e => e.batchId === lotId);
            if (orderedEvents.length) {
                qualityAtScan = orderedEvents[0].previousStatus;
                for (const transition of orderedEvents) {
                    if (Date.parse(iso(transition.createdAt)) <= at) {
                        assert.equal(transition.previousStatus, qualityAtScan);
                        qualityAtScan = transition.newStatus;
                    }
                }
                assert.equal(lot.qualityStatus, orderedEvents.at(-1).newStatus,
                    'Current status must follow last immutable LotEvent');
            }
            assert.equal(qualityAtScan, graphLot.qualityStatus,
                'Historical Graph quality must match event-derived as-of quality');
            const expectedEligible = qualityAtScan === 'AVAILABLE' &&
                (graphLot.expirationDate == null ||
                    Date.parse(graphLot.expirationDate) > at);
            assert.equal(graphLot.eligible, expectedEligible);
            evidence.lots.push({
                lotId, importTransactionId: ledger[0].id,
                importedQuantity: ledger[0].quantity.toString(),
                importCreatedAt: iso(ledger[0].createdAt),
                batchCode: lot.batchCode, quantityAtScan: graphLot.quantityRemaining,
                expiry: graphLot.expirationDate, qualityAtScan,
                currentQuality: lot.qualityStatus, eligibleAtScan: expectedEligible,
                events: orderedEvents.map(e => ({
                    action: e.action, previousStatus: e.previousStatus,
                    newStatus: e.newStatus, createdAt: iso(e.createdAt)
                })), traceGetHttp200: true, zeroOutbound: true
            });
        }
        const scanLot = id => evidence.lots.find(l => l.lotId === id);
        const excludedExpired = evidence.lots.filter(l =>
            l.qualityAtScan === 'AVAILABLE' && l.expiry &&
            Date.parse(l.expiry) <= at);
        const excludedQuality = evidence.lots.filter(l =>
            l.qualityAtScan !== 'AVAILABLE');
        const eligible = historical.lotBreakdown.filter(l => l.eligible);
        assert.deepEqual(eligible.map(l => l.id), [
            'cmwngawp7000j73rkw21mftf0',
            'cmwngawlg000f73rko0ov37j1'
        ], 'Only eligible lots must be ordered by FEFO');
        assert.ok(Date.parse(eligible[0].expirationDate) <
            Date.parse(eligible[1].expirationDate));
        assert.ok(sameQty(scanLot(eligible[0].id).quantityAtScan, 1));
        assert.ok(sameQty(scanLot(eligible[1].id).quantityAtScan, 5));
        assert.equal(excludedExpired.reduce((s, l) =>
            s + BigInt(normalizeQty(l.quantityAtScan)), 0n), BigInt(normalizeQty(3)));
        assert.equal(excludedQuality.reduce((s, l) =>
            s + BigInt(normalizeQty(l.quantityAtScan)), 0n), BigInt(normalizeQty(2)));
        assert.ok(['QUARANTINED', 'RECALLED'].includes(
            scanLot('cmwngawvz000r73rkv6k3cpaj').currentQuality));
        const unsafe = scanLot('cmwngawvz000r73rkv6k3cpaj');
        assert.equal(unsafe.qualityAtScan, 'QUARANTINED');
        assert.equal(unsafe.currentQuality, 'RECALLED');
        assert.deepEqual(unsafe.events.map(e => e.action), ['QUARANTINE', 'RECALL']);
        assert.ok(Date.parse(unsafe.events[0].createdAt) < at &&
            Date.parse(unsafe.events[1].createdAt) > at);
        assert.ok(sameQty(historical.physicalQuantity, 11));
        assert.ok(sameQty(historical.eligibleQuantity, 6));
        assert.ok(sameQty(historical.reservedQuantity, 0));
        assert.ok(sameQty(historical.availableQuantity, 6));
        assert.ok(sameQty(historical.excludedQuantityByReason.expired, 3));
        assert.ok(sameQty(historical.excludedQuantityByReason.qualityHold, 2));
        const afterIng = await db.ingredient.findUniqueOrThrow({
            where: { id: ingredientId },
            select: { id: true, sku: true, isActive: true, deletedAt: true,
                quantity: true, reserved: true, rowVersion: true, movementCursor: true }
        });
        const [afterLots, afterImports, afterEvents] = await Promise.all([
            db.ingredientBatch.findMany({ where: { ingredientId },
                select: { id: true, ingredientId: true, batchCode: true,
                    quantityRemaining: true, qualityStatus: true, expirationDate: true } }),
            db.inventoryTransaction.findMany({ where: { ingredientId },
                select: { id: true, ingredientId: true, batchId: true,
                    quantity: true, type: true, createdAt: true } }),
            db.lotEvent.findMany({
                where: { batchId: { in: [...expectedLotIds] } },
                select: { id: true, batchId: true, action: true,
                    previousStatus: true, newStatus: true, createdAt: true },
                orderBy: { createdAt: 'asc' }
            })
        ]);
        evidence.after.snapshotAfter = snapshot(afterIng, afterLots, afterImports, afterEvents);
        assert.deepEqual(evidence.after.snapshotAfter, prior,
            'Run must not mutate historical ingredient, lots, ledger or events');
        evidence.assertions = {
            authenticatedAdminTraceGet: '4/4 HTTP 200',
            completeLotIdAndImportProvenance: true,
            originalHistoricalGraphAgentLogVerified: true,
            historicalQualityReconstructedFromLotEvents: true,
            quarantineBeforeGraphRecallAfterGraph: true,
            currentRecalledStatusExplained: true,
            eligibleFEFOOrder: ['1g early December 3', '5g later December 19'],
            atGraphReadPhysical: '11g', eligible: '6g', expired: '3g',
            qualityHold: '2g', available: '6g',
            immutableBusinessSnapshotBeforeAfter: true,
            actualFEFOConsumptionProved: false
        };
        evidence.status = 'PER04_PROVENANCE_READONLY_PASS';
    } catch (error) {
        evidence.status = String(error?.message ?? error).startsWith('BLOCKED_ENVIRONMENT') ?
            'BLOCKED_ENVIRONMENT' : 'PER04_PROVENANCE_READONLY_FAILED';
        evidence.error = String(error?.message ?? error)
            .replace(/(postgresql?:\/\/)[^\s]+/gi, '[REDACTED_DATABASE_URL]')
            .slice(0, 1600);
        process.exitCode = 1;
    } finally {
        await close(appServer);
        if (db) {
            try { await db.$disconnect(); } catch (error) {
                evidence.cleanup.prismaDisconnectError = String(error.message).slice(0, 200);
            }
        }
        if (proxyStarted) {
            try {
                const inspected = JSON.parse(docker(['inspect', proxyName]))[0];
                if (inspected.Id !== proxyId ||
                    inspected.Config.Labels?.['perception.readonly-owner'] !== runId) {
                    evidence.cleanup.proxyOwnershipChanged = true;
                    process.exitCode = 1;
                } else {
                    docker(['stop', '--time', '2', proxyName], 15000);
                    evidence.proxy.removed = true;
                }
            } catch (error) {
                evidence.cleanup.proxyRemovalError = String(error.message).slice(0, 350);
                process.exitCode = 1;
            }
        }
        evidence.completedAt = new Date().toISOString();
        save();
        console.log(JSON.stringify({
            runId, status: evidence.status, reportFile,
            httpResponses: evidence.http.map(r => r.status),
            provenanceLots: evidence.lots.length,
            proxyRemoved: evidence.proxy.removed, error: evidence.error ?? null
        }));
    }
}
main().catch(error => {
    console.error('PER04_READONLY_FATAL', String(error?.message ?? error).slice(0, 500));
    process.exitCode = 1;
});
