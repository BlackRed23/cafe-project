'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const webRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(__dirname, '..', '..', '..');

function loadTs(absPath, mocks = {}) {
  const output = ts.transpileModule(fs.readFileSync(absPath, 'utf8'), {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true
    }
  }).outputText;
  const mod = { exports: {} };
  new Function('require', 'module', 'exports', output)(
    specifier => {
      if (specifier in mocks) return mocks[specifier];
      throw new Error('Unexpected import: ' + specifier);
    },
    mod,
    mod.exports
  );
  return mod.exports;
}

const notifMod = loadTs(path.join(webRoot, 'src/components/admin/agentNotification.ts'));
const redactMod = loadTs(path.join(repoRoot, 'apps/agent/src/services/security/agent-log-redaction.ts'));

test('TC01: Standard PR created produces complete notification with item, stock, qty, supplier, cost and PR link', () => {
  const log = {
    id: 'log-std-1',
    action: 'AGENT_PENDING_PR_CREATED',
    status: 'SUCCESS',
    result: 'SUCCESS',
    purchaseRequestId: 'pr-std-01',
    purchaseRequestCode: 'AI-11111111-1111-4111-8111-111111111111',
    createdAt: '2026-12-15T06:00:00.000Z',
    output: {
      purchaseRequestId: 'pr-std-01',
      requestNumber: 'AI-11111111-1111-4111-8111-111111111111',
      status: 'PENDING',
      prMode: 'STANDARD',
      prType: 'PR_CREATED_STANDARD',
      itemCount: 1,
      itemType: 'PRODUCT',
      itemName: 'Highlands Full City Roast',
      sku: 'PKG-06',
      availableStock: 15,
      minThreshold: 30,
      quantity: 20,
      unit: 'gói',
      supplierId: 'sup-01',
      supplierName: 'SUP-01',
      estimatedTotalCost: 4800000
    }
  };
  const n = notifMod.buildAgentNotification(log);
  assert.ok(n);
  assert.equal(n.id, 'pr-created-pr-std-01');
  assert.equal(n.type, 'agent_success');
  assert.equal(n.title, 'AI Agent đã tạo yêu cầu nhập hàng');
  assert.match(n.description, /Highlands Full City Roast \(PKG-06\)/);
  assert.match(n.description, /15\/30 gói/);
  assert.match(n.description, /Đề xuất nhập: 20 gói/);
  assert.match(n.description, /SUP-01/);
  assert.match(n.description, /4\.800\.000đ/);
  assert.match(n.description, /Chờ ADMIN duyệt/);
  assert.equal(n.actionUrl, '/admin/purchase-requests/pr-std-01');
  assert.equal(n.actionLabel, 'Xem yêu cầu nhập hàng');
});

test('TC02: Preliminary PR with supplier shows verification notice for ADMIN', () => {
  const log = {
    id: 'log-prelim-1',
    action: 'AGENT_PENDING_PR_CREATED',
    status: 'SUCCESS',
    result: 'SUCCESS',
    purchaseRequestId: 'pr-prelim-01',
    createdAt: '2026-12-15T06:00:00.000Z',
    output: {
      purchaseRequestId: 'pr-prelim-01',
      requestNumber: 'AI-PRELIM-22222222-2222-4222-8222-222222222222',
      status: 'PENDING',
      prMode: 'PRELIMINARY',
      prType: 'PR_CREATED_PRELIMINARY',
      itemCount: 1,
      itemName: 'Highlands Full City Roast',
      sku: 'PKG-06',
      availableStock: 15,
      minThreshold: 30,
      quantity: 20,
      unit: 'gói',
      supplierId: 'sup-01',
      supplierName: 'SUP-01',
      supplierHoldReason: 'PRELIMINARY_NO_CONSUMPTION_HISTORY',
      verificationNote: 'Cần ADMIN xác minh khả năng cung ứng và hạn sử dụng trước khi duyệt.'
    }
  };
  const n = notifMod.buildAgentNotification(log);
  assert.ok(n);
  assert.equal(n.title, 'AI Agent đã tạo yêu cầu nhập hàng sơ bộ');
  assert.match(n.description, /AI Agent đã lập yêu cầu nhập 20 gói/);
  assert.match(n.description, /xác minh khả năng cung ứng và hạn sử dụng/);
  assert.equal(n.actionUrl, '/admin/purchase-requests/pr-prelim-01');
});

