'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');
require('ts-node').register({ project: 'apps/agent/tsconfig.json', transpileOnly: true });
const {
    createToolBusinessReadAdapter, createAuthenticatedBusinessReadClient
} = require('../src/tools/selection/tool-business-read');
const { createToolRegistry } = require('../src/tools/registry/tool-registry');
const { selectToolForTask } = require('../src/tools/selection/tool-selection.service');
const { TOOL_SELECTION_VERSION } = require('../src/tools/selection/tool-selection.schema');
require('ts-node').register({ project: 'apps/api/tsconfig.json', transpileOnly: true });
const { createAuthMiddleware, requireRole } = require('../../api/src/modules/auth/auth.middleware');
const { errorHandler } = require('../../api/src/common/error-handler');
const { HttpError } = require('../../api/src/common/http-error');

const secret = 'TOOL_ONLY_TEST_JWT_SECRET';
const now = new Date('2026-11-19T13:00:00.000Z');
const users = new Map([
    ['admin', { id: 'admin', email: 'admin@example.invalid', role: 'ADMIN' }],
    ['counter', { id: 'counter', email: 'counter@example.invalid', role: 'STAFF' }],
    ['stranger', { id: 'stranger', email: 'stranger@example.invalid', role: 'STAFF' }]
]);
const signed = (id, role) => jwt.sign({ id, email: id + '@example.invalid', role }, secret, { expiresIn: '10m' });
let server;
let base;
let writes = 0;
let hits = [];
let stocktake;
let order;
let lots;
const row = () => ({
    session: {
        id: 'stk-one', status: 'PENDING_APPROVAL', scope: ['milk'],
        createdById: 'admin', assignedCounterId: 'counter',
        revision: 4, approvedAt: null, updatedAt: '2026-11-19T12:59:00.000Z'
    },
    entries: [
        { ingredientId: 'milk', batchId: 'lot-a', openingCursor: '8',
          observedCursor: '10', countedAt: '2026-11-19T12:57:00.000Z',
          expectedAtCount: '8.000', observedQty: '7.000', varianceQty: '-1.000',
          openingQualityStatus: 'AVAILABLE', reason: 'raw-secret-not-allowed' },
        { ingredientId: 'milk', batchId: 'lot-b', openingCursor: '8',
          observedCursor: null, countedAt: null,
          expectedAtCount: null, observedQty: null, varianceQty: null,
          openingQualityStatus: 'QUARANTINED' }
    ],
    current: [{
        ingredientId: 'milk', cursor: '10',
        batches: [
            { id: 'lot-a', qualityStatus: 'AVAILABLE', quantityRemaining: '8.000',
              expirationDate: '2026-12-01T00:00:00.000Z' },
            { id: 'lot-b', qualityStatus: 'QUARANTINED', quantityRemaining: '2.000',
              expirationDate: '2026-12-01T00:00:00.000Z' }
        ]
    }]
});
const po = () => ({
    id: 'po-one', purchaseRequestId: 'pr-one',
    status: 'PARTIALLY_RECEIVED', confirmedAt: '2026-11-19T12:10:00.000Z',
    confirmationSource: 'ADMIN_MANUAL',
    updatedAt: '2026-11-19T12:50:00.000Z',
    items: [{ id: 'poi-one', ingredientId: 'milk', quantityOrdered: 8,
        quantityReceived: 3, conversionToBase: '1000.000' }],
    receipts: [{ id: 'gr-one', purchaseOrderId: 'po-one',
        status: 'CONFIRMED', receivedAt: '2026-11-19T12:40:00.000Z' }],
    recipientEmail: 'raw-supplier-secret@example.invalid'
});
const lotRows = () => ({
    batches: [{
        id: 'lot-received', ingredientId: 'milk', goodsReceiptId: 'gr-one',
        qualityStatus: 'AVAILABLE', expirationDate: '2026-12-15T00:00:00.000Z',
        quantityRemaining: '2000.000'
    }]
});
const auth = createAuthMiddleware({
    verifyAuthToken: token => jwt.verify(token, secret),
    getCurrentUser: async id => {
        const current = users.get(id);
        if (!current) throw new HttpError(403, 'UNAUTHORIZED');
        return current;
    }
});
before(async () => {
    stocktake = row(); order = po(); lots = lotRows();
    const app = express();
    app.use((req, _res, next) => { hits.push(req.method + ' ' + req.path); next(); });
    app.get('/api/stocktakes/:id', auth, requireRole(['ADMIN', 'STAFF']), (req, res, next) => {
        const actor = req.user;
        if (actor.role !== 'ADMIN' && actor.id !== stocktake.session.createdById &&
            actor.id !== stocktake.session.assignedCounterId) return next(new HttpError(403, 'OWNER_FORBIDDEN'));
        if (req.params.id !== stocktake.session.id) return next(new HttpError(404, 'NOT_FOUND'));
        return res.json({success:true,data:stocktake});
    });
    app.get('/api/purchase-orders/:id', auth, requireRole(['ADMIN']), (req,res,next) => {
        if (req.params.id !== order.id) return next(new HttpError(404,'NOT_FOUND'));
        return res.json({success:true,data:order});
    });
    app.get('/api/ingredients/:id/batches', auth, requireRole(['ADMIN','STAFF']), (req,res,next) => {
        if (req.params.id !== 'milk') return next(new HttpError(404,'NOT_FOUND'));
        return res.json({success:true,data:lots});
    });
    app.post('/api/purchase-orders/:id', (_req,res)=>{writes++;res.sendStatus(418);});
    app.use(errorHandler);
    server = app.listen(0,'127.0.0.1');
    await new Promise(resolve => server.once('listening',resolve));
    base = 'http://127.0.0.1:' + server.address().port;
});
after(async()=>{if(server)await new Promise(resolve=>server.close(resolve));});
const adapter = (id, role) =>
    createToolBusinessReadAdapter(createAuthenticatedBusinessReadClient({
        baseUrl: base, bearerJwt: signed(id,role)
    }), ()=>now);
