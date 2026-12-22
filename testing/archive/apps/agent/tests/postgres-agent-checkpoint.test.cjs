'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const Module = require('node:module');
const ts = require('typescript');
const oldTs = Module._extensions['.ts'];
Module._extensions['.ts'] = (mod, file) => mod._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText, file);
let PostgresAgentRepository, AgentWorkflow;
try {
    ({ PostgresAgentRepository } = require('../src/repositories/postgres-agent.repository.ts'));
    ({ AgentWorkflow } = require('../src/workflows/orchestration/agent-workflow.ts'));
} finally {
    if (oldTs) Module._extensions['.ts'] = oldTs;
    else delete Module._extensions['.ts'];
}

// Serializable transaction stand-in exercising Prisma's actual query/write boundary.
// No shared production DB is touched or seeded by these unit tests.
class TransactionalSettings {
    rows = new Map();
    failures = 0;
    attempts = 0;
    tail = Promise.resolve();
    async $transaction(work) {
        const prior = this.tail;
        let release;
        this.tail = new Promise(resolve => { release = resolve; });
        await prior;
        this.attempts++;
        const rows = new Map(this.rows);
        const tx = {
            systemSetting: {
                createMany: async ({ data }) => {
                    for (const item of data) if (!rows.has(item.key)) rows.set(item.key, item.value);
                },
                update: async ({ where, data }) => {
                    if (!rows.has(where.key)) throw new Error('RECORD_NOT_FOUND');
                    rows.set(where.key, data.value);
                }
            },
            $queryRaw: async (strings, ...args) => {
                assert.match(strings.join(''), /FOR UPDATE/);
                const key = args[0];
                return rows.has(key) ? [{ key, value: rows.get(key) }] : [];
            }
        };
        try {
            if (this.failures-- > 0) {
                const e = new Error('serialization');
                e.code = 'P2034';
                throw e;
            }
            const result = await work(tx);
            this.rows = rows;
            return result;
        } finally { release(); }
    }
}

const key = () => 'agent.workflow.checkpoint.v1.' + randomUUID();
const make = (db, checkpointKey) => new PostgresAgentRepository(db, checkpointKey);

test('PostgreSQL adapter: durable state, restart, transactional isolation and concurrent atomic increments', async () => {
    const db = new TransactionalSettings(), checkpointKey = key();
    const a = make(db, checkpointKey), b = make(db, checkpointKey);
    assert.equal((await a.atomic(s => Object.keys(s.permissions))).length, 0);
    await Promise.all(Array.from({ length: 12 }, (_, i) => (i % 2 ? a : b).atomic(s => { s.sequence++; })));
    assert.equal(await make(db, checkpointKey).atomic(s => s.sequence), 12);
    await assert.rejects(a.atomic(s => { s.sequence++; throw new Error('ROLLBACK_TEST'); }), /ROLLBACK_TEST/);
    assert.equal(await b.atomic(s => s.sequence), 12);
    const snapshot = await b.atomic(s => s);
    snapshot.sequence = 999;
    assert.equal(await a.atomic(s => s.sequence), 12, 'return value must not leak mutable state');
    assert.equal(db.rows.size, 1);
    const payload = JSON.parse(db.rows.get(checkpointKey));
    assert.equal(payload.version, 1);
    assert.match(payload.digest, /^[a-f0-9]{64}$/);
});

test('PostgreSQL adapter: tamper detection, bounded serialization retry, fail-closed transaction and permissions', async () => {
    const db = new TransactionalSettings(), checkpointKey = key(), adapter = make(db, checkpointKey);
    db.failures = 2;
    await adapter.atomic(s => { s.sequence++; });
    assert.equal(db.attempts, 3);
    await assert.rejects(adapter.atomic(() => {}, () => {}), /POSTGRES_NOT_VERIFIED/);
    assert.equal(db.attempts, 3, 'no cross-BusinessPort commit was attempted');
    assert.deepEqual(await adapter.atomic(s => s.permissions), {});
    const envelope = JSON.parse(db.rows.get(checkpointKey));
    envelope.state.sequence = 987;
    db.rows.set(checkpointKey, JSON.stringify(envelope));
    await assert.rejects(make(db, checkpointKey).atomic(s => s.sequence), /INVALID_GRAPH_CHECKPOINT/);
    assert.throws(() => make(db, 'SystemSetting.global'), /INVALID_GRAPH_CHECKPOINT_KEY/);
});

