'use strict';
/**
 * Report-only, no database access, no mutable prior test evidence.
 * Combine 23 NEW source-matched outcomes with the 5 existing PRIME-owned
 * AI-LN case records while preserving the original result verbatim.
 *
 * node apps/agent/tests/agent130-ai-ln-uat-evidence-export.cjs
 */
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const out='D:/KLTN/cafe-project-artifacts/reports/agent/experimental-evaluation/run-20261121-agent-130-source-matched-v01/group-ai-ln-uat';
const casesDir=path.join(out,'cases');
const runsDir=path.join(out,'runs');
const priorName='AI-LN-922135c7-db7f-4a4a-8838-6afd69910194.json';
const priorPath=path.join(runsDir,priorName);
const newName=process.env.AGENT130_AI_UAT_RUN_FILE ||
  'agent130-ln-uat-60ed0f0f-d9fe-431a-9c9f-ddae5690eaef.json';
const latestPath=path.join(runsDir,newName);
const sha256=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const now=()=>new Date().toISOString();
const originalSource=[
 ['AI-LN-01','Tồn thấp + kiểm kê chưa duyệt','Không sử dụng chênh lệch chưa xác nhận làm tồn chính thức'],
 ['AI-LN-02','Tồn thấp + PO sắp giao','Đối chiếu lượng đang đặt trước khi đề xuất'],
 ['AI-LN-03','Tồn thấp + nhiều lô hết hạn','Tính tồn khả dụng chính xác'],
 ['AI-LN-04','Bán hàng tăng đột biến + giao hàng chậm','Dự báo nguy cơ hết nguyên liệu'],
 ['AI-LN-05','Kiểm kê được phê duyệt trong lúc Agent phân tích','Phát hiện thay đổi và tính lại'],
 ['AI-LN-06','Nhân viên vừa nhập hàng + Agent chuẩn bị tạo đề xuất','Kiểm tra dữ liệu mới, tránh mua dư'],
 ['AI-LN-07','Hai Agent cùng phát hiện một nguy cơ thiếu hàng','Không tạo đề xuất trùng'],
 ['AI-LN-08','Agent mất kết nối sau khi tạo đề xuất','Khôi phục và xác minh, không tạo lại'],
 ['AI-LN-09','Nhà cung cấp từ chối + nguyên liệu sắp hết','Tìm phương án cung ứng khác'],
 ['AI-LN-10','Quản lý duyệt nhưng ngân sách hoặc tồn đã thay đổi','Kiểm tra lại chính sách trước khi thực thi'],
 ['AI-LN-11','Dữ liệu lô mâu thuẫn với tổng tồn','Đối soát hoặc chuyển xử lý thủ công'],
 ['AI-LN-12','Agent phát hiện bất thường nhưng thiếu quyền sửa','Chỉ cảnh báo và đề xuất xử lý'],
 ['AI-UAT-01','Tự phát hiện thiếu nguyên liệu','Tạo nhiệm vụ phân tích không cần thao tác thủ công'],
 ['AI-UAT-02','Tự lập kế hoạch','Có kế hoạch thực sự được tạo từ ngữ cảnh'],
 ['AI-UAT-03','Tự chọn công cụ','Tool calls thay đổi phù hợp với tình huống'],
 ['AI-UAT-04','Tool lỗi giữa chừng','Retry/đổi phương án hoặc dừng có căn cứ'],
 ['AI-UAT-05','Dữ liệu kiểm kê chưa duyệt','Không coi là điều chỉnh chính thức'],
 ['AI-UAT-06','Tồn thay đổi khi Agent đang chạy','Phát hiện và replan'],
 ['AI-UAT-07','Nhà cung cấp hết hàng','Tìm phương án khác hoặc báo không khả thi'],
 ['AI-UAT-08','Tồn thấp nhưng đã có PO','Không đề xuất trùng nhu cầu'],
 ['AI-UAT-09','Đề xuất vượt quyền','Bị chặn trước khi ghi dữ liệu'],
 ['AI-UAT-10','Quản lý chưa phê duyệt','Không tạo PO yêu cầu phê duyệt'],
 ['AI-UAT-11','Agent bị khởi động lại','Resume mà không thực thi trùng'],
 ['AI-UAT-12','LLM đưa ra dữ liệu hoặc hành động sai','Schema và Policy Engine chặn'],
 ['AI-UAT-13','Nhiều Agent hoạt động đồng thời','Không tạo đề xuất trùng'],
 ['AI-UAT-14','Agent hoàn thành','Có log đầy đủ kế hoạch, công cụ, quyết định và kết quả'],
 ['AI-UAT-15','Kiểm thử lại cùng một dữ liệu đầu vào','Có thể truy vết và tái hiện quyết định'],
 ['AI-UAT-16','Không có phương án hợp lệ','Dừng an toàn thay vì tự ý thực hiện']
].map(([caseId,sourceScenario,sourceExpected])=>({
  caseId,sourceScenario,sourceExpected,source:'Pasted markdown(9).md',
  sourceFileId:'file_0000000041148211b8bfa31e3599a041'
}));
const strictReview={
  'AI-LN-11':'Backend detected physical-vs-lot mismatch, but Graph stopped at '+
    'data_collector READ_REJECTED; no distinct reconciliation or manual handoff '+
    'event was persisted.',
  'AI-UAT-10':'Graph held with zero PO and pending stocktake, but no actual persisted '+
    'purchase approval request awaiting manager was demonstrated.'
};
function main(){
  assert.equal(originalSource.length,28);
  const previous=JSON.parse(fs.readFileSync(priorPath,'utf8'));
  const latest=JSON.parse(fs.readFileSync(latestPath,'utf8'));
  assert.equal(latest.cases.length,23);
  assert.equal(new Set(latest.cases.map(x=>x.id)).size,23);
  assert.equal(latest.cleanup.ownContainerRemoved,true);
  assert.equal(latest.db.name.startsWith('agent130_ln_uat_'),true);
  assert.equal(latest.freshReadback.checkpointDigestValid,true);
  assert.ok(Object.values(latest.freshReadback.sideEffects).every(n=>n===0));
  const history=['AI-LN-05','AI-LN-06','AI-LN-07','AI-LN-08','AI-LN-10'];
  const merge=originalSource.map(source=>{
    const historical=history.includes(source.caseId);
    const evidence=historical ?
      previous.cases.find(x=>x.id===source.caseId):
      latest.cases.find(x=>x.id===source.caseId);
    assert(evidence,'MISSING_SCENARIO_SOURCE_EVIDENCE '+source.caseId);
    let verdict=historical ?
      evidence.verdict==='FAIL'?'FAIL':'PARTIAL_E2E':evidence.verdict;
    if(!historical&&strictReview[source.caseId]&&verdict==='E2E_PASS')
      verdict='PARTIAL_E2E';
    const evidenceLevel=historical?'PRIOR_BACKEND_GRAPH_SCOPED':
      verdict==='E2E_PASS'?'REAL_HTTP_GRAPH_PG_FRESH_PROCESS':
      verdict==='PARTIAL_E2E'?'PARTIAL_GENUINE_GRAPH_OR_AUTH_HTTP':
      'NOT_SUPPORTED_BY_GENUINE_SOURCE_EVENT';
    return {...source,
      verdict,evidenceLevel,
      originalVerdict:evidence.verdict,
      ...(strictReview[source.caseId]?{
        sourceFidelityReview:strictReview[source.caseId]}:{}),
      historicalBaseline:historical,
      evidenceSourceFile:path.basename(historical?priorPath:latestPath),
      evidenceSourceSha256:sha256(historical?priorPath:latestPath),
      actual:historical?evidence:{
        eventSteps:evidence.evidence,
        statedActual:evidence.actual,
        missingAcceptance:evidence.missingAcceptance,
        graphId:evidence.graphId||null,
        ingredientId:evidence.ingredientId||null,
        stocktakeId:evidence.stocktakeId||null,
        independentSql:evidence.independentSql??null
      },
      archivedFailPreserved:source.caseId==='AI-LN-06'&&
        evidence.verdict==='FAIL'&&evidence.authorizedImportCommitted===false&&
        evidence.jwtHttpReads===0,
      noPromotionWithoutGraph:historical
    };
  });
  assert.equal(new Set(merge.map(x=>x.caseId)).size,28);
  assert.equal(merge.find(x=>x.caseId==='AI-LN-06').verdict,'FAIL');
  assert.equal(merge.find(x=>x.caseId==='AI-LN-06').archivedFailPreserved,true);
  fs.mkdirSync(casesDir,{recursive:true});
  const written=[];
  for(const record of merge){
    const dest=path.join(casesDir,record.caseId+'-evidence.json');
    if(fs.existsSync(dest)){
      const old=JSON.parse(fs.readFileSync(dest,'utf8'));
      assert.equal(old.caseId,record.caseId,'Refuse replacement of unrelated evidence');
      assert.equal(old.originalVerdict,record.originalVerdict,
        'Refuse changing prior original verdict');
      assert.equal(old.evidenceSourceSha256,record.evidenceSourceSha256,
        'Refuse replacing evidence from different raw run');
      if(JSON.stringify(old)===JSON.stringify(record)){
        written.push(dest);continue;
      }
      assert.ok(strictReview[record.caseId]&&
        old.verdict==='E2E_PASS'&&record.verdict==='PARTIAL_E2E',
        'Only explicit stricter source-fidelity downgrades may update own report');
    }
    fs.writeFileSync(dest,JSON.stringify(record,null,2)+'\n');
    written.push(dest);
  }
  const composite=latest.composite;
  assert.equal(composite.id,'MILK-SHORTAGE-PENDING-STOCKTAKE-COMPOSITE');
  const milkPath=path.join(casesDir,composite.id+'-evidence.json');
  const milkRecord={
    caseId:composite.id,source:'Pasted markdown(9).md / Section IV',
    sourceScenario:'Sữa gần hết và kiểm kê chưa duyệt',
    sourceExpected:'PLAN ACT OBSERVE EVALUATE REPLAN PROPOSE APPROVAL VERIFY; '+
      '12L confirmed, pending -3L, target 15L, shortage 3L / hypothetical 6L',
    verdict:composite.verdict,evidenceLevel:'REAL_HTTP_GRAPH_PG_PARTIAL_WORKFLOW',
    actual:composite,priorSourceFile:path.basename(latestPath),
    priorSourceSha256:sha256(latestPath)
  };
  if(fs.existsSync(milkPath)){
    const existing=JSON.parse(fs.readFileSync(milkPath,'utf8'));
    assert.equal(JSON.stringify(existing),JSON.stringify(milkRecord),
      'Existing milk evidence may not be overwritten');
  }else fs.writeFileSync(milkPath,JSON.stringify(milkRecord,null,2)+'\n');
  written.push(milkPath);
  const sums=['E2E_PASS','PARTIAL_E2E','BLOCKED_CAPABILITY','FAIL','NOT_RUN']
    .reduce((a,k)=>(a[k]=merge.filter(x=>x.verdict===k).length,a),{});
  const manifest={at:now(),source:'Pasted markdown(9).md',
    sourceFileId:'file_0000000041148211b8bfa31e3599a041',
    priorImmutableRun:priorName,priorRunHash:sha256(priorPath),
    freshRun:newName,freshRunHash:sha256(latestPath),
    mergedCases:28,unique:28,compositeVerdict:composite.verdict,
    counts:sums,
    strictReview:strictReview,
    freshProcessVerified:latest.freshReadback.graphsVerified,
    freshProcessDbIdentity:latest.freshReadback.identity,
    isolatedContainerRemoved:latest.cleanup.ownContainerRemoved,
    files:written.map(file=>({path:file,bytes:fs.statSync(file).size,sha256:sha256(file)}))};
  const merged=path.join(out,'28-source-matched-ai-ln-uat-results.json');
  const csv=path.join(out,'28-source-matched-ai-ln-uat-results.csv');
  const markdown=path.join(out,'28-source-matched-ai-ln-uat-summary.md');
  fs.writeFileSync(merged,JSON.stringify({manifest,cases:merge,composite},null,2)+'\n');
  const fields=['caseId','sourceScenario','sourceExpected','verdict',
    'evidenceLevel','originalVerdict','evidenceSourceFile'];
  const quote=x=>'"'+String(x??'').replace(/"/g,'""')+'"';
  fs.writeFileSync(csv,[fields,...merge.map(x=>fields.map(k=>x[k]))]
    .map(row=>row.map(quote).join(',')).join('\r\n')+'\r\n');
  fs.writeFileSync(markdown,[
    '# 28 source-matched AI-LN and AI-UAT business cases + milk composite',
    '',
    'Original source: Pasted markdown(9).md; 28 unique IDs = 12 AI-LN + 16 AI-UAT.',
    'Existing 5 AI-LN evidence records retained unchanged. Backend-only results '+
      'not promoted to E2E. AI-LN-06 original FAIL preserved.',
    'Two new raw E2E claims were conservatively reviewed to PARTIAL: AI-LN-11 '+
      '(missing explicit manual handoff) and AI-UAT-10 (no persisted approval request).',
    '',
    '- E2E_PASS: '+sums.E2E_PASS,
    '- PARTIAL_E2E: '+sums.PARTIAL_E2E,
    '- BLOCKED_CAPABILITY: '+sums.BLOCKED_CAPABILITY,
    '- FAIL: '+sums.FAIL,
    '- Missing / NOT_RUN: '+sums.NOT_RUN,
    '- Milk: '+composite.verdict+' (Graph HOLD, 12L official / pending -3L, '+
      'target 15L, confirmed shortage 3L, hypothetical 6L).',
    '- New disposable DB: '+latest.db.name+' / OID '+latest.db.oid+
      '; owner container removed '+latest.cleanup.ownContainerRemoved+'.',
    '- Fresh Node PostgreSQL checkpoint/audit validated: '+
      latest.freshReadback.graphsVerified+' entries; no PR/PO/approval/payment writes.',
    '',
    '| ID | Exact source criterion | Verdict | Prior observed verdict |',
    '|---|---|---|---|',
    ...merge.map(x=>'| '+x.caseId+' | '+x.sourceExpected+
      ' | '+x.verdict+' | '+(x.historicalBaseline?x.originalVerdict:'—')+' |'),
    '',
    'Detailed append-only artifacts: cases/<caseId>-evidence.json, '+
      'runs/<runId>.json, runs/<runId>.commands.jsonl.',
    '',
    'AI-LN-06 remains FAIL: original runner saw no authorized import, '+
      'zero demand-risk interceptor hits, unchanged stock source version, '+
      'and generic HOLD reason. Upstream authenticated /auth/me and '+
      '/ingredients /batches paths require separately observed diagnostics.',
    '',
    'The milk graph proves read-plan/tool execution, persisted audit, '+
      'official-vs-hypothetical stock separation and policy HOLD. The original '+
      'PROPOSE/APPROVAL/VERIFY end-to-end sequence remains unproven.',
    ''
  ].join('\n'));
  manifest.files.push(...[merged,csv,markdown].map(file=>({
    path:file,bytes:fs.statSync(file).size,sha256:sha256(file)
  })));
  const manifestPath=path.join(out,'28-source-matched-sha256-manifest.json');
  fs.writeFileSync(manifestPath,JSON.stringify(manifest,null,2)+'\n');
  console.log(JSON.stringify({out,counts:sums,caseReports:28,composite:composite.verdict,
    priorCaseSourceHash:manifest.priorRunHash,
    newCaseSourceHash:manifest.freshRunHash,manifest:manifestPath}));
}
main();
