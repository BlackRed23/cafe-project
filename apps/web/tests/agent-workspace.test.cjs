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
  const router = { Link: ({ to, children, ...rest }) => React.createElement('a', { href: to, ...rest }, children),
    useSearchParams: () => [new URLSearchParams(), () => {}] };
  const mockIcons = new Proxy({}, { get: () => Icon });
  const pill = load('src/features/agent/AgentStatusPill.tsx', { './agentWorkspace.presentation': p });
  const purchasingPanel = load('src/features/agent/GraphPurchasingPanel.tsx', {
    'react-router-dom': router,
    '../../api/graphPurchasing.api': { graphPurchasingApi: {} },
    '../../components/common/ConfirmDialog': { ConfirmDialog: () => null },
    './AgentStatusPill': pill
  });
  const factory = isAdmin => load('src/pages/admin/AdminAgentWorkspacePage.tsx', {
    'react-router-dom': router, 'lucide-react': mockIcons,
    '../../contexts/AuthContext': { useAuth: () => ({ isAdmin, isStaff: !isAdmin }) },
    '../../api/agentWorkspace.api': { agentWorkspaceApi: {} },
    '../../api/purchaseRequests.api': { purchaseRequestsApi: {} },
    '../../features/agent/agentWorkspace.presentation': p,
    '../../features/agent/AgentStatusPill': pill,
    '../../features/agent/GraphPurchasingPanel': purchasingPanel,
    '../../features/agent/agent-workspace.css': {}
  }).AdminAgentWorkspacePage;
  const admin = renderToStaticMarkup(React.createElement(factory(true)));
  assert.match(admin, /Trung tâm AI Agent/);
  assert.match(admin, /Đề xuất mua hàng của Agent/);
  assert.match(admin, /Mã run do Backend cung cấp/);
  assert.match(admin, /Chưa khả dụng: không có endpoint hội thoại đã xác minh/);
  assert.match(admin, /disabled=""/);
  assert.match(admin, /aria-label="Phân trang nhật ký"/);
  assert.match(admin, /Lập lại kế hoạch/);
  assert.match(admin, /Đây là đường dẫn tới trang nghiệp vụ có thật/);
  const staff = renderToStaticMarkup(React.createElement(factory(false)));
  assert.match(staff, /STAFF có quyền xem nhật ký/);
  assert.doesNotMatch(staff, /Đề xuất mua hàng của Agent/);
  assert.doesNotMatch(staff, /Mã run do Backend cung cấp/);
  assert.match(staff, /Không có nút tự phê duyệt/);
});

test('UI-09/responsiveness: new page is discoverable in existing navigation, has responsive and reduced-motion rules', () => {
  const route = fs.readFileSync(path.join(root,'src/routes/AppRoutes.tsx'),'utf8');
  const sidebar = fs.readFileSync(path.join(root,'src/components/admin/Sidebar.tsx'),'utf8');
  const css = fs.readFileSync(path.join(root,'src/features/agent/agent-workspace.css'),'utf8');
  assert.match(route, /path="agent" element={<AdminAgentWorkspacePage/);
  assert.match(sidebar, /"Trung tâm AI Agent", path: "\/admin\/agent"/);
  assert.match(css, /max-width: 600px/);
  assert.match(css, /max-width: 800px/);
  assert.match(css, /prefers-reduced-motion/);
});
