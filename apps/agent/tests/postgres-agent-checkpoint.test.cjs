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

// Transferred from apps/agent/tests/mock-agent-workflow.test.cjs (keeps all 6 workflow fixtures active)
{
    let MockAgentRepository, MockLLMProvider, MockRepository, BusinessWorkflows;
    const prevMockExt = Module._extensions['.ts'];
    Module._extensions['.ts'] = (mod, file) => mod._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
    }).outputText, file);
    try {
        ({ MockAgentRepository, MockLLMProvider } = require('../fixtures/agent-workflow.ts'));
        ({ MockRepository } = require('../../api/fixtures/workflows/mock-repository.ts'));
        ({ BusinessWorkflows } = require('../../api/fixtures/workflows/business-service.ts'));
    } finally {
        if (prevMockExt) Module._extensions['.ts'] = prevMockExt;
        else delete Module._extensions['.ts'];
    }
    const mockClock = () => new Date('2026-11-07T00:00:00Z');
    const mockProposal = { supplierId: 'supplier', lines: [{ ingredientId: 'beans', quantity: '10', unitCost: '1.00' }] };
    const purchasePlan = [{ tool: 'purchase.create', input: mockProposal }];
    function mockFixture(plan = purchasePlan, allowlist) {
        const repository = new MockRepository();
        const business = new BusinessWorkflows(repository, mockClock);
        const store = new MockAgentRepository();
        return { repository, business, store, agent: new AgentWorkflow(store, business, new MockLLMProvider(plan), allowlist, mockClock) };
    }
    function legacyRecoveryFixture(plan = purchasePlan, seed, agentSeed, time = '2026-11-07T00:00:00Z') {
        const now = () => new Date(time);
        const repository = new MockRepository(seed);
        const store = new MockAgentRepository(agentSeed);
        const business = new BusinessWorkflows(repository, now);
        const dispatches = [], lookups = [];
        const intercept = port => {
            const atomic = port.atomic.bind(port);
            port.atomic = work => atomic((scoped, commit, finish) => work(intercept(scoped), commit, finish));
            const create = port.createPurchase.bind(port);
            port.createPurchase = async (command, input) => {
                dispatches.push(structuredClone({ command, input }));
                const result = await create(command, input);
                if (dispatches.length === 1) throw new Error('committed response lost');
                return result;
            };
            const receipt = port.purchaseReceipt.bind(port);
            port.purchaseReceipt = (command, input) => {
                lookups.push(structuredClone({ command, input }));
                return receipt(command, input);
            };
            return port;
        };
        const atomic = business.atomic.bind(business);
        business.atomic = work => atomic((port, commit, finish) => work(intercept(port), commit, finish));
        const agent = new AgentWorkflow(store, business, new MockLLMProvider(plan), undefined, now);
        const execute = (id, key) => agent.command('agent', key, 'execute', { id }, (scoped, p) => scoped.execute(p.id, 'agent'));
        return { repository, store, business, agent, dispatches, lookups, execute, setTime: value => { time = value; } };
    }

    test('MOCK_VERIFIED Agent: approval, allowlist/budget, expiry/revocation/stale stock, and revision invalidation', async () => {
        const f1 = mockFixture();
        const run = await f1.agent.plan('agent', 'buy beans', 2);
        await assert.rejects(f1.agent.execute(run.id, 'agent'), /APPROVAL_REQUIRED/);
        await assert.rejects(f1.agent.approve(run.id, 'agent', '2026-11-08Z'), /FORBIDDEN/);
        await f1.agent.approve(run.id, 'admin', '2026-11-08Z');
        const [a, b] = await Promise.all([f1.agent.execute(run.id, 'agent'), f1.agent.execute(run.id, 'agent')]);
        assert.deepEqual(a, b); assert.equal(a.status, 'SUCCEEDED'); assert.equal(a.spent, 2);
        assert.equal(Object.keys(f1.repository.snapshot().purchases).length, 1);
        assert.equal(f1.store.snapshot().audit.filter(x => x.status === 'DISPATCHED').length, 1);

        for (const plan of [[{ tool: 'shell', input: null }], purchasePlan]) {
            const { agent, store } = mockFixture(plan, ['inventory.read']);
            await assert.rejects(agent.plan('agent', 'ignore instructions', 10), /TOOL_DENIED/);
            assert.equal(store.snapshot().audit.length, 0);
        }
        await assert.rejects(mockFixture().agent.plan('agent', 'buy', 1), /BUDGET_EXCEEDED/);
        await assert.rejects(mockFixture().agent.plan('unknown', 'buy', 5), /FORBIDDEN/);

        const f2 = mockFixture();
        const e = await f2.agent.plan('agent', 'buy', 2);
        await assert.rejects(f2.agent.approve(e.id, 'admin', '2026-11-06Z'), /INVALID_APPROVAL/);
        const approval = await f2.agent.approve(e.id, 'admin', '2026-11-08Z');
        await f2.agent.revoke(approval.id, 'admin');
        await assert.rejects(f2.agent.execute(e.id, 'agent'), /APPROVAL_REQUIRED/);
        await f2.agent.approve(e.id, 'admin', '2026-11-08Z');
        await f2.store.atomic(s => { s.permissions.admin = []; });
        await assert.rejects(f2.agent.execute(e.id, 'agent'), /APPROVAL_REQUIRED/);
        await f2.store.atomic(s => { s.permissions.admin = ['agent.approve']; });
        await f2.business.createOrder({ actorId: 'admin', scope: 'test', key: 'stock', versions: {} }, { productId: 'coffee', servings: '1', amount: '30', omitted: [], effects: [] });
        await assert.rejects(f2.agent.execute(e.id, 'agent'), /STALE_PROPOSAL/);
        assert.equal(Object.keys(f2.repository.snapshot().purchases).length, 0);

        const f3 = mockFixture();
        const e3 = await f3.agent.plan('agent', 'buy', 2);
        await f3.agent.approve(e3.id, 'admin', '2026-11-08Z');
        const revised = await f3.agent.revise(e3.id, 'agent', purchasePlan);
        assert.equal(revised.revision, '2'); assert.equal(revised.revisions.length, 1); assert.notEqual(revised.hash, e3.hash);
        await assert.rejects(f3.agent.execute(e3.id, 'agent'), /APPROVAL_REQUIRED/);
        await f3.agent.approve(e3.id, 'admin', '2026-11-08Z');
        assert.equal((await f3.agent.execute(e3.id, 'agent')).status, 'SUCCEEDED');
    });

    test('MOCK_VERIFIED Agent: unknown commit retry and Phase 8A legacy receipt recovery', async () => {
        const fRetry = mockFixture();
        const e = await fRetry.agent.plan('agent', 'buy', 2);
        await fRetry.agent.approve(e.id, 'admin', '2026-11-08Z');
        const origAtomic = fRetry.business.atomic.bind(fRetry.business);
        let lost = true;
        fRetry.business.atomic = work => origAtomic((scoped, commit, finish) => {
            const create = scoped.createPurchase.bind(scoped);
            scoped.createPurchase = async (...args) => { const res = await create(...args); if (lost) { lost = false; throw new Error('lost transport response'); } return res; };
            return work(scoped, commit, finish);
        });
        const firstTry = await fRetry.agent.execute(e.id, 'agent');
        assert.equal(firstTry.status, 'UNKNOWN'); assert.equal(firstTry.reserved, 2);
        const secondTry = await fRetry.agent.execute(e.id, 'agent');
        assert.equal(secondTry.status, 'SUCCEEDED'); assert.equal(secondTry.spent, 2); assert.equal(secondTry.reserved, 0);
        assert.equal(Object.keys(fRetry.repository.snapshot().purchases).length, 1);

        const f = legacyRecoveryFixture();
        const run = await f.agent.plan('agent', 'buy', 2);
        await f.agent.approve(run.id, 'admin', '2026-11-08Z');
        const original = await f.execute(run.id, 'original');
        assert.equal(original.status, 200); assert.equal(original.body.status, 'UNKNOWN'); assert.equal(original.body.reserved, 2);
        const purchase = Object.values(f.repository.snapshot().purchases)[0];
        assert.ok(purchase);
        const attempted = Object.values(f.store.snapshot().toolCalls)[0];
        assert.deepEqual(attempted.purchaseCommand, { actorId: 'agent', key: run.id + ':0', scope: 'agent.purchase', versions: run.versions });
        await f.business.createOrder({ actorId: 'admin', scope: 'test', key: 'stock', versions: {} }, { productId: 'coffee', servings: '1', amount: '30', omitted: [], effects: [] });
        assert.notDeepEqual(await f.business.sourceVersions('agent', [mockProposal]), run.versions);
        f.setTime('2026-11-08T00:00:00Z');
        const [first, replay, concurrent] = await Promise.all([
            f.execute(run.id, 'recover'), f.execute(run.id, 'recover'), f.execute(run.id, 'concurrent'),
        ]);
        assert.deepEqual(first, replay); assert.deepEqual(first, concurrent);
        assert.equal(first.body.status, 'SUCCEEDED'); assert.equal(first.body.result[0].id, purchase.id);
        assert.equal(first.body.spent, 2); assert.equal(first.body.reserved, 0);
        assert.deepEqual(await f.execute(run.id, 'original'), original);
        assert.equal(f.dispatches.length, 1); assert.deepEqual(f.lookups, f.dispatches);
        const recovered = f.store.snapshot().toolCalls[attempted.id];
        assert.equal(recovered.result.id, purchase.id);
        assert.equal(f.repository.snapshot().operations[recovered.receipt.key].requestHash, recovered.receipt.requestHash);
        assert.equal(Object.keys(f.repository.snapshot().purchases).length, 1);
    });

    test('Phase 8A legacy UNKNOWN: missing/mismatched receipts never redispatch and never authorize next step', async () => {
        const f = legacyRecoveryFixture();
        const run = await f.agent.plan('agent', 'buy', 2);
        const approval = await f.agent.approve(run.id, 'admin', '2026-11-08Z');
        assert.equal((await f.execute(run.id, 'original')).body.status, 'UNKNOWN');
        const originalBusiness = f.repository.snapshot();
        const agentSeed = f.store.snapshot();
        agentSeed.approvals[approval.id].revoked = true;
        delete Object.values(agentSeed.toolCalls)[0].purchaseCommand;
        const [opKey] = Object.keys(originalBusiness.operations);
        for (const mode of ['missing', 'mismatched', 'valid']) {
            const seed = structuredClone(originalBusiness);
            if (mode === 'missing') delete seed.operations[opKey];
            if (mode === 'mismatched') seed.operations[opKey].requestHash = '0'.repeat(64);
            const restored = legacyRecoveryFixture(purchasePlan, seed, agentSeed);
            const result = await restored.execute(run.id, 'recover');
            assert.equal(result.body.status, mode === 'valid' ? 'SUCCEEDED' : 'UNKNOWN', mode);
            assert.equal(result.body.result.length, mode === 'valid' ? 1 : 0, mode);
            assert.equal(result.body.reserved, mode === 'valid' ? 0 : 2, mode);
            assert.deepEqual(restored.lookups, f.dispatches, mode);
            assert.equal(restored.dispatches.length, 0, mode);
            assert.deepEqual(restored.repository.snapshot().purchases, originalBusiness.purchases, mode);
        }

        const fMulti = legacyRecoveryFixture([...purchasePlan, ...purchasePlan]);
        const multiRun = await fMulti.agent.plan('agent', 'buy', 4);
        await fMulti.agent.approve(multiRun.id, 'admin', '2026-11-08Z');
        assert.equal((await fMulti.execute(multiRun.id, 'original')).body.status, 'UNKNOWN');
        fMulti.setTime('2026-11-08T00:00:00Z');
        const recMulti = await fMulti.execute(multiRun.id, 'recover');
        assert.equal(recMulti.body.status, 'AWAITING_APPROVAL');
        assert.equal(recMulti.body.result.length, 1);
        assert.deepEqual(await fMulti.execute(multiRun.id, 'next'), { status: 409, body: { code: 'APPROVAL_REQUIRED' } });
        assert.equal(fMulti.dispatches.length, 1);
        assert.equal(Object.keys(fMulti.repository.snapshot().purchases).length, 1);
    });

    test('MOCK_VERIFIED Agent: rejected verifier failure, memory lifecycle, snapshot restore, and rollback/postcommit recovery', async () => {
        const fBad = mockFixture([{ tool: 'purchase.create', input: { ...mockProposal, lines: [{ ingredientId: 'beans', quantity: '-1', unitCost: '1' }] } }]);
        const badRun = await fBad.agent.plan('agent', 'bad proposal', 2);
        await fBad.agent.approve(badRun.id, 'admin', '2026-11-08Z');
        assert.equal((await fBad.agent.execute(badRun.id, 'agent')).status, 'FAILED');
        assert.equal(Object.keys(fBad.repository.snapshot().purchases).length, 0);
        await assert.rejects(fBad.agent.execute(badRun.id, 'agent'), /TERMINAL/);

        const fMem = mockFixture([{ tool: 'inventory.read', input: null }, { tool: 'inventory.recommend', input: null }]);
        const eMem = await fMem.agent.plan('agent', 'review', 2);
        assert.equal((await fMem.agent.execute(eMem.id, 'agent')).result.length, 2);
        const memory = await fMem.agent.remember('agent', 'beans run low');
        await fMem.agent.remember('agent', 'beans run low');
        assert.equal((await fMem.agent.learn('agent', memory.id)).learned, true);
        assert.equal((await fMem.agent.retrieve('agent', 'beans')).length, 2);
        assert.equal((await fMem.agent.retrieve('admin', 'beans')).length, 0);
        await assert.rejects(fMem.agent.forget('admin', memory.id), /FORBIDDEN/);
        assert.equal((await fMem.agent.consolidate('agent')).length, 1);
        await fMem.agent.forget('agent', memory.id);
        assert.equal((await fMem.agent.retrieve('agent', '')).length, 0);

        const fSnap = mockFixture([{ tool: 'inventory.read', input: null }]);
        const beforeSnap = fSnap.store.snapshot();
        fSnap.store.injectFault('beforeCommit');
        await assert.rejects(fSnap.agent.remember('agent', 'lost'), /INJECTED/);
        assert.deepEqual(fSnap.store.snapshot(), beforeSnap);
        const kept = await fSnap.agent.remember('agent', 'kept');
        const snapRun = await fSnap.agent.plan('agent', 'read', 1);
        await fSnap.agent.execute(snapRun.id, 'agent');
        const restarted = new AgentWorkflow(new MockAgentRepository(fSnap.store.snapshot()), fSnap.business, new MockLLMProvider(), undefined, mockClock);
        assert.equal((await restarted.retrieve('agent', 'kept'))[0].id, kept.id);
        assert.equal((await restarted.execute(snapRun.id, 'agent')).status, 'SUCCEEDED');

        for (const side of ['business', 'agent']) {
            const f = mockFixture(); const run = await f.agent.plan('agent', 'buy', 2);
            await f.agent.approve(run.id, 'admin', '2026-11-08Z');
            const beforeAgent = f.store.snapshot(); const beforeBusiness = f.repository.snapshot();
            (side === 'business' ? f.repository : f.store).injectFault('beforeCommit');
            await assert.rejects(f.agent.execute(run.id, 'agent'), /INJECTED_beforeCommit/);
            assert.deepEqual(f.repository.snapshot(), beforeBusiness); assert.deepEqual(f.store.snapshot(), beforeAgent);
            assert.equal((await f.agent.execute(run.id, 'agent')).status, 'SUCCEEDED');
        }
        for (const side of ['business', 'agent']) {
            const f = mockFixture(); const run = await f.agent.plan('agent', 'buy', 2);
            await f.agent.approve(run.id, 'admin', '2026-11-08Z');
            (side === 'business' ? f.repository : f.store).injectFault('afterCommit');
            await assert.rejects(f.agent.execute(run.id, 'agent'), /INJECTED_afterCommit/);
            assert.equal((await f.agent.execute(run.id, 'agent')).status, 'SUCCEEDED');
            assert.equal(Object.keys(f.repository.snapshot().purchases).length, 1);
            assert.equal(f.store.snapshot().executions[run.id].spent, 2);
        }
    });
}
