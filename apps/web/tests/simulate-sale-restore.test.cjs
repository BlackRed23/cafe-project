const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

const root = path.resolve(__dirname, '..');

function loadTs(relative, mocks = {}) {
  const file = path.join(root, relative);
  const output = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
  }).outputText;
  const mod = { exports: {} };
  new Function('require', 'module', 'exports', output)(
    (specifier) => {
      if (specifier in mocks) return mocks[specifier];
      if (specifier === 'react' || specifier === 'react/jsx-runtime') {
        return require(specifier);
      }
      throw new Error('Unexpected import in isolated test: ' + specifier);
    },
    mod,
    mod.exports,
  );
  return mod.exports;
}

const presentation = loadTs('src/features/simulate-sale/simulateSaleRestore.presentation.ts');
const { RestoreOutcomePanel } = loadTs(
  'src/features/simulate-sale/RestoreOutcomePanel.tsx',
  { './simulateSaleRestore.presentation': presentation },
);

const makeRow = (id, productId, productName, qty, unit = 'gói') => ({
  transactionId: id,
  productId,
  productName,
  decreasedQuantity: qty,
  unit,
  createdAt: '2026-12-15T04:00:00.000Z',
});

const makeResult = (overrides = {}) => ({
  transactionId: 'tx-1',
  restoreTransactionId: 'rtx-1',
  productId: 'prod-1',
  inventoryId: 'inv-1',
  productName: 'Cà phê hạt Arabica',
  productSku: 'ARB-250',
  unit: 'gói',
  productIsActive: true,
  stockKind: 'PRODUCT',
  decreasedQuantity: 10,
  stockBeforeRestore: 120,
  restoredStock: 130,
  restored: true,
  ...overrides,
});

