'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = process.env.CAFE_PROJECT_ROOT || 'D:/KLTN/source/cafe-project';
const read = f => fs.readFileSync(path.join(root,f), 'utf8');
const api = read('apps/web/src/api/purchasing.api.ts');
const types = read('apps/web/src/types/purchasing.types.ts');
const ui = read('apps/web/src/pages/admin/AdminPurchasingWorkspace.tsx');
const route = read('apps/api/src/modules/purchase/purchase.route.ts');
const dto = read('apps/api/src/modules/purchase/purchase-receipt-context.service.ts');

const contextType = types.split('export interface PurchasingReceiptContext {')[1]?.split('\n}')[0];
const contextReturn = dto.split('return {')[1]?.split('\n        };')[0];

test('STAFF client has dedicated minimal GET /purchase-orders/:id/receipt-context; ADMIN retains full GET',()=>{
  assert.match(api, /getOrder:async\(id:string\)=>[^\n]*apiClient\.get\(po\(id\)\)/);
  assert.match(api, /getReceiptContext:async\(id:string\)=>[^\n]*apiClient\.get\(po\(id\)\+'\/receipt-context'\)/);
  assert.match(ui, /isAdmin\s*\?\s*purchasingApi\.getOrder\(id\.trim\(\)\)\s*:\s*purchasingApi\.getReceiptContext\(id\.trim\(\)\)/);
  assert.match(ui, /if\('id' in data\)\{setOrder\(data\);setStaffOrder\(null\);\}\s*else\{setOrder\(null\);setStaffOrder\(data\);\}/);
});
test('backend full GET ADMIN-only and receipt-context GET ADMIN+STAFF',()=>{
  assert.match(route, /const canView = \[authenticate, requireRole\(\['ADMIN', 'STAFF'\]\)\]/);
  assert.match(route, /purchaseOrderRoutes\.get\('\/:id',\s*\.\.\.adminOnly/);
  assert.match(route, /purchaseOrderRoutes\.get\('\/:id\/receipt-context',\s*\.\.\.canView/);
});
test('STAFF DTO and Backend allowlisted return exclude financial and supplier data',()=>{
  assert.ok(contextType && contextReturn, 'receipt context declaration and backend projection must exist');
  for(const key of ['unitPrice','currency','supplierName','supplierId','recipientEmail','supplier','invoices','events','invoiceNumber','financialApproval','total','amount']) {
    assert.doesNotMatch(contextType, new RegExp('\\b'+key+'\\s*:'), 'STAFF type exposes '+key);
    assert.doesNotMatch(contextReturn, new RegExp('\\b'+key+'\\s*:'), 'STAFF DTO exposes '+key);
  }
  assert.match(dto, /select:\s*\{[\s\S]*?id:\s*true,[\s\S]*?status:\s*true,[\s\S]*?items:\s*\{/);
  assert.match(contextReturn, /remainingQuantity:\s*Math\.max\(0,/);
});
test('STAFF UI hides price, supplier, invoice, audit screens',()=>{
  assert.match(ui, /\{isAdmin&&order&&<div className="pur-summary">/);
  assert.match(ui, /\{isStaff&&staffOrder&&<div className="pur-summary">/);
  assert.match(ui, /\.filter\(t=>view==='orders'\?t==='po'&&isAdmin\|\|t==='receipt':t==='discrepancy'\|\|isAdmin&&\(t==='return'\|\|t==='invoice'\)\)/);
  assert.match(ui, /\{tab==='invoice'&&isAdmin&&order&&/);
  assert.match(ui, /\{tab==='return'&&isAdmin&&order&&/);
  assert.match(ui, /\{isAdmin&&order&&<PurchaseOrderHistory order=\{order\}\/>\}/);
  assert.match(ui, /\{isAdmin&&<th>Nhà cung cấp<\/th>\}/);
});
test('STAFF retains live receipt and discrepancy action buttons',()=>{
  assert.match(ui, /\{tab==='receipt'&&<div/);
  assert.match(ui, /onClick=\{submitReceipt\}>Xác nhận nhập kho<\/button>/);
  assert.match(ui, /run\(\{label:'Nhập hàng',orderId:id,body,run:\(\)=>purchasingApi\.receipt\(id,body\)\}\)/);
  assert.match(ui, /\{tab==='discrepancy'&&<div/);
  assert.match(ui, /run\(\{label:'Ghi nhận sai lệch',orderId:id,body,run:\(\)=>purchasingApi\.discrepancy\(id,body\)\}\)/);
  assert.match(route, /purchaseOrderRoutes\.post\('\/:id\/receipts',\s*\.\.\.canView/);
  assert.match(route, /purchaseOrderRoutes\.post\('\/:id\/discrepancies',\s*\.\.\.canView/);
});
test('ambiguous result HOLD: no fresh request id, retrieve evidence, same payload retry only',()=>{
  assert.match(ui, /if\(pending\)\{setError\('Còn yêu cầu chưa được xác minh kết quả/);
  assert.match(ui, /setUncertain\(!code \|\| code>=500 \|\| code===408\)/);
  assert.match(ui, /pending\.body as \{requestId\?:string\}/);
  assert.match(ui, /data\.receiptRequestIds\?\?\[\]/);
  assert.match(ui, /data\.discrepancyRequestIds\?\?\[\]/);
  assert.match(ui, /Xác nhận thử lại cùng requestId \/ payload/);
  assert.match(ui, /Thiếu chứng cứ requestId để xác định kết quả\. Không tự thử lại; cần ADMIN đối soát trước/);
});
test('REQUIRED: STAFF receipt draft maps purchaseOrderItemId to normalized item.id before submitting',()=>{
  const normalized = ui.split('const receiptOrder=isAdmin?order:')[1]?.split('const remaining=')[0];
  const submit = ui.split('function submitReceipt(){')[1]?.split('function submitInvoice(){')[0];
  assert.ok(normalized && submit);
  assert.match(normalized, /id:i\.purchaseOrderItemId\s*,\s*ingredientId:i\.ingredientId/,
    'STAFF receipt-context items require normalized id from purchaseOrderItemId');
  assert.match(submit, /receiptOrder\.items\.find\(i=>i\.id===id\)/);
  assert.match(submit, /const id=receiptOrder\.id,body:PurchasingReceipt/);
});test('REQUIRED: backend context supplies idempotency evidence fields UI expects',()=>{
  for(const key of ['receiptRequestIds','discrepancyRequestIds']){
    assert.match(contextReturn, new RegExp('\\b'+key+'\\s*:'), 'Backend must return '+key+' to permit safe reconciliation');
  }
});


test('STAFF receipt/discrepancy WRITE responses use redacted projections, not full PO',()=>{
  assert.match(route, /req\.user!\.role === 'STAFF' \? staffReceiptResult\(result, req\.body\.requestId, req\.user!\.id\) : result/);
  assert.match(route, /req\.user!\.role === 'STAFF' \? staffDiscrepancyResult\(result, req\.body\.requestId\) : result/);
  const receiptResult = dto.split('export const staffReceiptResult =')[1]?.split('export const staffDiscrepancyResult =')[0];
  const discrepancyResult = dto.split('export const staffDiscrepancyResult =')[1];
  assert.ok(receiptResult && discrepancyResult);
  assert.match(receiptResult, /row\.receivedBy === actorId/);
  for (const s of [receiptResult,discrepancyResult]) {
    for(const field of ['supplierName','recipientEmail','unitPrice','invoiceNumber','events','currency','purchaseRequestId']){
      assert.doesNotMatch(s, new RegExp('\\b'+field+'\\s*:'), 'STAFF write result leaks '+field);
    }
  }
});
test('requestId reconciliation scoped to current actor and PO',()=>{
  assert.match(dto, /purchaseOrderId: order\.id, receivedBy: actor\.id/);
  assert.match(dto, /purchaseOrderId: order\.id, actorId: actor\.id/);
  assert.match(dto, /receiptRequestIds: ownReceipts\.flatMap/);
  assert.match(dto, /discrepancyRequestIds: ownDiscrepancies\.map/);
});