test('TC03: Preliminary PR without supplier prompts ADMIN to assign supplier', () => {
  const log = {
    id: 'log-prelim-nosup',
    action: 'AGENT_PENDING_PR_CREATED',
    status: 'SUCCESS',
    result: 'SUCCESS',
    purchaseRequestId: 'pr-prelim-02',
    createdAt: '2026-12-15T06:00:00.000Z',
    output: {
      purchaseRequestId: 'pr-prelim-02',
      status: 'PENDING',
      prMode: 'PRELIMINARY',
      prType: 'PR_CREATED_PRELIMINARY',
      itemCount: 1,
      itemName: 'Trà Ô Long đóng gói',
      availableStock: 5,
      minThreshold: 20,
      quantity: 15,
      unit: 'hộp',
      supplierId: null,
      supplierName: null,
      supplierHoldReason: 'NO_ELIGIBLE_SUPPLIER'
    }
  };
  const n = notifMod.buildAgentNotification(log);
  assert.ok(n);
  assert.equal(n.type, 'warning');
  assert.equal(n.title, 'AI Agent đã tạo yêu cầu nhập hàng sơ bộ');
  assert.match(n.description, /Chưa có nhà cung cấp phù hợp\. Cần ADMIN bổ sung nhà cung cấp trước khi duyệt\./);
  assert.equal(n.actionUrl, '/admin/purchase-requests/pr-prelim-02');
});

test('TC04 & TC05: Accepted / LangGraph SUCCEEDED / Failed / Unconfirmed never emit PR created', () => {
  const accepted = notifMod.buildAgentNotification({
    id: 'log-acc', action: 'AGENT_INVENTORY_EVENT_ACCEPTED', status: 'SUCCESS', result: 'SUCCESS',
    productName: 'PKG-06', createdAt: '2026-12-15T06:00:00.000Z', output: {}
  });
  assert.equal(accepted.title, 'AI Agent đang đánh giá nhu cầu nhập hàng');

  const langgraphOnly = notifMod.buildAgentNotification({
    id: 'log-lg', action: 'AGENT_LANGGRAPH_PRODUCT_READONLY', status: 'SUCCESS', result: 'SUCCESS',
    reason: 'INVENTORY_OBSERVATION_VERIFIED', createdAt: '2026-12-15T06:00:00.000Z', output: { status: 'SUCCEEDED' }
  });
  assert.equal(langgraphOnly, null);

  const failed = notifMod.buildAgentNotification({
    id: 'log-fail', action: 'AGENT_BUSINESS_EVENT_SCOPE_FAILED', status: 'FAILED', result: 'FAILED',
    productName: 'PKG-06', createdAt: '2026-12-15T06:00:00.000Z', output: { reason: 'PROVIDER_TIMEOUT' }
  });
  assert.equal(failed.title, 'Chưa hoàn tất phân tích nhập hàng');

  const unconfirmed = notifMod.buildAgentNotification({
    id: 'log-unc', action: 'AGENT_PENDING_PR_HELD', status: 'SKIPPED', result: 'SKIPPED',
    reason: 'DRAFT_VERIFICATION_UNCONFIRMED', productName: 'PKG-06', createdAt: '2026-12-15T06:00:00.000Z', output: {}
  });
  assert.equal(unconfirmed.title, 'Chưa xác nhận được kết quả tạo yêu cầu');
});

