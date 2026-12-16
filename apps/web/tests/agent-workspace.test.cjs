const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const root = path.resolve(__dirname, '..');

function load(relative, mocks = {}) {
  const file = path.join(root, relative);
  const output = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true }
  }).outputText;
  const mod = { exports: {} };
  new Function('require', 'module', 'exports', output)(
    specifier => {
      if (specifier in mocks) return mocks[specifier];
      if (specifier === 'react' || specifier === 'react/jsx-runtime') return require(specifier);
      throw new Error('Unexpected import in isolated test: ' + specifier);
    }, mod, mod.exports
  );
  return mod.exports;
}

const p = load('src/features/agent/agentWorkspace.presentation.ts');
const sample = {
  runId: 'own-run', source: 'AGENT_EXECUTION', status: 'WAITING_APPROVAL',
  startedAt: '2026-11-20T12:00:00.000Z', completedAt: null,
  selectedTools: [{ stepNo: 2, name: 'getIngredientAvailability', status: 'BLOCKED_BY_PERMISSION' }],
  approval: { state: 'PENDING_HUMAN', canApproveFromThisEndpoint: false },
  blocked: true, warnings: ['AWAITING_HUMAN_REVIEW'],
  permittedActions: [], messageVi: 'Chờ phê duyệt', errorCode: null
};

test('UI-01/02: only an explicit Backend run status is displayed; phases never inherit HTTP 200 success', () => {
  const result = p.validateSummary(sample);
  assert.equal(result.status, 'WAITING_APPROVAL');
  assert.equal(p.runStatusLabel(result.status), 'HOLD · Cần xem xét');
  assert.equal(p.phaseEvidence(result, 'OBS'), 'Chưa có bằng chứng theo pha từ API');
  assert.match(p.phaseEvidence(result, 'ACT'), /1 lời gọi công cụ/);
  assert.equal(p.phaseEvidence(null, 'PER'), 'Chưa có run được xác minh');
  assert.deepEqual(p.AGENT_PHASES.map(([code]) => code), ['PER','PLN','TOOL','ACT','OBS','ANM','REP','PUR','EXP']);
  for (const status of ['RUNNING','SUCCEEDED','FAILED','TIMEOUT','CANCELLED']) {
    assert.ok(p.runStatusLabel(status));
  }
});

test('UI-03/07: filter unexpected tool names, block forged approval payload, deny unverified status', () => {
  const summary = p.validateSummary({ ...sample, selectedTools: [
    ...sample.selectedTools, { stepNo: 3, name: 'sendSupplierEmail', status: 'SUCCEEDED' },
    { stepNo: 4, name: 'getIngredientBatches', status: 'FAILED' }
  ] });
  assert.deepEqual(summary.selectedTools.map(t => t.name), ['getIngredientAvailability','getIngredientBatches']);
  assert.equal(p.toolStatusLabel(summary.selectedTools[0].status), 'HOLD · Không đủ quyền');
  assert.equal(summary.approval.canApproveFromThisEndpoint, false);
  assert.deepEqual(summary.permittedActions, []);
  assert.throws(() => p.validateSummary({ ...sample, approval: { state: 'APPROVED', canApproveFromThisEndpoint: true }}));
  assert.throws(() => p.validateSummary({ ...sample, status: 'FAKE_SUCCESS' }));
  assert.throws(() => p.validateSummary({ ...sample, permittedActions: ['approve'] }));
  assert.equal(p.canReadRunSummary(false), false);
});

test('UI-10: safe audit allowlist drops secrets, prompts, tool payload and misleading status', () => {
  const event = p.toSafeAuditEvent({
    id:'log_9', action:'SCAN_INVENTORY_SESSION', status:'APPROVED_BY_LLM',
    result:'WARNING', reason:'STALE_CONTEXT', createdAt:'2026-11-20T12:01:00.000Z',
    input:{ token:'TOP_SECRET' }, output:{ rawSql:'DROP TABLE' }, reasoning:'private prompt',
    errorMessage:'stack trace', purchaseRequestId:'pr_1'
  });
  assert.equal(event.status, 'UNAVAILABLE');
  assert.equal(event.reason, 'STALE_CONTEXT');
  assert.equal(event.purchaseRequestId, 'pr_1');
  assert.doesNotMatch(JSON.stringify(event), /TOP_SECRET|DROP TABLE|stack trace|private prompt/);
  assert.equal(p.toSafeAuditEvent({ id:'../evil' }), null);
});

