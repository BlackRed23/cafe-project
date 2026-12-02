'use strict';
/**
 * F2-only adaptation of G2's old in-memory mock to the NEW Backend Ingredient
 * read contract. Does NOT edit the G2-owned original source or touch any DB.
 * Report separately from the original G2 suite (original still 3 fixture FAIL).
 */
const fs=require('node:fs');
const path=require('node:path');
const Module=require('node:module');
const assert=require('node:assert/strict');
const original=path.resolve(__dirname,'../../agent/tests/security-auth-approval.test.cjs');
let source=fs.readFileSync(original,'utf8');
function replaceOnce(oldText,newText){
    assert.equal(source.split(oldText).length-1,1,'G2 mock changed; adapt explicitly');
    source=source.replace(oldText,newText);
}
replaceOnce(
    "id: 'ingredient', baseUnit: 'ml', isActive: true, deletedAt: null, updatedAt: new Date('2020-01-01'),",
    "id: 'ingredient', baseUnit: 'ml', isActive: true, deletedAt: null, updatedAt: new Date('2020-01-01'),\n"+
    "            rowVersion: 0, movementCursor: 0n, quantity: new ActualPrisma.Decimal(0),\n"+
    "            reserved: new ActualPrisma.Decimal(0), minThreshold: new ActualPrisma.Decimal(10), batches: [],");
replaceOnce(
    "        purchaseOrderItem: { findFirst: async () => null },",
    "        purchaseOrderItem: { findFirst: async () => null, findMany: async () => [] },\n"+
    "        stockCount: { findFirst: async () => null },\n"+
    "        purchaseRequestItem: { findFirst: async ({where}) =>\n"+
    "            [...requests.values()].find(r => ['PENDING','APPROVED','SENT'].includes(r.status) &&\n"+
    "                r.items.some(i => i.ingredientId === where.ingredientId))?.items[0] ?? null },\n"+
    "        agentLog: { create: async ({data}) => ({id:'fixture-audit',...data}) },");
const mod=new Module(original,module);
mod.filename=original;
mod.paths=Module._nodeModulePaths(path.dirname(original));
console.log('F2_G2_ADAPTED_FIXTURE_ONLY no persistent DB writes');
mod._compile(source,original);