test('TC06, TC09, TC10: Open PR duplicate, Cancel recommendation, and Cancel confirmed map accurately', () => {
  const dup = notifMod.buildAgentNotification({
    id: 'log-dup', action: 'SCAN_INVENTORY', status: 'SKIPPED', result: 'SKIPPED_DUPLICATE',
    reason: 'ACTIVE_PR_EXISTS', productName: 'PKG-06', createdAt: '2026-12-15T06:00:00.000Z', output: {}
  });
  assert.equal(dup.title, 'Không tạo yêu cầu trùng');

  const cancelRec = notifMod.buildAgentNotification({
    id: 'log-crec', action: 'PR_CANCEL_RECOMMENDED', status: 'SUCCESS', result: 'RECOMMENDED',
    purchaseRequestId: 'pr-1', productName: 'PKG-06', createdAt: '2026-12-15T06:00:00.000Z',
    output: { purchaseRequestId: 'pr-1' }
  });
  assert.equal(cancelRec.title, 'AI Agent đề xuất hủy yêu cầu nhập hàng');
  assert.equal(cancelRec.actionUrl, '/admin/purchase-requests/pr-1');

  const cancelOk = notifMod.buildAgentNotification({
    id: 'log-cok', action: 'PR_CANCEL_CONFIRMED', status: 'SUCCESS', result: 'SUCCESS',
    purchaseRequestId: 'pr-1', createdAt: '2026-12-15T06:00:00.000Z',
    output: { purchaseRequestId: 'pr-1' }
  });
  assert.equal(cancelOk.title, 'Đã hủy yêu cầu nhập hàng theo đề xuất');
});

test('TC11: Multi-item standard PR emits single consolidated notification with PR code, supplier, count and cost', () => {
  const multi = notifMod.buildAgentNotification({
    id: 'log-multi',
    action: 'AGENT_PENDING_PR_CREATED',
    status: 'SUCCESS',
    result: 'SUCCESS',
    purchaseRequestId: 'pr-multi-01',
    createdAt: '2026-12-15T06:00:00.000Z',
    output: {
      purchaseRequestId: 'pr-multi-01',
      requestNumber: 'AI-33333333-3333-4333-8333-333333333333',
      status: 'PENDING',
      prMode: 'STANDARD',
      prType: 'PR_CREATED_STANDARD',
      itemCount: 3,
      supplierName: 'SUP-01',
      estimatedTotalCost: 12500000
    }
  });
  assert.ok(multi);
  assert.equal(multi.id, 'pr-created-pr-multi-01');
  assert.equal(multi.title, 'AI Agent đã tạo yêu cầu nhập hàng');
  assert.match(multi.description, /AI-33333333-3333-4333-8333-333333333333/);
  assert.match(multi.description, /SUP-01/);
  assert.match(multi.description, /3 mặt hàng/);
  assert.match(multi.description, /12\.500\.000đ/);
});

test('Redaction preserves safe PR creation fields while stripping secrets', () => {
  const sanitized = redactMod.sanitizePublicAgentLog({
    id: 'log-red-1',
    action: 'AGENT_PENDING_PR_CREATED',
    status: 'SUCCESS',
    result: 'SUCCESS',
    purchaseRequestId: 'pr-123',
    purchaseRequestCode: 'AI-PRELIM-11111111-1111-4111-8111-111111111111',
    scanSessionId: 'event_' + 'a'.repeat(48),
    createdAt: '2026-12-15T06:00:00.000Z',
    output: {
      purchaseRequestId: 'pr-123',
      requestNumber: 'AI-PRELIM-11111111-1111-4111-8111-111111111111',
      prType: 'PR_CREATED_PRELIMINARY',
      prMode: 'PRELIMINARY',
      itemName: 'Highlands Full City Roast',
      sku: 'PKG-06',
      availableStock: 15,
      minThreshold: 30,
      quantity: 20,
      unit: 'gói',
      supplierName: 'SUP-01',
      estimatedTotalCost: 4800000,
      graphId: 'b'.repeat(64),
      secretToken: 'Bearer super-secret-value'
    }
  });
  assert.equal(sanitized.purchaseRequestCode, 'AI-PRELIM-11111111-1111-4111-8111-111111111111');
  assert.equal(sanitized.scanSessionId, 'event_' + 'a'.repeat(48));
  assert.equal(sanitized.output.prType, 'PR_CREATED_PRELIMINARY');
  assert.equal(sanitized.output.itemName, 'Highlands Full City Roast');
  assert.equal(sanitized.output.unit, 'gói');
  assert.equal(sanitized.output.estimatedTotalCost, 4800000);
  assert.equal(sanitized.output.graphId, 'b'.repeat(64));
  assert.equal(Object.hasOwn(sanitized.output, 'secretToken'), false);
});