test('UI-01/10: exact authorized GET routes and explicit envelope validation', async () => {
  const calls = [];
  const client = {
    get: async (url, options) => {
      calls.push([url, options]);
      return url.includes('/summary') ? { data: { data: sample } } :
        { data: { data: { logs: [{ id:'log_1',action:'SCAN_INVENTORY_SESSION',status:'FAILED',
          input:{ auth:'SECRET' }, createdAt: sample.startedAt }], pagination: {page:1,limit:12,total:1,totalPages:1}} } };
    }
  };
  const api = load('src/api/agentWorkspace.api.ts', {
    './client': { apiClient: client, unwrapApiData: x => x.data },
    '../features/agent/agentWorkspace.presentation': p
  }).agentWorkspaceApi;
  assert.equal((await api.runSummary('own-run')).status, 'WAITING_APPROVAL');
  assert.deepEqual(calls[0], ['/agent/executions/own-run/summary', undefined]);
  const logs = await api.auditPage(1);
  assert.deepEqual(calls[1], ['/agent/logs', {params:{page:1,limit:12}}]);
  assert.equal(logs.logs[0].status, 'FAILED');
  assert.doesNotMatch(JSON.stringify(logs), /SECRET/);
  await assert.rejects(() => api.runSummary('../foreign'), /Mã run không hợp lệ/);
  assert.equal(calls.length, 2);
});

test('UI-01/03: source-visible status badges render with semantic labels', () => {
  const { AgentStatusPill } = load('src/features/agent/AgentStatusPill.tsx', {
    './agentWorkspace.presentation': p
  });
  const html = renderToStaticMarkup(React.createElement('div', null,
    React.createElement(AgentStatusPill, { status: 'WAITING_APPROVAL' }),
    React.createElement(AgentStatusPill, { status: 'BLOCKED_BY_PERMISSION', type: 'tool' }),
    React.createElement(AgentStatusPill, { status: 'UNAVAILABLE', type: 'audit' })));
  assert.match(html, /HOLD · Cần xem xét/);
  assert.match(html, /HOLD · Không đủ quyền/);
  assert.match(html, /Không có dữ liệu/);
  assert.doesNotMatch(html, /SUCCEEDED/);
});