test('PostgreSQL adapter: AgentWorkflow pause, restart/RESUME, replay and expired crash lease reuse exact execution ID', async () => {
    const db = new TransactionalSettings(), checkpointKey = key();
    const port = {
        authorize: async (actor, permission) => {
            if (actor === 'admin' && permission === 'agent.approve') return { role: 'ADMIN' };
            if (actor !== 'staff' || !['agent.run', 'inventory.read', 'memory'].includes(permission)) throw new Error('FORBIDDEN');
            return { role: 'STAFF' };
        },
        inventory: async () => [{ id: 'i', ingredientId: 'i', remaining: '10', reserved: '0', version: '1' }],
        recommendInventory: async () => [{ ingredientId: 'i', recommendedBaseQuantity: '20' }],
        sourceVersions: async () => ({ i: '1' }),
        atomic: async () => { throw new Error('UNVERIFIED_BUSINESS_ATOMIC'); },
        createPurchase: async () => { throw new Error('UNEXPECTED_PURCHASE'); },
        purchaseReceipt: async () => { throw new Error('UNEXPECTED_RECEIPT'); }
    };
    const llm = { plan: async () => [{ tool: 'purchase.create', input: {
        supplierId: 'supplier', lines: [{ ingredientId: 'i', quantity: '20', unitCost: '1' }]
    } }] };
    const clock = () => new Date('2026-11-19T07:00:00.000Z');
    const first = make(db, checkpointKey);
    await first.atomic(s => { s.permissions.staff = ['agent.run', 'inventory.read', 'memory']; });
    const workflow = () => new AgentWorkflow(make(db, checkpointKey), port, llm, undefined, clock);
    const request = { requestId: randomUUID(), actorId: 'staff', prompt: 'review stock needs', budget: 4, mode: 'PLAN' };
    const planned = await workflow().runLangGraph(request);
    assert.equal(planned.status, 'AWAITING_APPROVAL');
    assert.ok(planned.trace.some(e => e.node === 'human_approval'));
    const executionId = planned.execution.id;
    assert.equal((await workflow().runLangGraph(request)).execution.id, executionId);
    const resumed = await workflow().runLangGraph({ ...request, mode: 'RESUME' });
    assert.equal(resumed.status, 'AWAITING_APPROVAL');
    assert.equal(resumed.execution.id, executionId);
    await first.atomic(s => {
        const run = s.graphRuns[planned.graphId];
        run.status = 'RUNNING';
        run.leaseOwner = 'crashed-process';
        run.leaseUntil = '2026-11-19T06:00:00.000Z';
    });
    const recovered = await workflow().runLangGraph(request);
    assert.equal(recovered.status, 'AWAITING_APPROVAL');
    assert.equal(recovered.execution.id, executionId);
    const durable = await first.atomic(s => s);
    assert.equal(Object.keys(durable.executions).length, 1);
    assert.equal(Object.keys(durable.graphRuns).length, 1);
    assert.equal(Object.keys(durable.approvals).length, 0, 'no synthetic approval persisted');
    assert.equal(durable.graphRuns[planned.graphId].leaseOwner, undefined);
    assert.ok(durable.graphRuns[planned.graphId].trace.some(e => e.node === 'resume_checkpoint'));
    await assert.rejects(workflow().runLangGraph({ ...request, actorId: 'intruder' }), /INVALID_GRAPH_REPLAY/);
    // Persist an exact hash/revision approval after an explicit verified actor.
    // This is Agent state approval, NOT Backend PurchaseProposal revision approval.
    await first.atomic(s => { s.permissions.admin = ['agent.approve']; });
    await assert.rejects(workflow().approve(executionId, 'admin', '2026-11-20T07:00:00.000Z',
        'wrong-hash'), /INVALID_APPROVAL/);
    const approval = await workflow().approve(executionId, 'admin', '2026-11-20T07:00:00.000Z',
        planned.execution.hash);
    const saved = await make(db, checkpointKey).atomic(s => ({
        execution: s.executions[executionId], approval: s.approvals[approval.id]
    }));
    assert.equal(saved.execution.revision, '1');
    assert.equal(saved.approval.hash, saved.execution.hash);
    assert.equal(saved.approval.consumed, false);
    const noBackend = await workflow().runLangGraph({ ...request, mode: 'RESUME' });
    assert.equal(noBackend.status, 'HELD_POLICY');
    assert.equal(noBackend.execution.status, 'AWAITING_APPROVAL');
    assert.equal((await make(db, checkpointKey).atomic(s => s.approvals[approval.id])).consumed, false);
});

