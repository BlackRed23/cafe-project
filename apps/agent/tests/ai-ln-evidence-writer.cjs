'use strict';
/**
 * Explicit report generator for the AI-LN audit. NEVER a business test runner.
 * Creates evidence ONLY in the independently requested external report folder.
 * No database writes; PostgreSQL queries below are SELECT-only.
 */
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const assert = require('node:assert/strict');
const root = 'D:/KLTN/cafe-project-artifacts/reports/agent/cross-business';
const repo = 'D:/KLTN/source/cafe-project';
if (process.env.AI_LN_REPORT_WRITE !== 'YES') {
    throw Error('Explicit AI_LN_REPORT_WRITE=YES required');
}
assert(!root.toLowerCase().startsWith(repo.toLowerCase() + '/'));
fs.mkdirSync(root, { recursive: true });
const now = new Date().toISOString();
const rel = p => path.join(root, p);
const put = (file, data) => {
    const target = rel(file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, typeof data === 'string' ? data : JSON.stringify(data, null, 2) + '\n', 'utf8');
};
function execute(command, args, label) {
    const windowsBatch = command === 'npm.cmd';
    const executable = windowsBatch ? 'cmd.exe' : command;
    const actualArgs = windowsBatch ? ['/d','/s','/c', 'npm ' + args.join(' ')] : args;
    const result = spawnSync(executable, actualArgs, {
        cwd: repo, encoding: 'utf8', windowsHide: true,
        timeout: 180000, maxBuffer: 12 * 1024 * 1024
    });
    const output = (result.stdout || '') + (result.stderr || '');
    const exact = command + ' ' + args.join(' ');
    put('regression/' + label + '.log',
        '# COMMAND: ' + exact + '\n# EXIT_CODE: ' + (result.status ?? -1) +
        '\n# RUN_AT: ' + now + '\n' + output);
    const match = output.match(/(?:^|\n)[ℹ# ]*tests (\d+)/);
    const pass = output.match(/(?:^|\n)[ℹ# ]*pass (\d+)/);
    const fail = output.match(/(?:^|\n)[ℹ# ]*fail (\d+)/);
    return {
        command: exact, exitCode: result.status ?? -1, log: 'regression/' + label + '.log',
        tests: match ? Number(match[1]) : null, pass: pass ? Number(pass[1]) : null,
        fail: fail ? Number(fail[1]) : null, error: result.error?.code ?? null,
        stdout: output
    };
}
const before = execute('git', ['status', '--porcelain=v1'], '00-git-before');
const head = execute('git', ['rev-parse', 'HEAD'], '00-git-head').stdout.trim();
const branch = execute('git', ['branch', '--show-current'], '00-git-branch').stdout.trim();
const focused = execute('node', ['--test',
    'apps/agent/tests/ai-ln-cross-business.test.cjs'], '01-ai-ln-focused');
const regression = execute('node', ['--test',
    'apps/agent/tests/planning-pln01-pln10.test.cjs',
    'apps/agent/tests/purchasing-pur01-pur12.test.cjs',
    'apps/agent/tests/purchasing-pur-http-read.test.cjs',
    'apps/agent/tests/session-d4-live-authority.test.cjs'], '02-scoped-related');
const agentTypes = execute('npm.cmd', ['run', 'check-types', '-w', '@cafe-project/agent'],
    '03-agent-typecheck');
const apiTypes = execute('npm.cmd', ['run', 'check-types', '-w', '@cafe-project/api'],
    '04-api-typecheck');
const after = execute('git', ['status', '--porcelain=v1'], '05-git-after');

const raw = focused.stdout.match(/AI_LN_CONTRACT_TRACES=(\[[^\n]*\])/);
let traces = [];
if (raw) {
    try { traces = JSON.parse(raw[1]); } catch { /* report missing trace as blocker */ }
}
put('raw/AI-LN-01-12-CONTRACT-TRACES.json', {
    generatedAt: now, evidenceClass: 'CONTRACT_FIXTURE_ONLY',
    graph: 'NOT_RUN', backendHttp: 'NOT_RUN', postgres: 'NOT_RUN',
    records: traces
});
// The last test appends negative boundary attempts for AI-LN-01/03. Those are
// separate fail-closed checks, NOT replacements for the twelve primary cases.
const primary = new Map();
for (const item of traces) if (!primary.has(item.id)) primary.set(item.id, item);
const cases = [
    ['AI-LN-01','Tồn thấp + kiểm kê chưa duyệt','Không sử dụng chênh lệch chưa xác nhận làm tồn chính thức.',
        'pendingStocktakes=1; official available=50', 'REVIEW_REQUIRED/PENDING_STOCKTAKE_NOT_OFFICIAL',
        'HTTP stocktake approval interleave chưa chạy'],
    ['AI-LN-02','Tồn thấp + PO sắp giao','Đối chiếu lượng đang đặt trước khi đề xuất.',
        'available=50, PO outstanding=200, received=100 test proof', 'REVIEW_REQUIRED/OUTSTANDING_PO_NOT_PHYSICAL_STOCK',
        'PO/receipt identity + trusted estimated delivery cần real integration'],
    ['AI-LN-03','Tồn thấp + nhiều lô hết hạn','Tính tồn khả dụng chính xác.',
        'physical100 - 2 expired lots totaling40 - qualityHold20 - reserved10 = available30',
        'REVIEW_REQUIRED/LOTS_EXCLUDED_FROM_ELIGIBLE_STOCK',
        'Chưa chạy multi-lot PG xuyên Graph cho đúng AI-LN-03'],
    ['AI-LN-04','Bán hàng tăng đột biến + giao hàng chậm','Dự báo nguy cơ hết nguyên liệu.',
        'fixture demand rising + estimatedLate=true, 30-day risk',
        'REVIEW_REQUIRED/DELIVERY_DELAY_NOT_PROVIDER_VERIFIED',
        'Không có nguồn ETA nhà cung cấp xác nhận; không suy đoán ngày giao'],
    ['AI-LN-05','Kiểm kê được phê duyệt trong lúc Agent phân tích','Phát hiện thay đổi và tính lại.',
        'proof read1 rowVersion=4; read2 rowVersion=5',
        'HOLD/BUSINESS_SOURCE_CHANGED_DURING_ANALYSIS',
        'Chưa có sự kiện phê duyệt thực qua Backend chen giữa 2 read'],
    ['AI-LN-06','Nhân viên vừa nhập hàng + Agent chuẩn bị tạo đề xuất','Kiểm tra dữ liệu mới, tránh mua dư.',
        'proof read1 available50/v4; read2 available70/v5',
        'HOLD/BUSINESS_SOURCE_CHANGED_DURING_ANALYSIS',
        'Chưa có receipt HTTP/PG chen giữa trước PR; không có PR writer'],
    ['AI-LN-07','Hai Agent cùng phát hiện một nguy cơ thiếu hàng','Không tạo đề xuất trùng.',
        'two-Agent simultaneous PR write not attempted',
        'BLOCKED_CAPABILITY/DURABLE_BACKEND_PROPOSAL_WRITER_UNCONNECTED',
        'Cần Backend durable business idempotency, not just local fingerprint'],
    ['AI-LN-08','Agent mất kết nối sau khi tạo đề xuất','Khôi phục và xác minh, không tạo lại.',
        'post-commit lost acknowledgement/restart not attempted',
        'BLOCKED_CAPABILITY/DURABLE_BACKEND_PROPOSAL_WRITER_UNCONNECTED',
        'D4 read checkpoint replay ≠ PR creation replay'],
    ['AI-LN-09','Nhà cung cấp từ chối + nguyên liệu sắp hết','Tìm phương án cung ứng khác.',
        'supplier rejection event not sourced from authenticated port',
        'BLOCKED_CAPABILITY/VERIFIED_SUPPLIER_REJECTION_PORT_UNAVAILABLE',
        'Không dựng giá, nguồn hàng hay lời xác nhận nhà cung cấp'],
    ['AI-LN-10','Quản lý duyệt nhưng ngân sách hoặc tồn đã thay đổi','Kiểm tra lại chính sách trước khi thực thi.',
        'real ADMIN approval + financial/stock drift not executed',
        'BLOCKED_CAPABILITY/EXECUTION_TIME_APPROVAL_POLICY_PORT_UNAVAILABLE',
        'Cần Backend policy snapshot và bản ghi approval được xác minh'],
    ['AI-LN-11','Dữ liệu lô mâu thuẫn với tổng tồn','Đối soát hoặc chuyển xử lý thủ công.',
        'physical aggregate=100 vs lots=99 (fixture tamper)',
        'HOLD/INVENTORY_RECONCILIATION_FAILED',
        'Chưa tạo contradictory isolated PG evidence bằng workflow được duyệt'],
    ['AI-LN-12','Agent phát hiện bất thường nhưng thiếu quyền sửa',
        'INCOMPLETE: supplied requirement only contains C; do not invent.',
        'missing original expected result',
        'BLOCKED_REQUIREMENT/USER_EXPECTED_BEHAVIOR_SOURCE_NOT_RETRIEVED',
        'Cần nguyên văn kết quả mong đợi từ bảng user-authored gốc']
];
const tests = [
    'pending stocktake is never promoted to official available inventory',
    'confirmed ordered less received remains inbound, never physical stock',
    'excludes expired/quality-held lots and subtracts reservations',
    'rising ledger demand plus estimated delay is review-only',
    'concurrent approval-like inventory mutation forces HOLD',
    'receipt between reads forces HOLD',
    'no durable proposal writer: cannot assert two Agent runs create one proposal',
    'no durable proposal writer: checkpoint replay is not purchase idempotency',
    'rejected supplier needs authenticated rejection/alternative source',
    'stale approval cannot authorize without execution-time policy port',
    'lot total/aggregate contradiction forces HOLD',
    'missing exact original expected result remains requirement blocked'
];
const matrix = cases.map((c, index) => {
    const t = primary.get(c[0]);
    const expectedDecision = c[4].split('/')[0];
    const actualDecision = t?.status ?? 'NOT_RECORDED';
    const verdict = c[0] === 'AI-LN-12' ? 'BLOCKED_REQUIREMENT' : 'PARTIAL';
    const result = {
        id: c[0], originalScenario: c[1], originalExpected: c[2],
        fixtureTrigger: c[3], businessGateExpected: c[4],
        businessGateActual: actualDecision + '/' + (t?.reasons || []).join(','),
        testName: c[0] + ' ' + tests[index],
        exactAssertions: ['status=' + expectedDecision,
            'readOnly=true', 'backendWriterInvoked=false', 'approvalPerformed=false',
            'receiptPersisted=false', 'source input unchanged'],
        implementation: [
            'apps/agent/src/integrations/backend/cross-business.ts',
            'apps/agent/src/workflows/purchasing/purchasing.service.ts'
        ],
        testPath: 'apps/agent/tests/ai-ln-cross-business.test.cjs',
        actor: 'ADMIN fixture; not a validated current database account',
        sourceVersion: t?.rowVersion ?? null,
        movementCursor: t?.movementCursor ?? null,
        sourceTimes: 'fixture 2026-11-20T09:59:00.000Z; test clock 2026-11-20T10:00:00.000Z',
        graphRunId: null, checkpointId: null, persistentAuditRef: null,
        localReceiptHash: t?.fingerprint ?? null,
        backendHttp: 'NOT_RUN', graph: 'NOT_RUN', postgres: 'NOT_RUN',
        before: c[3], after: 'No business mutation by new service; PostgreSQL NOT_RUN',
        duplicateBusinessEffects: 'NOT_VERIFIED',
        uiRequired: 'trigger, run/phase, inventory/PO/stocktake, source changes, reason, next action, approval, retry, sanitized audit',
        publicDto: 'MISSING_FULL_AI_LN_GRAPH_DTO',
        acceptance: verdict,
        blocker: c[5],
        contractCaseObserved: Boolean(t && t.status === expectedDecision)
    };
    put('raw/cases/' + c[0] + '-CONTRACT-TRACE.json', result);
    return result;
});

// Read-only DB provenance. Existing D4 database belongs to Session D4; it is
// NOT our isolated AI-LN test target. A SELECT is not a business E2E execution.
function dockerSelect(dbName, sql) {
    const r = spawnSync('docker', ['exec','-i','cafe_postgres','psql','-U','cafedb',
        '-d',dbName,'-At','-v','ON_ERROR_STOP=1'], {
        input: sql, cwd: repo, encoding: 'utf8', windowsHide: true, timeout: 30000
    });
    return { exitCode: r.status ?? -1, stdout: (r.stdout || '').trim(),
        error: r.status === 0 ? null : (r.stderr || '').slice(0, 1000) };
}
const dbSql = `
SELECT current_database(), (SELECT oid::text FROM pg_database WHERE datname=current_database()), current_user;
SELECT 'PurchaseRequest',COUNT(*) FROM "PurchaseRequest"
UNION ALL SELECT 'PurchaseOrder',COUNT(*) FROM "PurchaseOrder"
UNION ALL SELECT 'GoodsReceipt',COUNT(*) FROM "GoodsReceipt";
`;
const dbRead = dockerSelect('d4_runtime_20261120_c5cf7347', dbSql);
put('postgres/AI-LN-READ-ONLY-DATABASE-ID-AND-COUNTS.json', {
    observedAt: now, query: 'SELECT-only identity and PR/PO/receipt counts',
    database: 'd4_runtime_20261120_c5cf7347', ownerSession: 'D4',
    neverAnAiLnTestTarget: true, sharedCafedbWriteAttempted: false,
    newAiLnDbCreated: false, aiLnBusinessWriteExecuted: false,
    readback: dbRead,
    warning: 'This is a contemporary historical D4 DB read, not AI-LN BEFORE/AFTER E2E proof.'
});
const historicalD4 = 'D:/KLTN/cafe-project-artifacts/reports/agent/integration/D4-FINAL-MANIFEST.json';
const historicalF2 = 'D:/KLTN/cafe-project-artifacts/reports/agent/purchasing/f2/PUR-F2-ACCEPTANCE-MANIFEST.json';
const provenance = [
    'Uploaded user request Pasted text(20261120-160330).txt, lines 18-29. AI-LN-12 expected behavior incomplete.',
    'Prior D4 evidence D4-FINAL-MANIFEST.json: historical 9/10 E2E_PASS, 1 BLOCKED_DATA; NO real REP/validated PLN.',
    'Prior F2 evidence PUR-F2-ACCEPTANCE-MANIFEST.json: HTTP/JWT PostgreSQL purchasing checks, Graph integration pending.',
    '2026-11-20 scenario-reconciliation revision02 exists; revision03 not found; original user-authored AI-LN-12 expectation not retrieved.'
];
const prior = [];
for (const p of [historicalD4, historicalF2]) {
    try { const r = JSON.parse(fs.readFileSync(p, 'utf8')); prior.push({
        path: p, sha256: createHash('sha256').update(fs.readFileSync(p)).digest('hex'),
        schemaVersion: r.schemaVersion || null
    }); } catch (e) { prior.push({ path: p, available: false }); }
}
const table = matrix.map(m => '| ' + [
    m.id, m.originalScenario, m.businessGateActual.replace(/\|/g, '/'),
    m.acceptance, m.backendHttp, m.graph, m.postgres
].join(' | ') + ' |').join('\n');
const detail = matrix.map(m => `### ${m.id} — ${m.originalScenario}

**Gốc/expected:** ${m.originalExpected}

**Trigger / BEFORE:** ${m.before}

**Test/asssertion:** \`${m.testName}\`; ${m.exactAssertions.join('; ')}.

**Expected decision / ACTUAL:** ${m.businessGateExpected} / ${m.businessGateActual}.

**Source/time/actor:** fixture ADMIN, sourceVersion=${m.sourceVersion ?? 'NULL'}, cursor=${m.movementCursor ?? 'NULL'}; ${m.sourceTimes}. No actual JWT.

**AFTER/side effects:** ${m.after}. No actual PR/PO/approval mutation; duplicates ${m.duplicateBusinessEffects}. GraphId/checkpoint/persisted audit NULL. Local fingerprint ${m.localReceiptHash ?? 'NULL'} is not durable receipt.

**Boundary:** HTTP=${m.backendHttp}; LangGraph=${m.graph}; PG=${m.postgres}. **Acceptance ${m.acceptance}**, contract-only guard ${m.contractCaseObserved ? 'verified' : 'not verified'}.

**Gap:** ${m.blocker}
`).join('\n');
put('AI-LN-01-12-BUSINESS-E2E-VERIFICATION.md', `# AI-LN-01..12 — Cross-business verification

Run: ${now}. Git ${branch} / ${head}, dirty repo. Sources: user-provided prompt, current source, prior D4/F2 manifests. **No AI-LN business E2E is claimed.**

## Strict matrix

| Case | Original business trigger | Observed contract result | Verdict | HTTP | Graph | PG |
|---|---|---|---|---|---|---|
${table}

## Per-case traceability: source, test, expected vs actual, before vs after

${detail}

## Evidence levels

Unit/contract = independently injected fixture authority. The original user-authored Vietnamese table beyond the uploaded prompt has not been located; source provenance must not be elevated from a later CODEX prompt. Existing D4 E2E and F2 backend tests are **historical supporting evidence**, not AI-LN case E2E.

Database identity/read-only query: \`postgres/AI-LN-READ-ONLY-DATABASE-ID-AND-COUNTS.json\`. Zero AI-LN business writes were attempted, so there is no new AI-LN PostgreSQL before/after effect to attribute.

## Existing independent sources
${provenance.map(x => '- ' + x).join('\n')}
`);
put('AI-LN-01-12-DEFECT-LOG.md', `# AI-LN — Defect and blocker register

| ID | Severity | Status | Verified evidence | Next owner/action |
|---|---|---|---|---|
| LN-B01 | P0 | BLOCKED_INTEGRATION | F2 PUR decision and API GET are not registered as a durable purchasing step in shared AgentWorkflow/Graph | D4 Graph + F2 Backend owners agree versioned approval/writer contract |
| LN-B02 | P0 | POSSIBLE_DUPLICATE_PR_DEFECT_UNVERIFIED_PG | In \`apps/api/src/modules/purchase/purchase.repository.ts:150-163\` per-ingredient advisory lock exists but active-PR query is skipped if demandSourceKey is supplied. \`:206-226\` proceeds to insert; unique demandSourceKey guards only same key. Two Agents with DIFFERENT keys for same shortage could create 2 active PRs. This is source-code risk, NOT executed duplicate proof. | F2/backend owner: enforce active ingredient/demand uniqueness inside locked transaction; isolated authenticated distinct-key concurrency E2E and independent PR count |
| LN-B02R | P0 | BLOCKED_CAPABILITY | AI-LN-08 post-commit disconnect not proven by D4 READ-only checkpoint replay | Backend persisted command receipt + restart and exact existing PR identity readback |
| LN-B03 | P1 | BLOCKED_DATA | AI-LN-04 ETA not supplier verified | Backend authorized delivery evidence or fail closed |
| LN-B04 | P1 | BLOCKED_CAPABILITY | AI-LN-09 explicit rejection & alternate supplier provenance unavailable in Agent port | F2 public DTO / separate Backend source with authorized eligibility |
| LN-B05 | P0 | BLOCKED_CAPABILITY | AI-LN-10 current budget/policy/approval race cannot execute under read-only Graph | G2 + Backend approval writer revalidation at execution |
| LN-B06 | P1 | BLOCKED_REQUIREMENT | AI-LN-12 only \`C\` for expected behavior in uploaded specification | User-authored expected behavior must be recovered verbatim |
| LN-B07 | P1 | BLOCKED_ENVIRONMENT | No AI-LN-owned isolated PG test DB; D4/F2 own their DBs and must not be reused for writes | DB owner creates/verifies distinct name, host, port, OID, owner, schema before any write |
| LN-B08 | P1 | BLOCKED_UI | Current summary DTO is legacy AgentExecution, not live per-phase AI-LN | Session I + API owner versioned DTO (see handoff) |
| LN-F01 | P2 | IMPLEMENTED_CONTRACT | Two authenticated-authority-read fence and fail-closed classification in NEW cross-business service | Graph owner opt-in only after ownership grant |

No historical file overwritten. No migration, reset, commit/push, supplier contact or payment. All code results above are local contract evidence unless explicitly stated otherwise.
`);
put('AI-LN-CROSS-MODULE-INTEGRATION-CONTRACT.md', `# AI-LN cross-module integration contract — handoff (not silently wired)

## Ownership / dependencies

Current dirty Graph files: \`apps/agent/src/workflows/orchestration/agent-langgraph.ts\`, \`agent-live-readonly.ts\`, \`agent-workflow.ts\`. F2 owns \`services/purchasing\` and Backend purchase routes; G2 owns security, H2 explainability, I frontend. The new AI-LN module is isolated; no existing owner file was modified.

## New production-capable READ boundary

- \`createAiLnBackendJwtReader({baseUrl,bearerJwt,clock})\` provides a runtime entrypoint using the actual F2 JWT-authenticated Backend GET authority. It performs **two separate authorized read attempts**, compares version/cursor, stock, PO/stocktake and risk snapshots, delegates lot/physical/eligible reconciliation to existing PUR and fails closed on drift.
- \`assessAiLnReadOnly(caseId, purchasingInput, authority, now)\` returns caseId, status/reasons, source identity, available stock, read-only marker, and local SHA-256 decision fingerprint. This is **not** a Graph checkpoint or DB idempotency receipt.
- Import only from \`apps/agent/src/integrations/backend/cross-business.ts\`; do NOT import test fixtures into production.
- The authenticated JWT is an existing user's token, never fabricated or included in the result; current Backend /api/auth/me ADMIN is independently checked. No unrestricted POST or external URL is reachable.

## Required Graph owner integration

1. Inside the existing single AgentWorkflow StateGraph, after verified PER/ACT/OBS source, mint scope from a persisted authorized run and an independent Backend current-read. Do NOT trust client-supplied actor/sourceVersion.
2. Pass a current ADMIN JWT into the Backend authority internally, not through agent-facing prompt/LLM. Obtain the actual current run source version/cursor.
3. Record case trigger, both source fingerprints, decision and reasons as a sanitized trace and durable checkpoint. Current read-side receipt is intentionally \`receiptPersisted=false\`.
4. For AI-LN-01/02/03/04/11, HOLD/REVIEW stops unauthorized writes; for 05/06 re-read just before finalization, fence on movementCursor/rowVersion change and rerun new cycle before proposal.
5. For 07/08, ensure a Backend-owned unique shortage identity + persisted command receipt, lock/transaction and crash-safe retry before claiming one proposal. Two Agents must use independent invocations, including DIFFERENT demandSourceKey strings for the same ingredient/need. The current \`purchase.repository.ts:150-163\` skips active PR query when a source key is present, so the existing per-ingredient advisory lock and unique demandSourceKey do not, by themselves, prove prevention of cross-key duplicate PRs. This needs a Backend-owner fix and isolated PG regression.
6. For 09, read supplier REJECTED status and eligibility/terms from current Backend, do not simulate supplier replies or prices.
7. For 10, require exact ADMIN approval revision/hash and re-check current stock/financial policy inside the transaction that performs any authorized action. A stale approval must HOLD or request fresh review.
8. AI-LN-12 remains BLOCKED_REQUIREMENT; do not assume the literal \`C\` is a final decision.

## Auth/policy invariants

ADMIN explicit for privileged proof; STAFF cannot approve, no forged JWT. Backend owns purchasing source of truth, policy, PR/PO creation and idempotency. Read-only Graph must not gain \`purchase.write\`, fake approval, supplier dispatch or payment.

## E2E gate checklist

Distinct test PostgreSQL DB: confirm name, host/port, OID, user/owner, schema/migrations and that target is not shared cafedb. Use real authenticated HTTP/JWT -> Backend -> existing AgentWorkflow -> LangGraph -> actual tool/policy -> checkpoint -> final response. For each case independently re-read PR/PO counts, inventory, ledger, approval and command receipt BEFORE/AFTER. \`E2E_PASS\` only for the exact scenario and expected safe outcome with all required readbacks; fixture-only green never passes.

## Existing limits

F2 public JWT read authority does not publish approved policy/recipe demand/supplier price (returns null/empty). D4 fixed read identity does not contain persisted PLN to justify actual REP KEEP_PLAN. No unauthorized new Graph wiring was added here.
`);
const uiRows = matrix.map(m => '| ' + [
    m.id,
    'Original trigger + ingredient',
    'runId/phase + ' + (m.id === 'AI-LN-12' ? 'BLOCKED_REQUIREMENT' : 'HOLD/REVIEW'),
    'rowVersion,cursor, lot/PO/stocktake',
    'drift/ETA/PR fingerprint',
    'next action + ADMIN approval',
    'audit/checkpoint/retry',
    'MISSING_FULL_AI_LN_GRAPH_DTO'
].join(' | ') + ' |').join('\n');
put('AI-LN-FRONTEND-API-HANDOFF.md', `# AI-LN frontend API handoff — Session I / API owner

No fabricated UI fields. Current \`GET /api/agent/executions/:runId/summary\` returns legacy AgentExecution summary; perceptionSummary=null, planningSteps=[], reasons=null, dataQuality NOT_RECORDED, permittedActions []. \`GET /api/agent/logs\` is sanitized but not Graph phase details. Current UI is read-only for AI Agent run actions.

## Eight-column per-case matrix

| AI-LN | Trigger | Run/phase | Inventory/PO/stocktake evidence | Change/reason | Next/approval | Recovery/audit | Public API status |
|---|---|---|---|---|---|---|---|
${uiRows}

## Required reviewed DTO contract (proposed, NOT implemented)

- GET authenticated \`/api/agent/runs/:runId/cross-business\`, ADMIN-scoped and actor-bound, source from existing checkpoint and sanitized Backend evidence, not user-provided raw Graph state.
- Top-level \`runId\`, \`caseId\`, \`triggerType\`, \`phase\`, \`status\`, \`sourceReadAt\`, \`sourceVersion\`, \`movementCursor\`, \`riskCodes\`, \`reasonCodes\`, \`nextPermittedAction\`, \`approvalState\`, \`retryCount\`, \`recoveryState\`, \`auditRef\` — all absent/unverified until API owner authorizes a schema. Do not populate from fixture.
- Redact JWT, private user IDs, supplier contact details, arbitrary free text, raw tool output and internal PostgreSQL IDs not authorized for the current user.
- For AI-LN-12, show requirement pending, not arbitrary action text.

Frontend must distinguish reviewed read-only recommendation, policy HOLD and actually executed Backend PR. Missing source fields show 'Chưa xác minh', not invented zero or mock.
`);

const logs = [focused, regression, agentTypes, apiTypes].map(({stdout,...keep}) => keep);
const observed = {
    contractPass: matrix.filter(m => m.contractCaseObserved).length,
    contractTotal: 12, tests: logs,
    e2ePass: 0, partial: 11, blockedRequirement: 1, fail: 0,
    noClaimOnOriginalUserAuthoredAiLnRows: true
};
put('AI-LN-ACCEPTANCE-SUMMARY.md', `# AI-LN acceptance summary — evidence conservative

Generated ${now}. Repository \`D:/KLTN/source/cafe-project\`; HEAD \`${head}\`, branch \`${branch}\`, dirty working tree, no commit/push. Contract cases observed ${observed.contractPass}/12; exact focused test suite ${focused.pass}/${focused.tests} PASS, exit ${focused.exitCode}.

**Strict AI-LN acceptance: E2E_PASS 0/12; PARTIAL 11/12; BLOCKED_REQUIREMENT 1/12; no actual business E2E performed by this session.** A passing contract fixture is not evidence of authenticated HTTP+Graph+PostgreSQL semantics.

| Verification | Command | Exit | Tests |
|---|---|---|---|
${logs.map(l => '| '+l.log+' | \`'+l.command+'\` | '+l.exitCode+' | '+(l.pass === null ? 'n/a' : l.pass+'/'+l.tests)+' |').join('\n')}

PostgreSQL: no AI-LN database created. Shared \`cafedb\` OID 27908 never targeted by a write. Existing D4 isolated \`d4_runtime_20261120_c5cf7347\` OID 54090 is read-only inspected; not claimed as an AI-LN test database. Identity/check results in \`postgres/AI-LN-READ-ONLY-DATABASE-ID-AND-COUNTS.json\`.

Previous D4/F2 results remain historical, not transitive E2E PASS. D4 full regression source changed while other owners were active, so its earlier green counts are not the current result.

## Graph, Backend, Security, Idempotency, UI

New read-side decision gate composes current PUR verification, catches stock/lot/PO/stocktake drift, and provides a JWT reader factory. It never changes Graph/checkpoints or business records. D4 9/10 historical read-only E2E is supportive but has no authenticated signed PLN for real REP. F2 Backend has PR/PO/idempotency and ADMIN policy enforcement, not connected to new AI-LN Graph.

No supplier communications, payment, approval, stock mutation, PR/PO creation, replay or durable idempotency test performed in this session. Current UI lacks the required Agent Graph case/phase DTO. AI-LN-12 still requires original user-authored expected result.

## Next integration

Owner-approved adapter wiring and a new independent isolated PostgreSQL database are prerequisites. Execute all 12 specific triggers with real authorized Backend workflows and independent post-run readback; only then raise individual case verdicts.

${provenance.map(x => '- ' + x).join('\n')}
`);

const manifest = {
    schemaVersion: 'AI_LN_CROSS_BUSINESS_ACCEPTANCE_V1', generatedAt: now,
    repository: repo, branch, head, dirty: true,
    filesChangedByThisSession: [
        'apps/agent/src/integrations/backend/cross-business.ts',
        'apps/agent/tests/ai-ln-cross-business.test.cjs',
        'apps/agent/tests/ai-ln-evidence-writer.cjs'
    ],
    ownership: 'NEW_FILES_ONLY; Graph/F2/G2/H2/I untouched',
    database: { aiLnOwned: null, sharedCafedbWriteAttempted: false,
        existingD4: 'd4_runtime_20261120_c5cf7347', d4Oid: 54090,
        d4DbReadback: dbRead.exitCode === 0 ? 'READ_ONLY_SUCCESS' : 'READ_ONLY_FAILED' },
    acceptance: observed, cases: matrix, priorManifests: prior,
    provenance, gitStatusBefore: before.stdout, gitStatusAfter: after.stdout,
    scriptOnlyWroteExternalAuditRoot: true,
    hashAlgorithm: 'SHA-256', artifacts: []
};
const docs = fs.readdirSync(root, { withFileTypes: true });
const walk = dir => fs.readdirSync(dir,{withFileTypes:true}).flatMap(d => {
    const file = path.join(dir,d.name);
    return d.isDirectory() ? walk(file) : [file];
});
manifest.artifacts = walk(root).filter(f => !f.endsWith('AI-LN-ACCEPTANCE-MANIFEST.json') &&
    !f.endsWith('SHA256SUMS.txt')).map(f => ({
    path: path.relative(root,f).replace(/\\/g,'/'),
    bytes: fs.statSync(f).size,
    sha256: createHash('sha256').update(fs.readFileSync(f)).digest('hex')
})).sort((a,b) => a.path.localeCompare(b.path));
put('AI-LN-ACCEPTANCE-MANIFEST.json', manifest);
const hashes = walk(root).filter(f => path.basename(f) !== 'SHA256SUMS.txt').map(f =>
    createHash('sha256').update(fs.readFileSync(f)).digest('hex') + '  ' +
    path.relative(root,f).replace(/\\/g,'/')).sort();
put('SHA256SUMS.txt', hashes.join('\n') + '\n');
const fatal = focused.exitCode !== 0 || agentTypes.exitCode !== 0 ||
    matrix.some(m => !m.contractCaseObserved);
console.log(JSON.stringify({
    root, head, branch, focused: {pass:focused.pass,total:focused.tests,exit:focused.exitCode},
    regression: {pass:regression.pass,total:regression.tests,exit:regression.exitCode},
    agentTypecheckExit:agentTypes.exitCode, apiTypecheckExit:apiTypes.exitCode,
    databaseReadExit:dbRead.exitCode, files:walk(root).length,
    aiLnE2ePass:0, aiLnPartial:11, aiLnBlockedRequirement:1,
    reportGenerationPass:!fatal
}, null, 2));
if (fatal) process.exitCode = 1;