test('aggregates multiple restores of same product/stockKind/unit without summing restoredStock', () => {
  const rows = [
    makeRow('tx-1', 'prod-1', 'Cà phê hạt Arabica', 10, 'gói'),
    makeRow('tx-2', 'prod-1', 'Cà phê hạt Arabica', 15, 'gói'),
  ];
  const results = [
    makeResult({
      transactionId: 'tx-1',
      decreasedQuantity: 10,
      restoredStock: 125,
      agentEvaluation: {
        status: 'DISPATCHED',
        sourceId: 'src-1',
        message: 'Đã gửi biến động kho tới AI Agent',
      },
    }),
    makeResult({
      transactionId: 'tx-2',
      restoreTransactionId: 'rtx-2',
      decreasedQuantity: 15,
      restoredStock: 140,
      agentEvaluation: {
        status: 'STOCK_SUFFICIENT',
        sourceId: 'src-2',
        message: 'Tồn kho đủ',
      },
    }),
  ];

  const outcome = presentation.buildRestoreBatchOutcome({
    requestedRows: rows,
    completedResults: results,
  });

  assert.equal(outcome.confirmedCount, 2);
  assert.equal(outcome.totalRequested, 2);
  assert.equal(outcome.productGroups.length, 1);
  assert.equal(outcome.productGroups[0].totalRestoredQuantity, 25);
  assert.equal(outcome.productGroups[0].latestRestoredStock, 140);
  assert.equal(outcome.agentSummaries.length, 2);
  assert.match(outcome.agentSummaries[0].text, /1 lượt; đang chờ phân tích/);

  const collapsedHtml = renderToStaticMarkup(
    React.createElement(RestoreOutcomePanel, { outcome, onClose: () => {} }),
  );
  assert.match(collapsedHtml, /Đã khôi phục 2\/2 giao dịch/);
  assert.match(collapsedHtml, /\+25 gói/);
  assert.match(collapsedHtml, /Tồn thành phẩm hiện tại/);
  assert.match(collapsedHtml, /140 gói/);
  assert.match(collapsedHtml, /Chi tiết từng giao dịch \(2\)/);
  assert.match(collapsedHtml, /aria-expanded="false"/);
  assert.doesNotMatch(collapsedHtml, />#1</);
  assert.doesNotMatch(collapsedHtml, / \| /);

  const expandedHtml = renderToStaticMarkup(
    React.createElement(RestoreOutcomePanel, {
      outcome,
      onClose: () => {},
      defaultExpanded: true,
    }),
  );
  assert.match(expandedHtml, /aria-expanded="true"/);
  assert.match(expandedHtml, /max-h-72 overflow-y-auto/);
  assert.match(expandedHtml, /#1/);
  assert.match(expandedHtml, /#2/);
  assert.match(expandedHtml, /Thành công/);
});

test('keeps different products, units, and stockKinds strictly separated', () => {
  const rows = [
    makeRow('tx-1', 'prod-pkg', 'Trà túi lọc', 5, 'hộp'),
    makeRow('tx-2', 'prod-prep', 'Cà phê sữa đá', 8, 'ly'),
  ];
  const results = [
    makeResult({
      transactionId: 'tx-1',
      productId: 'prod-pkg',
      productName: 'Trà túi lọc',
      unit: 'hộp',
      stockKind: 'PRODUCT',
      decreasedQuantity: 5,
      restoredStock: 45,
    }),
    makeResult({
      transactionId: 'tx-2',
      restoreTransactionId: 'rtx-2',
      productId: 'prod-prep',
      productName: 'Cà phê sữa đá',
      unit: 'ly',
      stockKind: 'INGREDIENT',
      decreasedQuantity: 8,
      restoredStock: 32,
    }),
  ];

  const outcome = presentation.buildRestoreBatchOutcome({
    requestedRows: rows,
    completedResults: results,
  });

  assert.equal(outcome.productGroups.length, 2);
  const html = renderToStaticMarkup(
    React.createElement(RestoreOutcomePanel, { outcome, onClose: () => {} }),
  );
  assert.match(html, /\+5 hộp/);
  assert.match(html, /Tồn thành phẩm hiện tại/);
  assert.match(html, /\+8 ly/);
  assert.match(html, /Khả năng pha chế hiện tại/);
});

test('never coerces missing/null quantity or stock to 0 and never invents units', () => {
  const rows = [makeRow('tx-1', 'prod-x', 'Sản phẩm thiếu dữ liệu', undefined, '')];
  const results = [
    makeResult({
      transactionId: 'tx-1',
      productId: 'prod-x',
      productName: 'Sản phẩm thiếu dữ liệu',
      unit: undefined,
      stockKind: undefined,
      decreasedQuantity: undefined,
      restoredStock: null,
    }),
  ];

  const outcome = presentation.buildRestoreBatchOutcome({
    requestedRows: rows,
    completedResults: results,
  });

  assert.equal(outcome.productGroups[0].totalRestoredQuantity, null);
  assert.equal(outcome.productGroups[0].latestRestoredStock, null);
  assert.equal(outcome.productGroups[0].unit, undefined);

  const html = renderToStaticMarkup(
    React.createElement(RestoreOutcomePanel, { outcome, onClose: () => {} }),
  );
  assert.doesNotMatch(html, /\+0/);
  assert.doesNotMatch(html, /Tồn hiện tại:.*0/);
});

test('single clean restore renders inline summary without forced detail toggle', () => {
  const rows = [makeRow('tx-1', 'prod-1', 'Cà phê hạt Arabica', 4, 'gói')];
  const results = [
    makeResult({
      decreasedQuantity: 4,
      restoredStock: 54,
      productIsActive: false,
      agentEvaluation: {
        status: 'SKIPPED_DISCONTINUED',
        sourceId: 'src-disc',
        message: 'Sản phẩm đã ngừng kinh doanh nên AI Agent bỏ qua.',
      },
    }),
  ];

  const outcome = presentation.buildRestoreBatchOutcome({
    requestedRows: rows,
    completedResults: results,
  });

  const html = renderToStaticMarkup(
    React.createElement(RestoreOutcomePanel, { outcome, onClose: () => {} }),
  );
  assert.match(html, /Đã khôi phục 1\/1 giao dịch/);
  assert.match(html, /Ngừng bán/);
  assert.match(html, /Bỏ qua phân tích|bỏ qua phân tích/i);
  assert.doesNotMatch(html, /Chi tiết từng giao dịch/);
});

test('distinguishes confirmed, confirmed_failed, unconfirmed, and not_executed on partial failure and preserves reload error', () => {
  assert.equal(
    presentation.classifyRestoreFailure({ response: { status: 409 } }),
    'CONFIRMED_FAILED',
  );
  assert.equal(
    presentation.classifyRestoreFailure({ response: { status: 503 } }),
    'UNCONFIRMED',
  );
  assert.equal(
    presentation.classifyRestoreFailure(new Error('Network Error')),
    'UNCONFIRMED',
  );

  const rows = [
    makeRow('tx-1', 'prod-1', 'Arabica', 5, 'gói'),
    makeRow('tx-2', 'prod-1', 'Arabica', 6, 'gói'),
    makeRow('tx-3', 'prod-1', 'Arabica', 7, 'gói'),
  ];
  const outcome = presentation.buildRestoreBatchOutcome({
    requestedRows: rows,
    completedResults: [makeResult({ transactionId: 'tx-1', decreasedQuantity: 5, restoredStock: 55 })],
    failure: {
      failedIndex: 1,
      status: 'UNCONFIRMED',
      message: 'Mất kết nối máy chủ',
    },
    reloadErrorMessage: 'Hết thời gian tải danh sách',
  });

  assert.equal(outcome.confirmedCount, 1);
  assert.equal(outcome.unconfirmedCount, 1);
  assert.equal(outcome.notExecutedCount, 1);

  const html = renderToStaticMarkup(
    React.createElement(RestoreOutcomePanel, {
      outcome,
      onClose: () => {},
      defaultExpanded: true,
    }),
  );
  assert.match(html, /Đã khôi phục 1\/3 giao dịch/);
  assert.match(html, /1 chưa xác định/);
  assert.match(html, /1 chưa thực hiện/);
  assert.match(html, /Không tự động gửi lại giao dịch chưa xác định/);
  assert.match(html, /Hết thời gian tải danh sách/);
  assert.match(html, /Thành công/);
  assert.match(html, /Chưa xác định/);
  assert.match(html, /Chưa thực hiện/);
});

test('translates all 6 AI Agent statuses into Vietnamese without equating DISPATCHED with completion', () => {
  const statuses = [
    'SKIPPED_DISCONTINUED',
    'STOCK_SUFFICIENT',
    'NO_NEW_ANALYSIS',
    'AGENT_DISABLED',
    'DISPATCHED',
    'VERIFICATION_FAILED',
  ];

  for (const status of statuses) {
    const pres = presentation.getAgentEvaluationPresentation({
      status,
      sourceId: 'src-' + status,
      message: 'msg',
    });
    assert.ok(pres && pres.label.length > 0, `Missing label for ${status}`);
    assert.doesNotMatch(pres.label, /SKIPPED_DISCONTINUED|STOCK_SUFFICIENT|NO_NEW_ANALYSIS|AGENT_DISABLED|DISPATCHED|VERIFICATION_FAILED/);
    if (status === 'DISPATCHED') {
      assert.doesNotMatch(pres.label, /hoàn tất|đã tạo PR/i);
    }
  }
});

test('enforces Vietnamese UX writing, breadcrumb alignment, flat layout, and zero decorative icons', () => {
  const pageSrc = fs.readFileSync(
    path.join(root, 'src/pages/admin/AdminSimulateSalePage.tsx'),
    'utf8',
  );
  const headerSrc = fs.readFileSync(
    path.join(root, 'src/components/admin/Header.tsx'),
    'utf8',
  );
  const routesSrc = fs.readFileSync(
    path.join(root, 'src/routes/AppRoutes.tsx'),
    'utf8',
  );

  assert.match(headerSrc, /"\/admin\/simulate-sale":\s*\["Admin",\s*"Mô phỏng bán hàng"\]/);
  assert.match(routesSrc, /<Route path="simulate-sale" element=\{<AdminOnlyRoute><AdminSimulateSalePage \/><\/AdminOnlyRoute>\} \/>/);

  assert.match(pageSrc, /max-w-5xl/);
  assert.doesNotMatch(pageSrc, /lucide-react/);
  assert.doesNotMatch(pageSrc, /border-l-2/);
  assert.doesNotMatch(pageSrc, /Apply Simulation/);
  assert.doesNotMatch(pageSrc, /\bBackend\b/);
  assert.doesNotMatch(pageSrc, /\bledger\b/i);
  assert.doesNotMatch(pageSrc, /\bpayload\b/i);
  assert.match(pageSrc, /Áp dụng mô phỏng/);
  assert.match(pageSrc, /Hiển thị tối đa 50 giao dịch mô phỏng gần nhất trong 7 ngày qua\./);
  assert.match(pageSrc, /refresh-notifications/);
});