test('UI-01..10: accessible server render for ADMIN/STAFF; purchase review is ADMIN-only', () => {
  const Icon = props => React.createElement('span', { 'aria-hidden': true, ...props });
  const makeRouter = (search = '') => ({
    Link: ({ to, children, ...rest }) => React.createElement('a', { href: to, ...rest }, children),
    useNavigate: () => () => {},
    useSearchParams: () => [new URLSearchParams(search), () => {}]
  });
  const mockIcons = new Proxy({}, { get: () => Icon });
  const pill = load('src/features/agent/AgentStatusPill.tsx', { './agentWorkspace.presentation': p });
  const router = makeRouter();
  const evidenceMod = load('src/features/agent/WorkflowEvidenceDetail.tsx', {
    'react-router-dom': router, 'lucide-react': mockIcons,
    './AgentStatusPill': pill, './agent-workspace.css': {}
  });
  const purchasingPanel = load('src/features/agent/GraphPurchasingPanel.tsx', {
    'react-router-dom': router,
    '../../api/graphPurchasing.api': { graphPurchasingApi: {} },
    '../../components/common/ConfirmDialog': { ConfirmDialog: () => null },
    './AgentStatusPill': pill
  });
  const technicalPanel = load('src/features/agent/AgentTechnicalPanel.tsx', {
    '../../api/agentWorkspace.api': { agentWorkspaceApi: {} },
    './AgentStatusPill': pill,
    './GraphPurchasingPanel': purchasingPanel,
    './agent-workspace.css': {}
  });
  const evidenceHtml = renderToStaticMarkup(React.createElement(evidenceMod.WorkflowEvidenceDetail, {
    run: {
      auditId: 'audit_1', graphId: 'graph_1', scanSessionId: 'scan_1', status: 'WAITING_APPROVAL',
      recordedAt: '2026-11-20T12:00:00.000Z', readOnly: true, inventoryVerified: true,
      planVerified: true, llmReadVerified: true, evaluated: true, decisionRecorded: true,
      auditRecorded: true, checkpointDurable: true, registeredReads: 1, selectedTool: 'getIngredientAvailability',
      ingredients: [{ id: 'ing_1', name: 'Sữa tươi' }], products: [],
      perception: [{ ingredientId: 'ing_1', physicalQuantity: '10', reservedQuantity: '2', availableQuantity: '8', thresholdQuantity: '20', baseUnit: 'ml' }],
      findings: [], events: []
    }
  }));
  assert.match(evidenceHtml, /Sữa tươi/);
  assert.match(evidenceHtml, /HOLD · Cần xem xét/);
  assert.match(evidenceHtml, /\/admin\/agent-logs\?scanSessionId=scan_1/);

  const logsFactory = (isAdmin, search = '') => load('src/pages/admin/AdminAgentLogsPage.tsx', {
    'react-router-dom': makeRouter(search), 'lucide-react': mockIcons,
    '../../contexts/AuthContext': { useAuth: () => ({ isAdmin, isStaff: !isAdmin }) },
    '../../api/agentLogs.api': { agentLogsApi: {} },
    '../../api/agentWorkspace.api': { agentWorkspaceApi: {} },
    '../../utils/formatDate': { formatDate: v => String(v || '') },
    '../../components/common/Loading': { Loading: ({ message }) => React.createElement('div', null, message) },
    '../../components/common/EmptyState': { EmptyState: () => null },
    '../../components/common/Modal': { Modal: () => null },
    '../../components/common/Button': { Button: ({ children, ...rest }) => React.createElement('button', rest, children) },
    '../../features/agent/AgentTechnicalPanel': technicalPanel,
    '../../features/agent/WorkflowEvidenceDetail': evidenceMod,
    '../../features/agent/AgentLogDetailModal': { AgentLogDetailModal: () => null, RunEvidenceSections: () => null },
    '../../features/agent/agentWorkspace.presentation': p
  }).AdminAgentLogsPage;
  const adminTrace = renderToStaticMarkup(React.createElement(logsFactory(true, 'tab=trace')));
  assert.match(adminTrace, /Truy vết phiên &amp; Graph/);
  assert.match(adminTrace, /id="agent-run-id"/);
  assert.match(adminTrace, /Đề xuất mua hàng của Agent/);
  assert.match(adminTrace, /disabled=""/);
  const staffLogs = renderToStaticMarkup(React.createElement(logsFactory(false, 'tab=trace')));
  assert.doesNotMatch(staffLogs, /Truy vết phiên &amp; Graph/);
  assert.doesNotMatch(staffLogs, /id="agent-run-id"/);
  assert.doesNotMatch(staffLogs, /Đề xuất mua hàng của Agent/);

  const inventoryFactory = (isAdmin, search = '') => load('src/pages/admin/AdminInventoryPage.tsx', {
    'react-router-dom': makeRouter(search), 'lucide-react': mockIcons,
    '../../utils/schedulePageLoad': { schedulePageLoad: () => () => {} },
    '../../features/inventory/AdjustmentBatchSelect': { AdjustmentBatchSelect: () => null },
    '../../features/inventory/eligibleAdjustmentBatches': { eligibleAdjustmentBatches: () => [] },
    '../../api/inventory.api': { inventoryApi: {} },
    '../../api/ingredients.api': { ingredientsApi: {} },
    '../../features/inventory/InventoryAnalysisPanel': { InventoryAnalysisPanel: ({ purpose }) => React.createElement('section', { 'data-purpose': purpose }, 'Phân tích tồn kho AI') },
    '../../features/agent/AgentDemandAnalysisPanel': { AgentDemandAnalysisPanel: () => React.createElement('section', null, 'Phân tích nhu cầu nhập hàng') },
    '../../features/inventory/StockReconciliation': { StockReconciliation: () => null },
    './AdminStocktakesPage': { AdminStocktakesPage: () => null },
    '../../features/agent/agent-workspace.css': {},
    '../../api/suppliers.api': { suppliersApi: {} },
    '../../api/purchaseRequests.api': { purchaseRequestsApi: {} },
    '../../components/common/Button': { Button: ({ children, ...rest }) => React.createElement('button', rest, children) },
    '../../components/common/Loading': { Loading: ({ message }) => React.createElement('div', null, message) },
    '../../components/common/EmptyState': { EmptyState: () => null },
    '../../components/common/Modal': { Modal: () => null },
    '../../components/common/Input': { Input: () => null },
    '../../components/admin/DataTable': { DataTable: () => null },
    '../../api/client': { getErrorMessage: () => '' },
    '../../contexts/AuthContext': { useAuth: () => ({ isAdmin, isStaff: !isAdmin }) },
    '../../contexts/ToastContext': { useToast: () => ({ success: () => {}, error: () => {}, warning: () => {}, info: () => {} }) }
  }).AdminInventoryPage;
  const adminInv = renderToStaticMarkup(React.createElement(inventoryFactory(true, 'tab=demand-analysis')));
  assert.match(adminInv, /Phân tích nhu cầu/);
  assert.match(adminInv, /Phân tích nhu cầu nhập hàng/);
  const staffInv = renderToStaticMarkup(React.createElement(inventoryFactory(false, 'tab=demand-analysis')));
  assert.doesNotMatch(staffInv, /Phân tích nhu cầu/);
  const adminPackaged = renderToStaticMarkup(React.createElement(inventoryFactory(true, '')));
  assert.match(adminPackaged, /PACKAGED_INVENTORY_ANALYSIS/);
  const staffPackaged = renderToStaticMarkup(React.createElement(inventoryFactory(false, '')));
  assert.doesNotMatch(staffPackaged, /PACKAGED_INVENTORY_ANALYSIS/);
});