test('PostgreSQL adapter: opt-in inventory-only graph completes, replays after restart, never invokes business writes', async () => {
    const db = new TransactionalSettings(), checkpointKey = key();
    const store = make(db, checkpointKey);
    await store.atomic(s => { s.permissions.staff = ['agent.run', 'inventory.read']; });
    let reads = 0, purchaseAttempts = 0;
    const port = {
        authorize: async (actor, permission) => {
            if (actor !== 'staff' || !['agent.run', 'inventory.read'].includes(permission)) throw Error('FORBIDDEN');
            return { role: 'STAFF' };
        },
        inventory: async () => {
            reads++;
            return [{ id: 'lot-1', ingredientId: 'beans', remaining: '10', reserved: '0', version: '1' }];
        },
        recommendInventory: async () => [{
            ingredientId: 'beans', baseUnit: 'g', available: '10', minStock: '20',
            targetStock: '25', recommendedBaseQuantity: '15', sourceVersion: '1'
        }],
        sourceVersions: async () => ({}),
        atomic: async () => { throw Error('BUSINESS_ATOMIC_MUST_NOT_RUN'); },
        createPurchase: async () => { purchaseAttempts++; throw Error('UNEXPECTED_PURCHASE'); },
        purchaseReceipt: async () => { purchaseAttempts++; throw Error('UNEXPECTED_PURCHASE_RECEIPT'); }
    };
    const workflow = () => new AgentWorkflow(make(db, checkpointKey), port, {
        plan: async () => [{ tool: 'inventory.read', input: null }, { tool: 'inventory.recommend', input: null }]
    }, ['inventory.read', 'inventory.recommend'], () => new Date('2026-11-19T07:00:00.000Z'), true);
    const request = { requestId: randomUUID(), actorId: 'staff',
        prompt: 'read-only inventory evidence', budget: 2, mode: 'PLAN' };
    const result = await workflow().runLangGraph(request);
    assert.equal(result.status, 'SUCCEEDED', JSON.stringify(result.trace));
    assert.equal(result.execution.outcome.verified, true);
    assert.ok(result.trace.some(e => e.node === 'backend_execution'));
    assert.equal(result.execution.result.length, 2);
    assert.equal(purchaseAttempts, 0);
    const persisted = await store.atomic(s => s.graphRuns[result.graphId]);
    assert.equal(persisted.status, 'SUCCEEDED');
    assert.equal(persisted.executionId, result.execution.id);
    const beforeReplayReads = reads;
    const replay = await workflow().runLangGraph(request);
    assert.equal(replay.status, 'SUCCEEDED');
    assert.equal(replay.execution.id, result.execution.id);
    assert.equal(reads, beforeReplayReads, 'Terminal replay never repeats live reads');
    await assert.rejects(workflow().runLangGraph({ ...request, actorId: 'admin' }), /INVALID_GRAPH_REPLAY/);
    assert.throws(() => new AgentWorkflow(make(db, checkpointKey), port, { plan: async () => [] },
        ['purchase.create'], () => new Date(), true), /INVALID_READ_ONLY_ALLOWLIST/);
});
