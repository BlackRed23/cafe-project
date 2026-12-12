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