test('UI-09/responsiveness: new page is discoverable in existing navigation, has responsive and reduced-motion rules', () => {
  const route = fs.readFileSync(path.join(root,'src/routes/AppRoutes.tsx'),'utf8');
  const sidebar = fs.readFileSync(path.join(root,'src/components/admin/Sidebar.tsx'),'utf8');
  const layout = fs.readFileSync(path.join(root,'src/layouts/AdminLayout.tsx'),'utf8');
  const ingredients = fs.readFileSync(path.join(root,'src/pages/admin/AdminIngredientsPage.tsx'),'utf8');
  const prDetail = fs.readFileSync(path.join(root,'src/pages/admin/AdminPurchaseRequestDetailPage.tsx'),'utf8');
  const css = fs.readFileSync(path.join(root,'src/features/agent/agent-workspace.css'),'utf8');
  assert.equal(fs.existsSync(path.join(root,'src/pages/admin/AdminAgentWorkspacePage.tsx')), false);
  assert.doesNotMatch(route, /AdminAgentWorkspacePage/);
  assert.match(route, /path="agent" element={<Navigate to="\/admin\/agent-logs" replace \/>}/);
  assert.match(route, /path="agent\/\*" element={<Navigate to="\/admin\/agent-logs" replace \/>}/);
  assert.doesNotMatch(sidebar, /Trung tâm AI Agent/);
  assert.doesNotMatch(sidebar, /path: "\/admin\/agent"/);
  assert.match(sidebar, /"Nhật ký Agent", path: "\/admin\/agent-logs"/);
  assert.doesNotMatch(layout, /"\/admin\/agent":/);
  assert.match(ingredients, /from "\.\.\/\.\.\/features\/agent\/WorkflowEvidenceDetail"/);
  assert.match(prDetail, /from "\.\.\/\.\.\/features\/agent\/WorkflowEvidenceDetail"/);
  assert.doesNotMatch(ingredients, /to="\/admin\/agent"/);
  assert.doesNotMatch(prDetail, /to="\/admin\/agent"/);
  assert.match(css, /max-width: 600px/);
  assert.match(css, /max-width: 800px/);
  assert.match(css, /prefers-reduced-motion/);
});