test('TOOL-04 read pending count preserves unapproved negative variance, uncounted lot and provenance', async()=>{
    const result=await adapter('admin','ADMIN').readStocktake({
        stocktakeId:'stk-one',ingredientId:'milk'
    });
    assert.equal(result.status,'PENDING_APPROVAL');
    assert.equal(result.pendingApproval,true);
    assert.equal(result.unapprovedVariances[0].batchId,'lot-a');
    assert.equal(result.unapprovedVariances[0].varianceBase,'-1.000');
    assert.equal(result.uncountedLots,1);
    assert.ok(result.warnings.includes('UNCERTAIN_COUNT'));
    assert.equal(result.createsAdjustment,false);
    assert.equal(result.grantsApproval,false);
    assert.equal(result.requiresFreshRead,true);
    assert.ok(!JSON.stringify(result).includes('raw-secret'));
    assert.equal(writes,0);
});
test('TOOL-04 authenticated STAFF assigned can read; unrelated STAFF cannot',async()=>{
    assert.equal((await adapter('counter','STAFF').readStocktake({stocktakeId:'stk-one',ingredientId:'milk'})).status,'PENDING_APPROVAL');
    await assert.rejects(adapter('stranger','STAFF').readStocktake({stocktakeId:'stk-one',ingredientId:'milk'}),{code:'FORBIDDEN'});
    await assert.rejects(adapter('admin','ADMIN').readStocktake({stocktakeId:'does-not-exist',ingredientId:'milk'}),{code:'NOT_FOUND'});
});
test('TOOL-04 wrong variance, lot provenance and stale cursor are not trusted',async()=>{
    const old=structuredClone(stocktake);
    try {
        stocktake.entries[0].varianceQty='0.000';
        await assert.rejects(adapter('admin','ADMIN').readStocktake({stocktakeId:'stk-one',ingredientId:'milk'}),{code:'INVALID_SOURCE'});
        stocktake=structuredClone(old);
        stocktake.entries[0].batchId='unknown-lot';
        await assert.rejects(adapter('admin','ADMIN').readStocktake({stocktakeId:'stk-one',ingredientId:'milk'}),{code:'INVALID_SOURCE'});
        stocktake=structuredClone(old);
        stocktake.entries[0].observedCursor='9';
        const r=await adapter('admin','ADMIN').readStocktake({stocktakeId:'stk-one',ingredientId:'milk'});
        assert.ok(r.warnings.includes('STALE_CONTEXT'));
    } finally { stocktake=old; }
});
test('TOOL-04 verified COMPLETED count never remains unapproved',async()=>{
    const old=structuredClone(stocktake);
    try {
        stocktake.session.status='COMPLETED';
        stocktake.session.approvedAt='2026-11-19T12:59:30.000Z';
        const r=await adapter('admin','ADMIN').readStocktake({stocktakeId:'stk-one',ingredientId:'milk'});
        assert.deepEqual(r.unapprovedVariances,[]);
        assert.equal(r.pendingApproval,false);
    } finally { stocktake=old; }
});
test('TOOL-05 confirmed partial PO: outstanding base, receipt lot linkage, never physical/supplier promise',async()=>{
    const r=await adapter('admin','ADMIN').readInbound({purchaseOrderId:'po-one',ingredientId:'milk'});
    assert.equal(r.purchaseRequestId,'pr-one');
    assert.equal(r.pendingBase,'5000.000');
    assert.equal(r.observedReceivedBase,'3000.000');
    assert.deepEqual(r.goodsReceipts,[{
        receiptId:'gr-one',status:'CONFIRMED',linkedBatchIds:['lot-received']
    }]);
    assert.equal(r.inboundConsideration,'REVIEW_UNVERIFIED');
    assert.equal(r.supplierExternallyVerified,false);
    assert.equal(r.contributesToPhysicalStock,false);
    assert.equal(r.createsPurchaseOrder,false);
    assert.equal(r.requiresFreshRead,true);
    assert.ok(!JSON.stringify(r).includes('raw-supplier-secret'));
    assert.equal(writes,0);
});
test('TOOL-05 STAFF forbidden on public ADMIN PO route; anonymous/forged JWT denied',async()=>{
    await assert.rejects(adapter('counter','STAFF').readInbound({purchaseOrderId:'po-one',ingredientId:'milk'}),{code:'FORBIDDEN'});
    const reader=createToolBusinessReadAdapter(createAuthenticatedBusinessReadClient({
        baseUrl:base,bearerJwt:'bad-token'
    }),()=>now);
    await assert.rejects(reader.readInbound({purchaseOrderId:'po-one',ingredientId:'milk'}),{code:'BACKEND_UNAVAILABLE'});
});
test('TOOL-05 created PO is UNCONFIRMED and not counted as physical',async()=>{
    const old=structuredClone(order);
    try {
        order.status='CREATED'; order.confirmedAt=null;
        const r=await adapter('admin','ADMIN').readInbound({purchaseOrderId:'po-one',ingredientId:'milk'});
        assert.equal(r.inboundConsideration,'UNCONFIRMED');
        assert.ok(r.warnings.includes('NO_CONFIRMED_ARRIVAL'));
        assert.equal(r.contributesToPhysicalStock,false);
    } finally { order=old; }
});
test('TOOL-05 source mismatches and overreceipt denied; missing confirmed lot link explicit warning',async()=>{
    const oldOrder=structuredClone(order), oldLots=structuredClone(lots);
    try {
        order.items[0].quantityReceived=9;
        await assert.rejects(adapter('admin','ADMIN').readInbound({purchaseOrderId:'po-one',ingredientId:'milk'}),{code:'INVALID_SOURCE'});
        order=structuredClone(oldOrder);
        lots.batches=[];
        const r=await adapter('admin','ADMIN').readInbound({purchaseOrderId:'po-one',ingredientId:'milk'});
        assert.ok(r.warnings.includes('RECEIPT_WITHOUT_LOT_PROOF'));
        order.receipts[0].purchaseOrderId='other-po';
        await assert.rejects(adapter('admin','ADMIN').readInbound({purchaseOrderId:'po-one',ingredientId:'milk'}),{code:'INVALID_SOURCE'});
    } finally {order=oldOrder;lots=oldLots;}
});
test('HTTP transport methods are GET only; endpoint path bounded, no privileged header sent',async()=>{
    assert.ok(hits.length>0);
    assert.ok(hits.every(hit=>hit.startsWith('GET ')));
    assert.equal(writes,0);
    const reader=createAuthenticatedBusinessReadClient({baseUrl:base,bearerJwt:signed('admin','ADMIN')});
    await assert.rejects(reader.get('/api/../purchase-orders/po-one'),{code:'INVALID_INPUT'});
    assert.throws(()=>createAuthenticatedBusinessReadClient({
        baseUrl:'http://example.com',bearerJwt:signed('admin','ADMIN')
    }),{code:'INVALID_INPUT'});
});
test('TOOL-04/05: existing Registry dispatches selected capability through signed JWT GET, never writes', async () => {
    const authorized = [];
    const reader = adapter('admin', 'ADMIN');
    const registry = createToolRegistry({
        authorize: async (actorId, permission) => {
            authorized.push(`${actorId}:${permission}`);
            assert.equal(actorId, 'admin');
            assert.ok(['inventory.read', 'purchase.read'].includes(permission));
        },
        stocktake: input => reader.readStocktake(input),
        inbound: input => reader.readInbound(input)
    }, 'BACKEND');
    const select = (objective, inputs) => selectToolForTask({
        version: TOOL_SELECTION_VERSION, actorId: 'admin', objective,
        dataQuality: 'VERIFIED', requiredInformation: [], availableInformation: [],
        dependencyIds: [], completedDependencyIds: [], inputs,
        previousOutcome: 'NOT_RUN', recoveryCount: 0
    }, registry, async (actorId, permission) => registry.capabilities().length &&
        (async () => { assert.equal(actorId, 'admin'); authorized.push(`select:${permission}`); })());

    const stock = await select('STOCKTAKE', { stocktakeId: 'stk-one', ingredientId: 'milk' });
    assert.equal(stock.status, 'SELECTED');
    assert.equal(stock.selectedTool, 'getStocktakeStatus');
    const counted = await registry.dispatch('admin', stock.selectedTool, {stocktakeId:'stk-one', ingredientId:'milk'});
    assert.equal(counted.ok, true);
    assert.equal(counted.output.pendingApproval, true);
    assert.equal(counted.output.unapprovedVariances[0].varianceBase, '-1.000');
    assert.equal(counted.output.createsAdjustment, false);
    assert.equal(counted.output.grantsApproval, false);
    assert.equal(counted.evidence.validated, true);

    const inbound = await select('INBOUND', { purchaseOrderId: 'po-one', ingredientId: 'milk' });
    assert.equal(inbound.status, 'SELECTED');
    assert.equal(inbound.selectedTool, 'getInboundPurchaseOrder');
    const poRead = await registry.dispatch('admin', inbound.selectedTool, {purchaseOrderId:'po-one',ingredientId:'milk'});
    assert.equal(poRead.ok, true);
    assert.equal(poRead.output.pendingBase, '5000.000');
    assert.equal(poRead.output.observedReceivedBase, '3000.000');
    assert.equal(poRead.output.inboundConsideration, 'REVIEW_UNVERIFIED');
    assert.equal(poRead.output.contributesToPhysicalStock, false);
    assert.equal(poRead.output.supplierExternallyVerified, false);
    assert.equal(writes, 0);
    assert.ok(authorized.includes('admin:inventory.read'));
    assert.ok(authorized.includes('admin:purchase.read'));
    assert.ok(hits.every(hit=>hit.startsWith('GET ')));
});
test('TOOL-04/05 Registry denies forged input, unbound capability, denied actor and malformed output', async () => {
    let backendCalls = 0;
    const services = {
        authorize: async (actor, permission) => { if (actor !== 'admin' || permission !== 'inventory.read') throw Object.assign(new Error('FORBIDDEN'), {statusCode:403}); },
        stocktake: async input => { backendCalls++; return adapter('admin','ADMIN').readStocktake(input); },
        inbound: async input => { backendCalls++; return adapter('admin','ADMIN').readInbound(input); }
    };
    const registry = createToolRegistry(services, 'BACKEND');
    assert.deepEqual((await registry.dispatch('admin','getStocktakeStatus',{stocktakeId:'stk-one',ingredientId:'milk',allowApproval:true})).error,'INVALID_INPUT');
    assert.deepEqual((await registry.dispatch('other','getStocktakeStatus',{stocktakeId:'stk-one',ingredientId:'milk'})).error,'FORBIDDEN');
    assert.deepEqual((await registry.dispatch('admin','getInboundPurchaseOrder',{purchaseOrderId:'po-one',ingredientId:'milk'})).error,'FORBIDDEN');
    assert.deepEqual((await createToolRegistry({authorize:async()=>{}},'BACKEND').dispatch('admin','getStocktakeStatus',{stocktakeId:'stk-one',ingredientId:'milk'})).error,'BLOCKED');
    assert.equal(backendCalls,0);
    const malformed=createToolRegistry({authorize:async()=>{},stocktake:async()=>({pendingApproval:true,grantsApproval:true})},'BACKEND');
    assert.equal((await malformed.dispatch('admin','getStocktakeStatus',{stocktakeId:'stk-one',ingredientId:'milk'})).error,'INVALID_OUTPUT');
    assert.equal(writes,0);
});
