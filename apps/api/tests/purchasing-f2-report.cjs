'use strict';
/** F2 append-only evidence writer. Reads raw actual trace files; NEVER opens a DB
 * connection or edits Session D4 Graph, existing acceptance runs, or business state.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const root = 'D:/KLTN/cafe-project-artifacts/reports/agent/purchasing';
const f2 = path.join(root, 'f2');
const read = n => JSON.parse(fs.readFileSync(path.join(f2, n), 'utf8'));
const hash = p => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const pur = read('F2-PUR01-12-REAL-CASE-EVIDENCE.json');
const nh = read('F2-NH-FULL-HTTP-REAL-EVIDENCE.json');
const replay = read('F2-PUR10-POST-RESTART-REPLAY.json');
const security = read('F2-SECURITY-JWT-EVIDENCE.json');
const runId = fs.readFileSync(path.join(f2, 'F2-RUN-ID.txt'), 'utf8').trim();
assert.match(runId, /^PUR-F2-20261120-[a-f0-9]{12}$/);
assert.equal(pur.runId, runId);
assert.equal(nh.database, 'pur_f2_20261120');
assert.equal(pur.database.name, 'pur_f2_20261120');
assert.equal(pur.database.oid, 16384);
assert.equal(nh.scenarios.length, 28);
assert.ok(nh.scenarios.every(x => x.verdict === 'PASS'));
assert.equal(nh.requests.length, 263);
assert.equal(pur.cases.length, 12);
assert.equal(replay.status, 'E2E_PASS');
assert.equal(security.verdict, 'E2E_PASS');
assert.deepStrictEqual(replay.after, replay.before);
assert.equal(replay.HTTP.length, 3);
assert.deepStrictEqual(replay.HTTP.map(x => x.status), [201, 201, 409]);
const statusOrder = ['PUR-01','PUR-02','PUR-03','PUR-04','PUR-05','PUR-06',
    'PUR-07','PUR-08','PUR-09','PUR-10','PUR-11','PUR-12'];
assert.deepStrictEqual([...new Set(pur.cases.map(x => x.caseId))].sort(), [...statusOrder].sort());
const origins = {
    'PUR-01':['NH-09'], 'PUR-02':[], 'PUR-03':[], 'PUR-04':[],
    'PUR-05':['NH-16'], 'PUR-06':['NH-22'], 'PUR-07':[],
    'PUR-08':['NH-01'], 'PUR-09':['NH-02'],
    'PUR-10':['NH-16','NH-21'], 'PUR-11':['NH-16'], 'PUR-12':['NH-09']
};
const paths = {
    'PUR-01':'apps/api/src/modules/ingredient/ingredient.service.ts:38-106; apps/api/src/modules/agent/ingredient-demand-risk.ts:206-342',
    'PUR-02':'apps/api/src/common/ingredient-reorder.ts:15-67; apps/api/src/modules/ingredient/ingredient.service.ts:152-165; apps/api/src/modules/system-setting/system-setting.service.ts:48-60',
    'PUR-03':'apps/api/src/modules/recipe/recipe.service.ts:8-72,247-323; apps/api/src/modules/recipe/recipe.route.ts:16-51',
    'PUR-04':'apps/api/src/modules/ingredient/ingredient-lot.service.ts:21-43; apps/api/src/common/ingredient-batch-availability.ts:1-19',
    'PUR-05':'apps/api/src/modules/purchase/purchase-order.service.ts:529-625; apps/agent/src/tools/selection/tool-business-read.ts:283-350',
    'PUR-06':'apps/api/src/modules/purchase/purchase.route.ts:101-118; apps/api/src/modules/supplier/supplier.service.ts:131-150',
    'PUR-07':'apps/agent/src/workflows/purchasing/purchasing.service.ts:1-210; apps/agent/src/integrations/backend/purchasing-read.ts:66-185',
    'PUR-08':'apps/api/src/modules/purchase/purchase.route.ts:123-125; apps/api/src/modules/purchase/purchase.service.ts:329-355',
    'PUR-09':'apps/api/src/modules/purchase/purchase.route.ts:125-127; apps/api/src/modules/agent/purchase-proposal.route.ts:37-51',
    'PUR-10':'apps/api/src/modules/purchase/purchase-order.service.ts:50-63,175-218,529-625; apps/api/src/modules/purchase/purchase.repository.ts:234-489',
    'PUR-11':'apps/api/src/modules/purchase/purchase-order.service.ts:529-625; apps/api/src/modules/purchase/purchase.repository.ts:281-489',
    'PUR-12':'apps/api/src/modules/purchase/purchase.route.ts:20-138; apps/api/src/modules/agent/purchase-proposal.route.ts:20-51'
};
const summary = {
    'PUR-01':'Actual Ingredient + three owned lot imports: physical 100, usable 50, reserved 0, threshold 70, shortage 20, Backend risk cursor/version matched Prisma; only read actions inside verification',
    'PUR-02':'Backend approved-value source setting WEEKLY=DATABASE; Supplier mapping pack 25, MOQ 2; real service calculates 2 packs / 50 grams, usable 50; no public approved policy or authenticated purchase-quantity DTO',
    'PUR-03':'Authenticated active Recipe DTO yields two servings with 10 gram base; four requested servings require 20 gram; no authoritative requested-product-quantity demand API',
    'PUR-04':'Expired 20 and quarantined 30 excluded; FEFO ordered batches, physical 100 and usable 50, read-only verification source unchanged',
    'PUR-05':'Real partial PO 10 ordered, 7 received, outstanding 3; physical and ledger 7. Outstanding supply never credited as received stock',
    'PUR-06':'Real eligible supplier ACTIVE READY, INACTIVE NEEDS_SUPPLIER, reactivated READY; STAFF eligibility GET 403; no invented terms',
    'PUR-07':'Actual ADMIN JWT and three public Backend reads attest rowVersion/cursor and 50 available; read-only PUR correctly INSUFFICIENT_EVIDENCE due to absent approved policy/supplier snapshot; no executable recommendation',
    'PUR-08':'Real ADMIN-created PENDING PR with persisted item/requestedBy, no approver, zero PO before approval; STAFF permitted PR GET',
    'PUR-09':'Real STAFF approve forbidden 403 twice, active ADMIN approved PR with approvedBy/At; no PO without explicit create',
    'PUR-10':'NH-16 concurrent receipts 201 vs 409 and only one committed, NH-21 concurrent source-key PR de-dup + PG lock waiters; after stopping/restarting real F2 Backend, replay exact PR and receipt 201/201 and conflicting receipt 409, persisted PG before/after deeply identical',
    'PUR-11':'PO PARTIALLY_RECEIVED; GoodsReceipt confirmed; 7 received out of 10, outstanding 3; Ingredient 7, lot total 7, one IMPORT ledger movement 7 with cursor',
    'PUR-12':'Real ADMIN PR APPROVED -> PO RECEIVED -> GoodsReceipt and one inventory IMPORT of 10 with audit, no external supplier/payment; missing actual Agent recommendation-to-Backend-PR write handoff'
};
const gaps = {
    'PUR-02':'Backend reorder service invoked with real PG but NOT via authenticated public HTTP reorder endpoint; target policy source in DATABASE lacks explicit approved-policy authorization',
    'PUR-03':'Authorized Recipe GET returns quantityBase and yield, but requested-product-quantity demand composition was calculated in F2 verifier, not via an authoritative Backend requested-demand API',
    'PUR-07':'Backend public read does not publish versioned approved purchase policy + supplier terms as a single proof; Agent correctly returns INSUFFICIENT_EVIDENCE instead of inventing a recommendation',
    'PUR-10':'Decision fingerprint duplicate detection still contract-level for the Agent. E2E_PASS specifically for the Backend durable PR/PO/receipt acceptance boundary; lost-response retry simulated by committed-request replay, not real supplier acknowledgment',
    'PUR-12':'The full allowed Backend PR/PO/receipt lifecycle passed; missing live Agent PUR recommendation -> Backend proposal -> human approval integration, Graph owned by Session D4'
};
const caseDir = path.join(f2, 'cases');
fs.mkdirSync(caseDir, { recursive: true });
const cases = [];
for (const caseId of statusOrder) {
    const row = pur.cases.find(x => x.caseId === caseId);
    assert.ok(row);
    const nhCases = origins[caseId].map(id => {
        const test = nh.scenarios.find(x => x.id === id);
        assert.ok(test?.verdict === 'PASS');
        return { id, expected:test.expected, actual:test.actual,
            linkedHttp:nh.requests.filter(r => test.evidence.includes(r.id)).map(r => ({
                requestId:r.id,method:r.method,endpoint:r.url,jwtRole:r.role,
                httpStatus:r.status,at:r.time
            })) };
    });
    const verdict = caseId === 'PUR-10' ? 'E2E_PASS' : row.verdict;
    const caseHttp = pur.http.filter(r => row.httpRefs.includes(r.requestId));
    const raw = {
        schemaVersion:'PUR_F2_CASE_TRACE_V1',caseId,sessionRunId:runId,
        postgres:pur.database,branch:'dateduy',
        currentHeadAtPreflight:'a6afab64d5ca7fedfc550ae5926a82c08c60bce4',
        verdict,originalF2CaseVerdict:row.verdict,
        before:row.before,after:row.after,
        beforeStock:row.beforeStock || null,afterStock:row.afterStock || null,
        expected:row.expected,actual:row.actual,
        assertions:row.assertions,
        sourceBackendFunctions:paths[caseId],
        actualHttp:caseHttp,
        actualNhCorrelatedTests:nhCases,
        sourceCaseEvidencePath:'f2/F2-PUR01-12-REAL-CASE-EVIDENCE.json',
        sourceNhEvidencePath:'f2/F2-NH-FULL-HTTP-REAL-EVIDENCE.json',
        fixtureStageSeparated:pur.setup,
        businessWritesFromTestRunner:'ONLY_AUTHORIZED_BACKEND_HTTP',
        limitations:gaps[caseId] || 'Synthetic data in separate F2 PostgreSQL; no live supplier/email/payment; no shared Graph run',
        whyPass:summary[caseId],
        backendRestartReplay:caseId==='PUR-10'?replay:null,
        note:'The case-level global count snapshot surrounds a verifier. For NH-origin business writes see linked NH HTTP traces and original NH assertion. No production/cafedb effects.'
    };
    const filename = caseId + '-REAL-EVIDENCE.json';
    fs.writeFileSync(path.join(caseDir, filename),JSON.stringify(raw,null,2));
    cases.push({ caseId, verdict, originalF2CaseVerdict:row.verdict,
        status:row.actual?.status || row.actual?.poStatus || null,
        assertionCount:row.assertions,sourceNhCases:origins[caseId],
        httpCallsInVerifier:caseHttp.length,
        sourceFile:'f2/cases/'+filename,
        why:summary[caseId], limitation:gaps[caseId] || null });
}
assert.equal(cases.filter(x => x.verdict === 'E2E_PASS').length,8);
assert.equal(cases.filter(x => x.verdict === 'PARTIAL').length,4);

const heading = `\n\n---\n\n## SESSION F2 ADDENDUM — ${runId}\n\n`;
const reportPaths = {
    verification:'PUR-01-12-BUSINESS-API-VERIFICATION.md',
    defect:'PUR-01-12-DEFECT-LOG.md',
    agent:'PUR-AGENT-INTEGRATION-CONTRACT.md',
    frontend:'PUR-FRONTEND-API-INTEGRATION-CONTRACT.md'
};
// Don't silently append a duplicate on report reruns.
function appendReport(filename, content) {
    const p=path.join(root,filename);
    assert.ok(fs.existsSync(p),`Historical F report missing: ${filename}`);
    const previous=fs.readFileSync(p,'utf8');
    if(previous.includes('## SESSION F2 ADDENDUM — '+runId)) {
        const begin=previous.indexOf('\n\n---\n\n## SESSION F2 ADDENDUM — '+runId);
        assert.ok(begin>0,'Existing F2 addendum is not in append-only position');
        fs.writeFileSync(p,previous.slice(0,begin)+heading+content);
    } else {
        fs.appendFileSync(p,heading+content);
    }
}
const literal=(x,max=1500)=>{
    const s=JSON.stringify(x);
    return s.length>max?s.slice(0,max)+'…':s;
};
const table=cases.map(c=>`| ${c.caseId} | **${c.verdict}** | ${c.sourceNhCases.join(', ') || '—'} | ${c.httpCallsInVerifier} | ${c.why.replace(/\|/g,'/')} | ${c.limitation||'Real F2 authorized boundary verified'} |`).join('\n');
let v=`**Environment:** F2-only docker postgres:15-alpine, 127.0.0.1:55452, PostgreSQL 15.20, database \`pur_f2_20261120\` OID **16384**, dedicated test users ADMIN/STAFF and application on 127.0.0.1:5014 / :5015. No use of shared \`cafedb\` for fixture writes. Branch \`dateduy\`, preflight HEAD \`a6afab64d5ca7fedfc550ae5926a82c08c60bce4\`.\n\n`;
v+='**Schema origin:** read-only schema-only + _prisma_migrations metadata backup from existing healthy \`cafedb\`, restored into a fresh independent database. No customer, supplier, inventory or user business data copied. Historical migration had explicit current_database=cafe-kltn and user-baseline checksum, so direct fresh DB migration was blocked and was not bypassed/edited. Isolated F2 prisma migrate status confirmed 15/15 metadata. Synthetic actors provisioned only as test setup in F2.\n\n';
v+='**Executed:** reused existing NH-01..NH-22 + NH-05R/07R/11R/14R/18R/21R via real HTTP/JWT/Backend/Prisma/Postgres: **28/28 PASS, 263 HTTP requests**, no supplier contact or payment. F2 independent PUR verifier **12 scenarios**, correlated **30 HTTP calls**, corrected 2 Backend reorder defects and reran: **8 E2E_PASS (including PUR-10 post-restart proof), 4 PARTIAL, 0 FAIL**. The initial raw PUR run records PUR-10 PARTIAL before a separately correlated real backend restart/replay. Later evidence upgrades it only at Backend write boundary, not Agent Graph.\n\n';
v+='**Case matrix** (all decisions assessed against the defined case boundary, not mere HTTP 200):\n\n| Case | Final verdict | Correlated NH tests | New HTTP calls | Expected vs actual + why | Limitations |\n|---|---|---|---:|---|---|\n'+table+'\n\n';
v+='### Per-case A–F evidence: BEFORE / WHERE & STEPS / EXPECTED VS ACTUAL / AFTER / WHY / LIMITATIONS\n\n';
for(const c of cases){
    const raw=JSON.parse(fs.readFileSync(path.join(f2,c.sourceFile.slice(3))));
    const pathsUsed=raw.sourceBackendFunctions;
    const ownHttp=raw.actualHttp.map(x=>`${x.method} ${x.endpoint} [${x.jwtRole}] => HTTP ${x.httpStatus} (${x.requestId})`).join('; ') || 'No additional HTTP at verifier; original NH HTTP trace linked below';
    const srcHttp=raw.actualNhCorrelatedTests.map(x=>`${x.id}: ${x.linkedHttp.map(r=>`${r.method} ${r.endpoint} [${r.jwtRole}] ${r.httpStatus}`).join('; ')}`).join(' | ') || 'Not NH-origin';
    v+=`#### ${c.caseId} — ${c.verdict}\n\n`;
    v+=`A. **BEFORE:** fixture/mutable setup separated from tested business effect. Global verifier count snapshot: \`${literal(raw.before,500)}\`. Where NH originated earlier, refer to \`${c.sourceNhCases.join(', ')}\` real BEFORE business assertions.\n\n`;
    v+=`B. **WHERE & ACTUAL STEPS:** ${pathsUsed}. Verifier HTTP ${ownHttp}. Historical same-run NH sequence ${srcHttp}. Test-owned ADMIN/STAFF JWT, real Backend source, Prisma and F2 database.\n\n`;
    v+=`C. **EXPECTED VS ACTUAL:** ${c.why}. Observed \`${literal(raw.actual,900)}\`; expected: ${raw.expected}. Assertions=${raw.assertions}.\n\n`;
    v+=`D. **BEFORE VS AFTER:** verifier count snapshot \`${literal(raw.after,450)}\`. `;
    if(raw.beforeStock && raw.afterStock) v+=`Ingredient BEFORE physical=${raw.beforeStock.physical},cursor=${raw.beforeStock.movementCursor}; AFTER physical=${raw.afterStock.physical},cursor=${raw.afterStock.movementCursor}. `;
    v+='For earlier PR/PO/receipt mutations, before/after at original NH verification are referenced in the correlated NH case request and actual outcome, NOT wrongly attributed to the later verification GET.\n\n';
    v+=`E. **WHY ${c.verdict}:** ${c.why}. Original NH case verdicts: ${raw.actualNhCorrelatedTests.map(n=>n.id+'=PASS').join(', ')||'not applicable'}. `;
    if(c.caseId==='PUR-10')v+='Real process restart replay HTTP 201/201/409 with precisely unchanged persisted PostgreSQL PR, PO, GoodsReceipt, movement and receipt count. ';
    v+='\n\n';
    v+=`F. **LIMITATIONS:** ${c.limitation||'F2 isolated synthetic database evidence; no supplier/payment/external trust and no shared LangGraph E2E.'}. Raw individual JSON: \`${c.sourceFile}\`.\n\n`;
}
v+='### Identity, audit and regression evidence\n\n';
v+='- Database name/OID, schema/migrations: \`f2/F2-ACTOR-BOOTSTRAP.json\`, \`f2/F2-SCHEMA-BOOTSTRAP.log\`, \`f2/F2-MIGRATION-METADATA-BOOTSTRAP.log\`; revalidated F2 DB identity as part of runner before all operations.\n';
v+='- Raw HTTP roles/statuses, PR/PO/receipt IDs, document state and audit: \`f2/F2-NH-FULL-HTTP-REAL-EVIDENCE.json\` (263 requests) and \`f2/F2-PUR01-12-REAL-CASE-EVIDENCE.json\` (30 verifier requests). Per-case complete JSON in \`f2/cases/\`.\n';
v+='- Real current-user JWT RBAC: \`f2/F2-SECURITY-JWT-EVIDENCE.json\` (STAFF GET PO 403, STAFF approve stocktake and agent proposal 403, ADMIN GET PO 200, actual STAFF receipt 201 in NH).\n';
v+='- Durable idempotency: \`f2/F2-PUR10-POST-RESTART-REPLAY.json\` with real Backend process stopped and restarted, two accepted replays and one conflicting key denied, no DB difference.\n';
v+='- **Post-receipt Agent hook limitation:** F2 Backend process emitted `[AI_AGENT] Failed to scan inventory after purchase receive` with `AgentServiceError: Forbidden` (403) from an asynchronous `scanInventoryViaAgentService` call (`apps/api/src/modules/purchase/purchase.service.ts:548-562`). The surrounding Backend code catches/logs the failure; persisted receipt/stock/ledger acceptance still passed, but Agent post-receipt scan was **not verified**. F2 did not grant cross-service authorization or modify Session D4. This is a separately tracked integration gap, not an automatic PR/PO failure.\n';
v+='- F2 focused tests **33/33 PASS**; scoped regression **150/150 PASS**; Agent+API TypeScript **2/2 PASS**, isolated external-output builds **2/2 PASS**; exact commands/exit codes and SHA entries are in F2 acceptance manifest.\n\n';
v+='**Verdict:** PUR 8/12 E2E_PASS, 4/12 PARTIAL (02,03,07,12), zero FAIL. Backend NH-01..22 + extended 28/28 PASS. Never interpret correct policy HOLD, invoice reconciliation or PR recommendation as supplier payment/order completion. Session D4 shared Graph remains unchanged by F2.\n';
appendReport(reportPaths.verification,v);

let d=`**F2 confirmed defects and mitigations** (distinct from failed test fixture assumptions):\n\n`;
d+='1. **F2-DEFECT-01 — valid `gram` baseUnit rejected in purchasing reorder**: `apps/api/src/common/ingredient-reorder.ts:23` accepted g/ml/piece, while Ingredient REST accepts gram and `apps/api/src/common/unit-conversion.ts:12-24` maps gram↔g. Reproduced real backend service HttpError `Unsupported planning snapshot` against actual F2 Ingredient. Fixed allowlist to include gram (1:1 only), no invented conversion. Retest F2-PUR02 source result 2 packs / 50 gram, production Backend POST-only demand not invented. Regression `purchasing-f2-reorder-eligibility.test.cjs` PASS.\n';
d+='2. **F2-DEFECT-02 — quarantined/recalled lots counted eligible in reorder**: `apps/api/src/common/ingredient-reorder.ts:30-31` used FEFO expiry ranking but omitted `qualityStatus`. Fixed typed batch to include quality and filter `qualityStatus===AVAILABLE` plus unexpired. Actual F2 stock 100 physical, 20 expired, 30 QUARANTINED, eligible50; purchasing correctly uses 50. Test verifies alternative RECALLED; no Shared Graph changed.\n';
d+='3. **F2-CONTRACT-01 — legacy Backend source `gram` normalization at Agent read boundary**: `apps/agent/src/integrations/backend/purchasing-read.ts:17-20,166-174` strict old parser rejected real Ingredient DTO gram. Restrict accepted legacy aliases gram/gr to exact canonical g; F2 live JWT PUR-07 now sourceAttested true and missing approved policy returns correct INSUFFICIENT_EVIDENCE, instead of rejecting a trusted source. This is independent PER/PLN/TOOL ownership-safe change.\n\n';
d+='**Test fixture corrections (not Backend defects):** initial F2 script incorrectly treated GET/PATCH system setting response as unwrapped (actual `{setting:...}`), used packSize25 for purchaseUnit gram (Backend correctly rejects nonstandard factor) and created a requiresRecipe product without initial recipe (Backend correctly rejected). Changed test fixture to setting.value nested, purchaseUnit `gói` and product `requiresRecipe:false` before installing a recipe. Historical failing trace files kept for audit; latest retest 0 FAIL.\n\n';
d+='**Historical migration blocker:** source migration `20261116090000_expand_preserve_legacy` has explicit `cafe-kltn` DB identifier and verified baseline checks. Do NOT remove those guards and do NOT run on shared `cafedb`. F2 used schema-only and migration-metadata read-copy (no business data) to a new isolated container. This proves schema compatibility but not a clean `migrate deploy` installation from scratch.\n\n';
d+='**Open gaps and ownership:**\n\n';
d+='- **P0 PUR-02/07/12** Backend must publish consolidated, versioned, active-policy-approved ingredient purchase decision/target + supplier terms and current JWT actor proof. Current `ingredientService.calculateReorderQuantity` may be called by Backend code but no public authenticated reordering API exists; F2 cannot invent endpoint or approval.\n';
d+='- **P0 PUR-03** authoritative recipe quantity/yield exists via `GET /api/products/:productId/recipes/active`, but requested product/servings demand proof endpoint with scope/version is absent. Independent test arithmetic is not production mutation authority.\n';
d+='- **P0 PUR-12** no fully wired Agent recommendation->Backend proposal->ADMIN approval->PR/PO/receipt end-to-end. Backend PR/PO/GoodsReceipt is real; Session D4 Graph integration remains separately owned.\n';
d+='- **P1 Frontend RBAC** STAFF `GET /api/purchase-orders/:id` HTTP403, although same STAFF can POST receipt/discrepancy when payload correct (NH real HTTP 201). Actual UI workspace relies on admin-only GET. Request reviewed Backend safe read DTO or UI-specific flow; no security bypass.\n';
d+='- **P1 external supplier evidence** PO SANDBOX/UNKNOWN/manual ADMIN attestation records `NOT_VERIFIED_EXTERNAL`; no actual supplier confirmation, email or payment was tested/executed.\n';
d+='- **P1 policy holds** overdelivery, shelf-life, cancellation consolidation remain BLOCKED_POLICY where explicit approval/rules lack final authority; no forced PASS through unsafe business effects.\n';
d+='- **P2 physical environment** F2 container owns Postgres:15 schema and test records. Active shared PostgreSQL `cafedb` is not an acceptable fixture destination. Keep historical F and D4 modifications.\n\n';
d+='- **P2 post-receipt Agent scan hook not confirmed** During real NH Backend receive calls, F2 process logged `AgentServiceError: Forbidden` for `POST /internal/agent/scan-inventory` via `apps/api/src/modules/purchase/purchase.service.ts:548-562` and `apps/api/src/modules/agent/agent.client.ts:125-136`. Business receipt commits were independently proven, and the asynchronous hook catches and logs the 403; do **not** represent Agent scan as successful. Source could be F2 actor/service-token isolation rather than a production defect. Owner: separate Backend↔Agent authenticated integration review, without changing Session D4 Graph and without bypassing permission policy.\n\n';
d+='**Evidence:** all F2 traces in `f2/`, raw NH test 28/28, focused33, regression150, 2 TS checks, 2 isolated builds. Defects corrected and retested only in scoped Backend reorder and PUR read adapters; no auto-approval or supplier/payment writes.\n';
appendReport(reportPaths.defect,d);

let a='**F2 evidence upgrade, not authorization upgrade.** Real F2-only Backend JWT/Prisma/PostgreSQL now proves verified Ingredient/lot/PO read, current active ADMIN JWT and safe HOLD decisions. The live `createPurchasingHttpReadAuthority` tested against actual `/api/auth/me`, `/api/ingredients/:id`, `/api/ingredients/:id/batches`, `/api/agent/demand-risk/:id` on F2. It validates rowVersion/movementCursor, available stock and lot source; existing Backend may expose legacy gram, canonicalized 1:1 to g. No graph or ToolRegistry file was edited.\n\n';
a+='**Call boundary**: `createPurchasingHttpReadAuthority({baseUrl, bearerJwt})` -> `evaluatePurchasing({contractVersion: PUR_INGREDIENT_V1, runId, actorId, ingredientId, expectedRowVersion, expectedMovementCursor, requestedRecipeId}, now, authority)` -> read-only PUR result. F2 returned sourceAttested=true, physicalBase100, availableBase50, `INSUFFICIENT_EVIDENCE`, authorizedToPurchase=false; no PR written by Agent.\n\n';
a+='**F2 verified Backend business boundaries:** ADMIN POST `/api/purchase-requests` PENDING PR, PATCH `/api/purchase-requests/:id/approve` current ADMIN with approvedBy/At, POST `/api/purchase-orders` only after approved PR, POST `/api/purchase-orders/:id/receipts` STAFF/ADMIN authorized creates GoodsReceipt, Import ledger and IngredientBatch. Durable duplicate handling NH21 concurrent PR, NH16 concurrent receipts, restart replay 201/201/409 with no double effect. All only in F2 synthetic database and no real supplier/payment dispatch.\n\n';
a+='**Unverified post-receipt Agent notification:** The real Backend attempted `scanInventoryViaAgentService` on purchase receipt and logged `AgentServiceError: Forbidden` 403; this was caught by the Backend and did not roll back the validated purchase/stock effects. Cross-service Agent scan and its durable audit are NOT accepted by F2, and no privilege escalation is permitted. Source: `apps/api/src/modules/purchase/purchase.service.ts:548-562`.\n\n';
a+='**Remaining missing authority**: approved versioned purchasing target, recipe demand and supplier price/MOQ evidence are NOT exposed by the combined read-only F2 GET. Backend reorder result from `ingredientService.calculateReorderQuantity` is a backend service calculation, not approved public policy. The Agent has no permission to convert those missing values into an executable proposal or to POST approved PR without independent human authorization. PUR-07/PUR-12 remain PARTIAL.\n\n';
a+='**Session D4 handoff:** Later authorized Graph owner should consume validated authority proof and decision-only PUR leaf in existing Graph; map true persisted run/step/actor, audit/version/hash and checkpoint, re-read right before Backend write. No Agent direct Prisma, no implicit ADMIN token escalation, no supplier contacts or payment, no guessed settings; preserve current source ownership. Human ADMIN explicitly approves exact Backend proposal revision/hash. Real Graph end-to-end was NOT_RUN here; no Graph E2E_PASS claimed.\n\n';
a+='**Verbatim test evidence:** `f2/F2-PUR01-12-REAL-CASE-EVIDENCE.json`, `f2/F2-PUR10-POST-RESTART-REPLAY.json`, `f2/F2-NH-FULL-HTTP-REAL-EVIDENCE.json`, per-case `f2/cases/*`, manifest SHA-256.\n';
appendReport(reportPaths.agent,a);

let fe=`**Verified public Backend API contract from real F2 HTTP/JWT, not mocked UI:**\n\n`;
fe+='| React destination / operation | Endpoint & verb | JWT role confirmed | Actual DTO/status | Gap & UI task | Source evidence |\n|---|---|---|---|---|---|\n';
const frontendRows=[
['Ingredient/lot detail','GET /api/ingredients/:id; GET /api/ingredients/:id/batches','ADMIN/STAFF','physical 100, eligible/usable 50, expired20, quarantined30, reserved0, rowVersion/movementCursor from risk','Display distinct physical/eligible/reserved/available, expiry/quality, as-of & source freshness','PUR-01,PUR-04'],
['Purchasing risk read','GET /api/agent/demand-risk/:ingredientId','ADMIN=200; STAFF=403','stockout/arrival risk, open PRs, version/cursor; policyVersionApproved=false','Show read-only low confidence and no purchasing permission','PUR-01,PUR-07,F2-SECURITY'],
['Supplier eligibility','GET /api/purchase-requests/ingredients/:ingredientId/eligible-suppliers','ADMIN=200; STAFF=403','READY with eligible supplier; INACTIVE -> NEEDS_SUPPLIER; restored -> READY','Require verified supplier mapping; no invented supplier terms','PUR-06'],
['Authoritative recipe','POST /api/products/:id/recipes; GET /api/products/:id/recipes/active','ADMIN POST 201; authenticated ADMIN GET 200','yieldQuantity=2, quantityBase=10 gram, required for 4 servings=20 derived by verifier','Backend quantity-demand endpoint missing; show recipe numbers not claimed as new policy','PUR-03'],
['Settings (policy candidate)','PATCH/GET /api/system-settings/inventory.reorderPlanningPeriod','ADMIN 200','nested data.setting.value=WEEKLY, source DATABASE','Explicitly separate configured cadence from approved purchasing authority','PUR-02'],
['PR draft / create','POST /api/purchase-requests','ADMIN 201; STAFF forbidden on creation','Persisted PR PENDING, requestedBy ADMIN, item count, approvedAt=null','Agent draftPreview is NOT persisted PR; explicit ADMIN action','PUR-08,NH-01'],
['PR approval','PATCH /api/purchase-requests/:id/approve','STAFF 403; ADMIN approval persisted','approvedBy/At and status APPROVED, no automatic PO','ADMIN explicit signoff; show reason for denial and revision freshness','PUR-09,NH-02'],
['PO details','GET /api/purchase-orders/:id','ADMIN 200; STAFF 403','PO item qtyOrdered, qtyReceived, status PARTIALLY_RECEIVED','**Staff cannot GET PO although staff may POST receipt; security policy/DTO alignment required**','PUR-05,PUR-11,F2-SECURITY'],
['Receipt/partial receipt','POST /api/purchase-orders/:id/receipts','STAFF authorized valid POST201; malformed payload400','GoodsReceipt, PO PARTIALLY_RECEIVED ordered10/received7/outstanding3, import ledger7','Show exact lot/expiration and receipt provenance; no pending inbound physical credit','PUR-11,NH-16'],
['Agent proposal review','GET /api/agent/purchase-proposals/:id; POST /:id/approve','ADMIN only; STAFF approve 403','Backend exact immutable revision/hash, current ADMIN approval','No dedicated React proposal view; no internal token in client; no automatic Agent WRITE','F2-SECURITY; Backend route source'],
['Supplier dispatch/payments','POST /api/purchase-orders/:id/dispatch; payment endpoints','no real external supplier/payment action tested','SANDBOX/UNKNOWN, manual confirmation NOT_VERIFIED_EXTERNAL; payment count0','Never display sent/paid or actual supplier confirmation without external proof','NH-05,NH-07,NH-20']
];
fe+=frontendRows.map(c=>`| ${c.map(s=>s.replace(/\|/g,'/')).join(' | ')} |`).join('\n')+'\n\n';
fe+='**Useful Vietnamese messages**:\n\n';
fe+='- `PUR-01/04`: "Tồn vật lý 100 g; tồn đủ điều kiện 50 g. Lô hết hạn 20 g và cách ly 30 g không được dùng để tính lượng có thể bán."\n';
fe+='- `PUR-02`: "Dựa trên chính sách cấu hình, hệ thống tính cần bổ sung 2 gói = 50 g. Chưa có chứng cứ chính sách mua hàng được phê duyệt để tự tạo đơn."\n';
fe+='- `PUR-03`: "Công thức dùng 10 g cho 2 suất. Với 4 suất cần 20 g; cần xác minh qua API tính nhu cầu chính thức trước khi Agent lập đề xuất mua."\n';
fe+='- `PUR-05/11`: "PO đã nhận 7/10, còn 3 đang chờ. Chỉ 7 đã ghi nhận thực nhập mới xuất hiện trong tồn kho."\n';
fe+='- `PUR-06`: "Nhà cung cấp chưa đủ điều kiện. Cần ADMIN kiểm tra quy cách và trạng thái trước khi mua."\n';
fe+='- `PUR-07`: "Thiếu dữ liệu chính sách mua hàng đã duyệt. Agent chưa thể tạo đề xuất nhập hàng có thể thực thi."\n';
fe+='- `PUR-08/09`: "Phiếu nhập đang chờ ADMIN phê duyệt. Không tự phê duyệt hoặc tạo PO."\n';
fe+='- `PUR-10`: "Yêu cầu thử lại đã được đối soát với chứng từ gốc, không tạo bản ghi hoặc cập nhật tồn kho lần thứ hai."\n';
fe+='- `PUR-12`: "Đã đối soát PR/PO/GoodsReceipt qua Backend; luồng đề xuất trực tiếp từ Agent vẫn cần hoàn thiện và nghiệm thu."\n';
fe+='- `STAFF 403`: "Bạn có quyền nhập hàng theo chứng từ nhưng không thể xem chi tiết PO ở màn hình hiện tại. Yêu cầu ADMIN hỗ trợ hoặc chờ Backend cung cấp quyền đọc an toàn."\n\n';
fe+='**UI follow-up**: update RBAC read policy only through reviewed Backend change, implement versioned redacted Agent proposal/admin review, show supplier external evidence state, distinguish recommendation→proposal→approved PR→PO→receipt→actual stock, and test concurrent replay in browser. **No React file modified in F2**. UI E2E was NOT_RUN; existing source/mock purchasing-workspace regression remained PASS.\n';
fe+='**Post-receipt scan warning:** In F2 a best-effort Backend→Agent scan emitted 403 Forbidden after a real receipt commit; the UI must distinguish confirmed GoodsReceipt/stock from independently unverified Agent post-receipt analysis. Do not claim Agent successfully scanned inventory until a separately authorized trace verifies it.\n';
appendReport(reportPaths.frontend,fe);

// Windows PowerShell 5.1 Tee-Object writes UTF-16LE by default; preserve raw
// files and decode them for assertions rather than rewriting historical logs.
const decodeLog = filename => {
    const bytes = fs.readFileSync(path.join(f2,filename));
    return bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe
        ? bytes.toString('utf16le') : bytes.toString('utf8');
};
const focusLog = decodeLog('F2-PUR-FOCUSED-REGRESSION.log');
const regressLog = decodeLog('F2-SCOPED-REGRESSION.log');
assert.match(focusLog,/tests 33/);assert.match(focusLog,/pass 33/);assert.match(focusLog,/fail 0/);
assert.match(regressLog,/tests 150/);assert.match(regressLog,/pass 150/);assert.match(regressLog,/fail 0/);
const reportFiles = Object.values(reportPaths).map(name => ({file:name,sha256:hash(path.join(root,name))}));
const sourceFiles = [
    'apps/api/src/common/ingredient-reorder.ts',
    'apps/agent/src/integrations/backend/purchasing-read.ts',
    'apps/agent/src/workflows/purchasing/purchasing.service.ts',
    'apps/agent/src/workflows/purchasing/purchasing.schema.ts',
    'apps/agent/tests/purchasing-pur-http-read.test.cjs',
    'apps/agent/tests/purchasing-pur01-pur12.test.cjs',
    'apps/api/tests/purchasing-f2-seed.cjs',
    'apps/api/tests/purchasing-f2-server.cjs',
    'apps/api/tests/purchasing-f2-nh-runner.cjs',
    'apps/api/tests/purchasing-f2-pur-real.cjs',
    'apps/api/tests/purchasing-f2-reorder-eligibility.test.cjs',
    'apps/api/tests/purchasing-f2-replay-after-restart.cjs',
    'apps/api/tests/purchasing-f2-security.cjs',
    'apps/api/tests/purchasing-f2-report.cjs'
];
const repoRoot = path.resolve(__dirname, '../../..');
const sourceHashes=sourceFiles.map(file=>({file,sha256:hash(path.join(repoRoot,file))}));
const rawFiles=[
    'F2-ACTOR-BOOTSTRAP.json', 'F2-ACTOR-BOOTSTRAP.log',
    'F2-BOOTSTRAP-SCHEMA-ONLY.sql', 'F2-BOOTSTRAP-MIGRATION-METADATA-ONLY.sql',
    'F2-SCHEMA-BOOTSTRAP.log', 'F2-MIGRATION-METADATA-BOOTSTRAP.log',
    'F2-NH-FULL-HTTP-REAL-EVIDENCE.json', 'F2-NH-FULL-HTTP-REAL-RAW.log',
    'F2-PUR01-12-REAL-CASE-EVIDENCE.json', 'F2-PUR-REAL-CORRECTED-RETEST.log',
    'F2-PUR10-POST-RESTART-REPLAY.json', 'F2-PUR10-RESTART-RAW.log',
    'F2-SECURITY-JWT-EVIDENCE.json', 'F2-SECURITY-JWT-RAW.log',
    'F2-REORDER-DEFECT-REGRESSION.log', 'F2-PUR-FOCUSED-REGRESSION.log',
    'F2-SCOPED-REGRESSION.log', 'F2-AGENT-TYPECHECK.log',
    'F2-API-TYPECHECK.log','F2-AGENT-ISOLATED-BUILD.log',
    'F2-API-ISOLATED-BUILD.log',
    'F2-PUR-REAL-RAW.log','F2-PUR-REAL-RETEST.log',
    'F2-PUR-REAL-FINAL-RETEST.log','F2-HTTP-SHUTDOWN.log'
].filter(name=>fs.existsSync(path.join(f2,name)));
const files=rawFiles.map(file=>({file:'f2/'+file,sha256:hash(path.join(f2,file))}));
const caseHashes=cases.map(c=>({file:c.sourceFile,sha256:hash(path.join(root,c.sourceFile))}));
const manifest={
    schemaVersion:'PUR_F2_REAL_ACCEPTANCE_MANIFEST_V1',sessionRunId:runId,
    generatedAt:new Date().toISOString(),repository:'D:/KLTN/source/cafe-project',
    branch:'dateduy',headAtPreflight:'a6afab64d5ca7fedfc550ae5926a82c08c60bce4',
    database:{name:'pur_f2_20261120',oid:16384,host:'127.0.0.1',port:55452,
        engine:'PostgreSQL 15.20',container:'pur-f2-pg-20261120',
        label:'db-isolation=F2-OWNED',user:'purf2',
        schema:'Schema-only copied from authoritative existing 15/15 PostgreSQL schema; migration metadata only',
        isolated:true,sharedCafedbWritten:false, businessDataCloned:false},
    backend:{servers:['127.0.0.1:5014','127.0.0.1:5015'],
        implementation:'EXISTING_BACKEND_SOURCE_ROUTES',
        jwt:'TEST_OWNED_ADMIN_AND_STAFF_CURRENT_ACCOUNT',
        supplierContacted:false,paymentExecuted:false},
    testEvidence:{nhScenarios:28,nhPass:28,nhHttpRequests:263,
        purCases:12,purVerifierHttpRequests:pur.http.length,
        securityHttpRequests:security.requests.length,
        restartReplayHttpRequests:replay.HTTP.length,
        focusedTests:33,focusedPass:33,scopedRegressionTests:150,scopedRegressionPass:150,
        agentTypecheck:{exitCode:0,status:'PASS'},apiTypecheck:{exitCode:0,status:'PASS'},
        isolatedAgentBuild:{exitCode:0,status:'PASS'},isolatedApiBuild:{exitCode:0,status:'PASS'}},
    acceptance:{E2E_PASS:8,PARTIAL:4,FAIL:0,NOT_RUN:0,BLOCKED_POLICY:0,BLOCKED_ENVIRONMENT:0,
        graphIntegration:'PENDING_GRAPH_INTEGRATION',
        agentAuthorizedPurchasing:false},
    notableFixes:['LEGACY_GRAM_REORDER_ALIAS','LOT_QUALITY_ELIGIBILITY_IN_REORDER',
        'AGENT_HTTP_GRAM_SOURCE_NORMALIZATION'],
    caveats:['PUR-02,03,07,12 remain PARTIAL because public policy, recipe-demand or Agent->Backend handoff missing',
        'PUR-10 final Backend E2E_PASS after separate real-process restart replay, whereas initial raw per-case verdict PARTIAL',
        'History migration directly applying to empty DB blocked by hardcoded cafe-kltn baseline; schema-only+metadata-copy not migration-by-migration E2E',
        'STOCKTAKE and supplier external approval may correctly HOLD and are not all production-authorized',
        'Real production supplier/email/payment NOT exercised',
        'Asynchronous Backend post-receipt Agent scan returned 403 Forbidden; receipt business writes verified but Agent scan/Graph audit NOT verified',
        'No changes or real E2E to shared D4 Graph'],
    exactCommands:[
        {command:'node apps/api/tests/purchasing-f2-nh-runner.cjs (PURCHASING_EXTENDED_CASES=YES; F2 env)',exitCode:0,result:'28/28; 263 HTTP'},
        {command:'node apps/api/tests/purchasing-f2-pur-real.cjs (F2 env)',exitCode:0,result:'12 cases; originally 7 E2E/5 partial after fixes'},
        {command:'node apps/api/tests/purchasing-f2-replay-after-restart.cjs (F2 env; new backend PID)',exitCode:0,result:'PR replay 201, receipt replay 201, conflict 409; DB unchanged'},
        {command:'node apps/api/tests/purchasing-f2-security.cjs (F2 env)',exitCode:0,result:'7 JWT HTTP role/status checks'},
        {command:'node --test apps/agent/tests/purchasing-pur01-pur12.test.cjs apps/agent/tests/purchasing-pur-http-read.test.cjs apps/api/tests/purchasing-f2-reorder-eligibility.test.cjs',exitCode:0,result:'33/33'},
        {command:'node --test [13 explicit PUR-related API/Agent/Web tests; see F2-SCOPED-REGRESSION.log]',exitCode:0,result:'150/150'},
        {command:'npm run check-types -w @cafe-project/agent',exitCode:0,result:'PASS'},
        {command:'npm run check-types -w @cafe-project/api',exitCode:0,result:'PASS'},
        {command:'tsc -p apps/agent/tsconfig.json --outDir %TEMP%/pur-f2-20261120/agent-build-output --incremental false',exitCode:0,result:'PASS'},
        {command:'tsc -p apps/api/tsconfig.json --outDir %TEMP%/pur-f2-20261120/api-build-output --incremental false',exitCode:0,result:'PASS'}
    ],cases,reportHashes:reportFiles,rawEvidenceHashes:files,caseTraceHashes:caseHashes,
    sourceHashes
};
const manifestName='PUR-F2-ACCEPTANCE-MANIFEST.json';
const manifestPath=path.join(f2,manifestName);
fs.writeFileSync(manifestPath,JSON.stringify(manifest,null,2));
fs.writeFileSync(path.join(f2,'PUR-F2-ACCEPTANCE-MANIFEST.sha256'),
    hash(manifestPath)+'  '+manifestName+'\n');
console.log('F2_REPORTS_APPENDED=4');
console.log('F2_CASE_TRACES=12');
console.log('F2_FINAL_VERDICT='+JSON.stringify(manifest.acceptance));
console.log('F2_MANIFEST_HASH='+hash(manifestPath));