test('LOG-03..LOG-11 & UAT-01..UAT-14: AgentLogDetailModal flat UI, merged steps, CTA and read-only safety', () => {
  const detailPres = load('src/features/agent/agentLogDetail.presentation.ts');
  const router = {
    Link: ({ to, children, ...rest }) => React.createElement('a', { href: to, ...rest }, children)
  };
  const modalMod = load('src/features/agent/AgentLogDetailModal.tsx', {
    'react-router-dom': router,
    '../../components/common/Modal': {
      Modal: ({ title, children }) => React.createElement('div', { 'data-modal-title': title }, children)
    },
    '../../components/common/Button': {
      Button: ({ children, ...rest }) => React.createElement('button', rest, children)
    },
    '../../utils/formatDate': { formatDate: v => String(v || '') },
    './agentWorkspace.presentation': p,
    './agentLogDetail.presentation': detailPres
  });

  const matchaRun = {
    auditId: '41992975-883d-4c45-a9ba-67ceee4c85ff', graphId: 'a'.repeat(64),
    scanSessionId: 'scan_1797254238832_tql1nfkb', status: 'HELD_POLICY',
    recordedAt: '2026-12-14T13:17:28.893Z', readOnly: true, checkpointDurable: true, replayCached: false,
    ingredients: [{ id: 'ing_matcha', name: 'Bột matcha' }], products: [],
    perception: [{ ingredientId: 'ing_matcha', baseUnit: 'g', physicalQuantity: '0', reservedQuantity: '0', availableQuantity: '0', thresholdQuantity: '50', projectedDaysRemaining: null, demandWindowDays: 30, outstandingPurchaseRequests: [] }],
    reason: 'Thiếu nhà cung cấp đủ điều kiện', findings: [],
    completion: { stage: 'Thực thi công cụ', tool: 'Tính nhu cầu nhập bổ sung', reason: 'Thiếu nhà cung cấp đủ điều kiện.', reasonCode: 'SUPPLIER_NOT_FOUND', originalReasonCode: 'NOT_FOUND', state: 'held' },
    businessStatus: { code: 'MISSING_SUPPLIER', label: 'Chưa thể đề xuất nhập hàng', category: 'BUSINESS' },
    toolSummaries: [
      { toolName: 'getIngredientAvailability', status: 'VERIFIED', resultSummary: 'Tồn khả dụng 0 g, giữ chỗ 0 g', reasonCode: null, originalReasonCode: null, evidenceVerified: true },
      { toolName: 'findIngredientSuppliers', status: 'MISSING_DATA', resultSummary: '0 nhà cung cấp đủ điều kiện', reasonCode: 'SUPPLIER_NOT_FOUND', originalReasonCode: null, evidenceVerified: true },
      { toolName: 'calculateReorderQuantity', status: 'BLOCKED', resultSummary: 'Thiếu nhà cung cấp đủ điều kiện', reasonCode: 'SUPPLIER_NOT_FOUND', originalReasonCode: 'NOT_FOUND', evidenceVerified: false }
    ],
    events: [
      { order: 1, at: '2026-12-14T13:17:21.000Z', title: 'Mô hình AI chọn công cụ', description: '', state: 'verified', tool: 'Kiểm tra lượng tồn kho', toolName: 'getIngredientAvailability', reason: null, originalReasonCode: null, attempt: null, durationMs: null, plannedTools: [], verifiedRead: false },
      { order: 2, at: '2026-12-14T13:17:22.000Z', title: 'Thực thi công cụ', description: '', state: 'held', tool: 'Tính nhu cầu nhập bổ sung', toolName: 'calculateReorderQuantity', reason: 'Không tìm thấy', originalReasonCode: 'NOT_FOUND', attempt: 1, durationMs: 10, plannedTools: [], verifiedRead: false }
    ],
    selectedTool: 'Kiểm tra lượng tồn kho', llmReadVerified: true, registeredReads: 2,
    planVerified: true, evaluated: false, decisionRecorded: false, auditRecorded: true,
    reconciliation: null, recommendation: null
  };

  const html = renderToStaticMarkup(React.createElement(modalMod.AgentLogDetailModal, {
    log: { id: '41992975', action: 'AGENT_LANGGRAPH_READONLY_HELD', status: 'SKIPPED', ingredientName: 'Bột matcha', triggerType: 'MANUAL_ADMIN_SCAN', createdAt: '2026-12-14T13:17:28.893Z', message: '' },
    actionLabel: 'Phân tích nghiệp vụ bằng AI Agent',
    fallbackDescription: '', isAdmin: true, hasEvidenceSource: true, evidenceLoading: false, evidenceError: false,
    primaryRun: matchaRun, sessionRuns: [matchaRun], onClose: () => {}
  }));

  // Title, status, flat left-bar stop conclusion, merged business steps, CTA to real route /admin/suppliers
  assert.match(html, /Chi tiết phân tích — Bột matcha/);
  assert.match(html, /Chưa thể đề xuất nhập hàng/);
  assert.match(html, /border-l-2 pl-3/);
  assert.match(html, /0 nhà cung cấp đủ điều kiện/);
  assert.match(html, /href="\/admin\/suppliers"/);
  assert.match(html, /Quản lý nhà cung cấp/);
  // Default mode hides technical function names and LLM selection lines
  assert.doesNotMatch(html, /getIngredientAvailability/);
  assert.doesNotMatch(html, /calculateReorderQuantity/);
  assert.doesNotMatch(html, /Mô hình AI chọn công cụ/);
  // Null projectedDaysRemaining renders '—', never '0'
  assert.match(html, /Dự kiến còn hàng<\/dt><dd[^>]*>—<\/dd>/);
  // Technical toggle present
  assert.match(html, /Chi tiết kỹ thuật/);
  // No nested card boxes or decorative icons
  assert.doesNotMatch(html, /bg-card|rounded-xl border/);

  // UAT-08: null run renders '—' for stock, never '0'
  assert.equal(detailPres.formatAvailableStock(null), '—');
  // UAT-10: CTA for STAFF does not expose AdminOnlyRoute /admin/suppliers
  assert.equal(detailPres.resolveDetailCta({ id: '1', action: 'AGENT_LANGGRAPH_READONLY_HELD', status: 'SKIPPED', message: '' }, matchaRun, false), null);
});

