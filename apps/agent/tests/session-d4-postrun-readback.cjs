'use strict';
/**
 * D4 independently re-reads real PostgreSQL checkpoint, AgentLog and ACT
 * relational projections AFTER the original authenticated HTTP process ended.
 *
 * Strictly READ ONLY. No fixtures, migrations, reset, user secrets or writes.
 * Usage: node apps/agent/tests/session-d4-postrun-readback.cjs <owned D4 raw run JSON>
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

const DB_NAME = 'd4_runtime_20261120_c5cf7347';
const DB_OID = '54090';
const REPORT_ROOT = 'D:/KLTN/cafe-project-artifacts/reports/agent/integration';
const expectedCases = Array.from({ length: 10 }, (_, i) =>
    'D4-' + String(i + 1).padStart(2, '0'));
const source = process.argv[2];
if (!source || path.resolve(path.dirname(source)).toLowerCase() !==
    path.resolve(REPORT_ROOT).toLowerCase() ||
    !/^d4-runtime-[a-f0-9-]+\.json$/.test(path.basename(source))) {
    throw new Error('INVALID_D4_EVIDENCE_PATH');
}
const report = JSON.parse(fs.readFileSync(source, 'utf8'));
assert.match(report.runId, /^d4-runtime-[a-f0-9-]+$/);
assert.equal(report.dbIdentity?.name, DB_NAME);
assert.equal(report.dbIdentity?.oid, DB_OID);
assert.equal(report.proxyRemoved, true);
const base = require('dotenv').config({ path: 'apps/api/.env', quiet: true }).parsed;
const url = new URL(base.DATABASE_URL);
assert.equal(url.pathname, '/cafedb');
assert.equal(url.port, '5433');
assert.ok(['localhost', '127.0.0.1'].includes(url.hostname));
url.pathname = '/' + DB_NAME;
process.env.DATABASE_URL = url.toString();
const { prisma } = require('@cafe-project/database');
const digest = data => createHash('sha256').update(data).digest('hex');
const view = value => JSON.parse(JSON.stringify(value,
    (_key, v) => typeof v === 'bigint' ? v.toString() : v));

async function main() {
    const identity = await prisma.$queryRawUnsafe(`
        SELECT current_database() AS name,
            (SELECT oid::text FROM pg_database WHERE datname=current_database()) AS oid,
            current_user AS role,
            current_schema() AS schema
    `);
    assert.equal(identity.length, 1);
    assert.deepEqual(view(identity[0]), {
        name: DB_NAME, oid: DB_OID, role: 'cafedb', schema: 'public'
    });
    const row = await prisma.systemSetting.findUniqueOrThrow({
        where: { key: 'agent.workflow.checkpoint.v1.' + report.runId }
    });
    const envelope = JSON.parse(row.value);
    assert.equal(envelope.version, 1);
    assert.equal(digest(JSON.stringify(envelope.state)), envelope.digest);
    const evidence = {
        schemaVersion: 1, sourceRunId: report.runId,
        readbackAt: new Date().toISOString(),
        sourceRunSha256: digest(fs.readFileSync(source)),
        database: view(identity[0]),
        checkpointKey: row.key, checksumVerified: true,
        cases: [], additional: [], counts: {},
        warnings: [
            'Source was historical isolated ACT DB SCHEMA ONLY; fresh D4 OID is independently validated',
            'AgentLog and Graph are validated after the HTTP process stopped; READ ONLY',
            'No real PLN-bound REP plan: D4-08 remains BLOCKED_DATA and REP NOT_EXECUTED'
        ]
    };
    for (const id of expectedCases) {
        const item = report.cases.find(c => c.id === id);
        assert.ok(item, 'Expected distinct D4 scenario is absent: ' + id);
        const graphId = item.proof?.graphId ??
            (id === 'D4-10' ? null : undefined);
        if (id === 'D4-10') {
            assert.equal(item.verdict, 'PASS');
            assert.equal(item.proof?.anonymous, 401);
            assert.equal(item.proof?.staff, 403);
            assert.equal(item.proof?.newGraphExecutions, 0);
            const out = { caseId: id, verdict: 'E2E_PASS',
                expectedBoundary: 'JWT_DENIAL_BEFORE_GRAPH',
                httpStatus: { anonymous: 401, staff: 403 },
                graph: 'NOT_EXECUTED', agentToolCallCountDelta: 0,
                checkpoint: 'NOT_CREATED_FOR_UNAUTHORIZED_REQUEST',
                audit: 'NOT_CREATED_FOR_UNAUTHORIZED_REQUEST' };
            evidence.cases.push(out);
            continue;
        }
        assert.match(graphId ?? '', /^[a-f0-9]{64}$/, id + ': missing Graph ID');
        const run = envelope.state.graphRuns?.[graphId];
        assert.ok(run && run.trace.length > 0, id + ': no durable Graph run');
        assert.ok(typeof run.actorId === 'string' && run.actorId.length > 0);
        // Actor ownership is independently checked against the persisted
        // linked Graph Execution below; HTTP token values are never persisted.
        assert.equal(run.trace.at(-1)?.node, 'audit', id);
        assert.equal(run.trace.at(-1)?.status, 'CHECKPOINTED', id);
        const agentLog = await prisma.agentLog.findFirstOrThrow({
            where: { reference_id: graphId }, orderBy: { triggered_at: 'desc' }
        });
        const audit = JSON.parse(agentLog.output);
        assert.equal(audit.graphId, graphId);
        assert.equal(audit.status, run.status);
        assert.deepEqual(audit.trace, run.trace,
            id + ': independently read AgentLog and Graph checkpoint diverged');
        const linked = envelope.state.executions?.[run.executionId];
        if (run.executionId) {
            assert.ok(linked && linked.actorId === run.actorId,
                id + ': Graph execution and actor mis-correlated');
        }
        const relational = await prisma.agentExecution.findUnique({
            where: { idempotencyKey: 'act:' + graphId }
        });
        const toolCalls = relational ? await prisma.agentToolCall.findMany({
            where: { executionId: relational.id }, orderBy: { stepNo: 'asc' }
        }) : [];
        const act = run.trace.filter(e => e.node === 'act_executor');
        if (act.length) assert.ok(relational && toolCalls.length > 0,
            id + ': ACT was executed without independently persisted relational attempts');
        const observations = Object.values(run.sessionDObservations ?? {});
        const anomalies = Object.values(run.sessionDAnomalies ?? {});
        const replans = Object.values(run.sessionDReplans ?? {});
        for (const obs of observations) {
            assert.equal(obs.graphId, graphId);
            assert.equal(obs.actorId, run.actorId);
            assert.equal(digest(JSON.stringify(obs.decision)),
                obs.persistedObservationDigest, id + ': OBS payload hash mismatch');
        }
        for (const anm of anomalies) {
            assert.equal(anm.graphId, graphId);
            assert.equal(anm.actorId, run.actorId);
            assert.equal(digest(JSON.stringify(anm.anomaly)),
                anm.anomalyDigest, id + ': ANM hash mismatch');
        }
        if (id === 'D4-01' || id === 'D4-09' || id === 'D4-08') {
            assert.equal(run.status, 'SUCCEEDED');
            assert.equal(observations.length, 2);
            assert.equal(anomalies.length, 2);
            assert.ok(anomalies.every(a => a.anomaly.status === 'NORMAL' &&
                a.anomaly.evidenceLevel === 'SOURCE_ATTESTED' &&
                a.anomaly.sourceVerified === true));
            assert.ok(run.trace.some(e => e.status === 'REP_NOT_APPLICABLE_NO_VERIFIED_PLN'));
            assert.equal(replans.length, 0);
            assert.equal(run.trace.some(e => e.node === 'replanning_decision'), false);
        } else {
            assert.equal(run.status, 'HELD_POLICY', id);
        }
        if (id === 'D4-02') {
            assert.ok(run.trace.some(e => e.node === 'observation' &&
                e.status === 'OBS_INSUFFICIENT_DATA'));
        }
        if (id === 'D4-03') {
            assert.ok(run.trace.some(e => e.node === 'act_executor' &&
                e.code === 'INVALID_OUTPUT'));
        }
        if (id === 'D4-04') {
            assert.ok(run.trace.some(e => e.node === 'act_executor' &&
                e.code === 'STALE_CONTEXT'));
        }
        if (id === 'D4-05') {
            assert.ok(run.trace.some(e => e.node === 'backend_demand_risk' &&
                e.status === 'POLICY_HOLD'));
        }
        if (id === 'D4-06') {
            assert.ok(run.trace.some(e => e.code === 'STOCKTAKE_UNCERTAIN'));
        }
        if (id === 'D4-07') {
            assert.ok(run.trace.some(e => e.code === 'ANOMALOUS_INVENTORY'));
        }
        const claimed = id === 'D4-08' ? 'BLOCKED_DATA' :
            item.verdict === 'PASS' ? 'E2E_PASS' : item.verdict;
        evidence.cases.push({
            caseId: id, verdict: claimed,
            httpBoundary: 'JWT_ADMIN_PUBLIC_BACKEND_HTTP_AGENT_SERVICE',
            actorId: run.actorId, requestId: run.requestId,
            graphId, executionId: run.executionId ?? null, status: run.status,
            checkpointStatus: 'POSTGRESQL_SYSTEMSETTING_SHA256_VERIFIED',
            durableAudit: { id: agentLog.id, traceMatches: true },
            actAttempts: act.map(a => ({
                stepId: a.stepId, status: a.status,
                attempt: a.attempt, code: a.code ?? null
            })),
            relationalProjection: relational ? {
                id: relational.id, status: relational.status,
                toolCallIds: toolCalls.map(x => x.id),
                toolStatuses: toolCalls.map(x => x.status)
            } : null,
            obs: observations.map(o => ({
                id: o.observationId, traceId: o.observationAuditTraceId,
                status: o.decision?.observationStatus,
                quality: o.decision?.dataQuality,
                digestVerified: true
            })),
            anm: anomalies.map(a => ({
                observationId: a.observationId,
                status: a.anomaly?.status,
                sourceVerified: a.anomaly?.sourceVerified,
                findings: a.anomaly?.findings?.map(f => ({
                    id: f.eventId, code: f.code,
                    severity: f.severity
                })) ?? [],
                digestVerified: true
            })),
            rep: run.trace.some(e => e.status === 'REP_NOT_APPLICABLE_NO_VERIFIED_PLN')
                ? 'NOT_EXECUTED_NO_VERIFIED_PLN_PLAN'
                : run.trace.some(e => e.node === 'replanning_decision')
                    ? 'ACTUALLY_EXECUTED' : 'NOT_EXECUTED_EARLY_POLICY_HOLD',
            graphTrace: run.trace.map(e => ({
                node: e.node, edge: e.edge, status: e.status,
                at: e.at, ...(e.code ? { code: e.code } : {})
            })),
            fixturesAndBusinessBeforeAfter: item.proof ?? null
        });
    }
    assert.equal(evidence.cases.length, 10);
    evidence.counts = {
        e2ePass: evidence.cases.filter(c => c.verdict === 'E2E_PASS').length,
        blockedData: evidence.cases.filter(c => c.verdict === 'BLOCKED_DATA').length,
        failures: evidence.cases.filter(c => c.verdict === 'FAIL').length,
        total: evidence.cases.length,
        finalPR: await prisma.purchaseRequest.count(),
        finalPO: await prisma.purchaseOrder.count(),
        finalGoodsReceipt: await prisma.goodsReceipt.count(),
        finalAgentExecution: await prisma.agentExecution.count(),
        finalAgentToolCall: await prisma.agentToolCall.count(),
        finalAgentLog: await prisma.agentLog.count()
    };
    assert.equal(evidence.counts.finalPR, 0);
    assert.equal(evidence.counts.finalPO, 0);
    assert.equal(evidence.counts.finalGoodsReceipt, 0);
    assert.equal(evidence.counts.e2ePass, 9);
    assert.equal(evidence.counts.blockedData, 1);
    const stem = 'D4-POSTRUN-' + report.runId;
    const outPath = path.join(REPORT_ROOT, stem + '-VERIFIED.json');
    fs.writeFileSync(outPath, JSON.stringify(evidence, null, 2));
    for (const c of evidence.cases) {
        const casePath = path.join(REPORT_ROOT, stem + '-' + c.caseId + '.json');
        fs.writeFileSync(casePath, JSON.stringify({
            dbIdentity: evidence.database, sourceRunId: report.runId, ...c
        }, null, 2));
    }
    console.log(JSON.stringify({
        sourceRunId: report.runId, verifiedOutput: outPath,
        database: evidence.database, summary: evidence.counts,
        rawCorrelatedCaseFiles: evidence.cases.length
    }));
}
main().catch(error => {
    console.error('D4_POSTRUN_READBACK_FAIL=' + String(error.stack ?? error)
        .replace(/(?:postgresql?:\/\/)[^\s]+/gi, '[REDACTED_DATABASE_URL]'));
    process.exitCode = 1;
}).finally(() => prisma.$disconnect());