test('InventoryAnalysisPanel flat 2-column Dark Espresso modal preserves evidence, pairing, limitations deduplication, and PACKAGED/PREPARED isolation', () => {
  const panelMod = load('src/features/inventory/InventoryAnalysisPanel.tsx', {
    'react-router-dom': { Link: ({ to, children, ...rest }) => React.createElement('a', { href: to, ...rest }, children) },
    '../../api/agentLogs.api': { agentLogsApi: {} },
    '../../api/client': { getErrorMessage: () => '' },
    '../../components/common/Button': { Button: ({ children, ...rest }) => React.createElement('button', rest, children) },
    '../../contexts/ToastContext': { useToast: () => ({ success: () => {}, error: () => {}, warning: () => {}, info: () => {} }) }
  });

  const sampleStatus = {
    running: false,
    session: {
      analysisSessionId: 'inv_sess_20261215_abc123',
      purpose: 'PACKAGED_INVENTORY_ANALYSIS',
      scope: 'PRODUCT',
      phase: 'COMPLETED',
      createdAt: Date.parse('2026-12-15T00:00:00Z'),
      finishedAt: Date.parse('2026-12-15T00:01:00Z'),
      totalCount: 3,
      checkedCount: 3,
      analyzedCount: 2,
      skippedSafeCount: 1,
      failedCount: 0,
      items: [],
      result: {
        analysisId: 'ana_999',
        purpose: 'PACKAGED_INVENTORY_ANALYSIS',
        scope: 'PRODUCT',
        graphId: 'graph_xyz',
        analyzedAt: '2026-12-15T00:01:00Z',
        verificationStatus: 'VERIFIED',
        auditRef: 'audit_777',
        checkpointRef: 'ckpt_888',
        findings: [
          {
            id: 'f_low',
            itemId: 'p_arabica',
            itemName: 'Cà phê Arabica 250g',
            itemType: 'PRODUCT',
            ruleCode: 'BELOW_THRESHOLD',
            severity: 'HIGH',
            titleVi: 'Cà phê Arabica 250g: Tồn kho dưới ngưỡng tối thiểu',
            detailVi: 'Tồn khả dụng còn 10 gói, thấp hơn hoặc bằng ngưỡng tối thiểu 10 gói.',
            verificationStatus: 'VERIFIED',
            evidenceRefs: ['ev_stock_arabica']
          },
          {
            id: 'f_exp',
            itemId: 'p_arabica',
            itemName: 'Cà phê Arabica 250g',
            itemType: 'PRODUCT',
            ruleCode: 'NEAR_EXPIRY',
            severity: 'MEDIUM',
            titleVi: 'Cà phê Arabica 250g: Có lô hàng cận hạn sử dụng',
            detailVi: 'Có 4 gói sắp hết hạn trong vòng 7 ngày tới.',
            verificationStatus: 'VERIFIED',
            evidenceRefs: ['ev_stock_arabica']
          },
          {
            id: 'f_oos',
            itemId: 'p_robusta',
            itemName: 'Cà phê Robusta 500g',
            itemType: 'PRODUCT',
            ruleCode: 'OUT_OF_STOCK',
            severity: 'CRITICAL',
            titleVi: 'Cà phê Robusta 500g: Đã hết tồn kho khả dụng',
            detailVi: 'Tồn khả dụng hiện tại là 0 gói.',
            verificationStatus: 'VERIFIED',
            evidenceRefs: ['ev_stock_robusta']
          }
        ],
        recommendations: [
          {
            id: 'r_low',
            itemId: 'p_arabica',
            itemName: 'Cà phê Arabica 250g',
            itemType: 'PRODUCT',
            ruleCode: 'BELOW_THRESHOLD',
            actionVi: 'Theo dõi sát tốc độ bán của Cà phê Arabica 250g.',
            rationaleVi: 'Tồn khả dụng (10 gói) đã xuống dưới ngưỡng cảnh báo (10 gói).',
            verificationStatus: 'VERIFIED',
            evidenceRefs: ['ev_stock_arabica']
          },
          {
            id: 'r_exp',
            itemId: 'p_arabica',
            itemName: 'Cà phê Arabica 250g',
            itemType: 'PRODUCT',
            ruleCode: 'NEAR_EXPIRY',
            actionVi: 'Ưu tiên xuất bán theo nguyên tắc FEFO đối với các lô cận hạn của Cà phê Arabica 250g.',
            rationaleVi: 'Giảm thiểu rủi ro hủy hàng đối với 4 gói sắp hết hạn.',
            verificationStatus: 'VERIFIED',
            evidenceRefs: ['ev_stock_arabica']
          },
          {
            id: 'r_oos',
            itemId: 'p_robusta',
            itemName: 'Cà phê Robusta 500g',
            itemType: 'PRODUCT',
            ruleCode: 'OUT_OF_STOCK',
            actionVi: 'Tạm ngừng mở bán và xem xét bổ sung Cà phê Robusta 500g.',
            rationaleVi: 'Tồn khả dụng bằng 0, không đủ đáp ứng đơn hàng mới.',
            verificationStatus: 'VERIFIED',
            evidenceRefs: ['ev_stock_robusta']
          }
        ],
        evidence: [
          {
            evidenceRef: 'ev_stock_robusta',
            kind: 'PACKAGED_STOCK',
            itemId: 'p_robusta',
            itemName: 'Cà phê Robusta 500g',
            itemType: 'PRODUCT',
            sourceId: 'src_1',
            sourceVersion: 'abcdef1234567890',
            rowVersion: 1,
            movementCursor: null,
            readAt: '2026-12-15T00:00:50Z',
            provenance: 'BACKEND_ATTESTED',
            metrics: { available: 0, physical: 0, reserved: 0, minThreshold: 10, unit: 'gói', coverageDays: null }
          },
          {
            evidenceRef: 'ev_stock_arabica',
            kind: 'PACKAGED_STOCK',
            itemId: 'p_arabica',
            itemName: 'Cà phê Arabica 250g',
            itemType: 'PRODUCT',
            sourceId: 'src_2',
            sourceVersion: '123456abcdef7890',
            rowVersion: 2,
            movementCursor: null,
            readAt: '2026-12-15T00:00:50Z',
            provenance: 'BACKEND_ATTESTED',
            metrics: { available: 10, physical: 10, reserved: 0, minThreshold: 10, nearExpiryQuantity: 4, unit: 'gói', coverageDays: null }
          },
          {
            evidenceRef: 'ev_forecast_arabica',
            kind: 'DEMAND_FORECAST',
            itemId: 'p_arabica',
            itemName: 'Cà phê Arabica 250g',
            itemType: 'PRODUCT',
            sourceId: 'src_2',
            sourceVersion: '123456abcdef7890',
            rowVersion: null,
            movementCursor: null,
            readAt: '2026-12-15T00:00:50Z',
            provenance: 'BACKEND_ATTESTED',
            metrics: { method: 'BUSINESS_DAY_SMA_V1', confidence: 'LOW', validationStatus: 'INSUFFICIENT_DATA' }
          }
        ],
        limitations: [
          'Cà phê Robusta 500g: Chưa đủ dữ liệu bán hàng để dự báo tin cậy (INSUFFICIENT_DATA; số ngày quan sát 30d: 0).',
          'Cà phê Arabica 250g: Chưa đủ dữ liệu bán hàng để dự báo tin cậy (INSUFFICIENT_DATA; số ngày quan sát 30d: 0).'
        ]
      }
    }
  };

  // Default collapsed view
  const collapsedHtml = renderToStaticMarkup(React.createElement(panelMod.InventoryAnalysisModalView, {
    purpose: 'PACKAGED_INVENTORY_ANALYSIS',
    status: sampleStatus,
    error: null,
    submitting: false,
    retrying: false,
    showTechnical: false,
    onToggleTechnical: () => {},
    onClose: () => {},
    onStartAnalysis: () => {},
    onRetryFailed: () => {},
    titleId: 'inv-modal-title'
  }));

  // Modal dimensions, backdrop, single scroll, no decorative border-l-2 or bright light backgrounds
  assert.match(collapsedHtml, /max-w-5xl/);
  assert.match(collapsedHtml, /max-h-\[90dvh\]/);
  assert.match(collapsedHtml, /bg-black\/60/);
  assert.equal((collapsedHtml.match(/overflow-y-auto/g) || []).length, 1);
  assert.doesNotMatch(collapsedHtml, /border-l-2|bg-amber-50|bg-emerald-50|bg-rose-50|bg-white/);

  // Header, 4 KPIs, read-only copy, hidden session ID & technical codes by default
  assert.match(collapsedHtml, /Kết quả phân tích kho đóng gói/);
  assert.match(collapsedHtml, /Chế độ chỉ đọc/);
  assert.match(collapsedHtml, /Không tự tạo phiếu nhập/);
  assert.match(collapsedHtml, /Đã kiểm tra/);
  assert.match(collapsedHtml, /Có rủi ro/);
  assert.match(collapsedHtml, /Ổn định/);
  assert.match(collapsedHtml, /Lỗi kiểm tra/);
  assert.doesNotMatch(collapsedHtml.replace(/href="[^"]*"/g, ''), /inv_sess_20261215_abc123/);
  assert.doesNotMatch(collapsedHtml, /OUT_OF_STOCK|BELOW_THRESHOLD|INSUFFICIENT_DATA|BUSINESS_DAY_SMA_V1|bỏ qua LLM/);
  assert.doesNotMatch(collapsedHtml, /Đã xác minh/);

  // 2-column headers, urgency ordering (Robusta OUT_OF_STOCK before Arabica NEAR_EXPIRY/BELOW_THRESHOLD)
  assert.match(collapsedHtml, /Tình trạng tồn kho/);
  assert.match(collapsedHtml, /Hướng xử lý đề xuất/);
  assert.ok(collapsedHtml.indexOf('Cà phê Robusta 500g') < collapsedHtml.indexOf('Cà phê Arabica 250g'));
  assert.match(collapsedHtml, /Hết hàng/);
  assert.match(collapsedHtml, /Sắp hết hạn/);
  assert.match(collapsedHtml, /Chạm ngưỡng/);
  // Exact threshold wording fix (10 === 10 -> đã chạm ngưỡng cảnh báo)
  assert.match(collapsedHtml, /đã chạm ngưỡng cảnh báo/);
  assert.doesNotMatch(collapsedHtml, /đã xuống dưới ngưỡng cảnh báo/);
  // FEFO action appears before monitoring action for Arabica
  assert.ok(collapsedHtml.indexOf('FEFO') < collapsedHtml.indexOf('Theo dõi sát tốc độ bán'));

  // Deduplicated limitations
  assert.match(collapsedHtml, /Lưu ý về dữ liệu dự báo/);
  assert.match(collapsedHtml, /2 mặt hàng \(Cà phê Robusta 500g, Cà phê Arabica 250g\): Chưa đủ dữ liệu bán hàng để dự báo tin cậy\./);

  // Collapsed technical toggle & Fixed footer
  assert.match(collapsedHtml, /Chi tiết kỹ thuật &amp; Bằng chứng đối chiếu \(3\)/);
  assert.match(collapsedHtml, /Xem nhật ký phiên/);
  assert.match(collapsedHtml, /Đóng lại/);
  assert.match(collapsedHtml, /Phân tích mới/);
  assert.match(collapsedHtml, /scanSessionId=inv_sess_20261215_abc123/);

  // Expanded technical view preserves 100% Backend audit & evidence fields
  const expandedHtml = renderToStaticMarkup(React.createElement(panelMod.InventoryAnalysisModalView, {
    purpose: 'PACKAGED_INVENTORY_ANALYSIS',
    status: sampleStatus,
    error: null,
    submitting: false,
    retrying: false,
    showTechnical: true,
    onToggleTechnical: () => {},
    onClose: () => {},
    onStartAnalysis: () => {},
    onRetryFailed: () => {},
    titleId: 'inv-modal-title'
  }));
  assert.equal((expandedHtml.match(/overflow-y-auto/g) || []).length, 1);
  assert.match(expandedHtml, /inv_sess_20261215_abc123/);
  assert.match(expandedHtml, /ana_999/);
  assert.match(expandedHtml, /audit_777/);
  assert.match(expandedHtml, /graph_xyz/);
  assert.match(expandedHtml, /ckpt_888/);
  assert.match(expandedHtml, /ev_stock_robusta/);
  assert.match(expandedHtml, /ev_stock_arabica/);
  assert.match(expandedHtml, /ev_forecast_arabica/);
  assert.match(expandedHtml, /OUT_OF_STOCK/);
  assert.match(expandedHtml, /BUSINESS_DAY_SMA_V1 \(LOW\)/);
  assert.match(expandedHtml, /INSUFFICIENT_DATA; số ngày quan sát 30d: 0/);
  assert.match(expandedHtml, /An toàn \(bỏ qua LLM\)/);

  // PREPARED isolation keeps distinct title
  const preparedHtml = renderToStaticMarkup(React.createElement(panelMod.InventoryAnalysisModalView, {
    purpose: 'PREPARED_INVENTORY_ANALYSIS',
    status: { running: false, session: null },
    error: null,
    submitting: false,
    retrying: false,
    showTechnical: false,
    onToggleTechnical: () => {},
    onClose: () => {},
    onStartAnalysis: () => {},
    onRetryFailed: () => {},
    titleId: 'inv-prep-title'
  }));
  assert.match(preparedHtml, /Kết quả phân tích kho pha chế/);
});
