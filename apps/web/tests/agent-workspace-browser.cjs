'use strict';
// Browser-only UI evidence: HTTP endpoints are intercepted fixtures, NOT real API/DB E2E.
// Usage: node apps/web/tests/agent-workspace-browser.cjs <screenshots-directory> [vite-url]
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const screenshots = process.argv[2] || path.join(__dirname, '.agent-ui-screenshots');
const url = process.argv[3] || 'http://127.0.0.1:5187';
fs.mkdirSync(screenshots, { recursive: true });
const cors = {
  'access-control-allow-origin': '*', 'access-control-allow-headers': 'Authorization, Content-Type',
  'access-control-allow-methods': 'GET, OPTIONS'
};
const run = {
  source:'AGENT_EXECUTION', runId:'test-run', status:'WAITING_APPROVAL',
  startedAt:'2026-11-20T12:00:00.000Z', completedAt:null, taskIdentity:{type:'AGENT_EXECUTION',id:'test-run'},
  ingredientIdentity:null, perceptionSummary:null, planningSteps:[],
  selectedTools:[{stepNo:1,name:'getIngredientAvailability',status:'SUCCEEDED',selectionReason:null},
    {stepNo:2,name:'getIngredientBatches',status:'BLOCKED_BY_PERMISSION',selectionReason:null}],
  selectionReasonsStatus:'NOT_PERSISTED', dataQualityStatus:'NOT_RECORDED',
  warnings:['AWAITING_HUMAN_REVIEW'], approval:{state:'PENDING_HUMAN',canApproveFromThisEndpoint:false},
  blocked:true, errorCode:null, messageVi:'Agent đang chờ người có thẩm quyền xem xét.',permittedActions:[]
};
(async () => {
  const browser = await chromium.launch({
    executablePath:'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    headless:true, args:['--disable-gpu','--no-sandbox']
  });
  const context = await browser.newContext({ viewport:{width:1440,height:900}, locale:'vi-VN' });
  await context.addInitScript(() => localStorage.setItem('access_token', 'intercepted-ui-test-token'));
  const page = await context.newPage();
  const errors = [], requestEvidence = [];
  let role = 'ADMIN';
  page.on('pageerror', error => errors.push(error.message));
  // Unrelated admin shell APIs are intentionally unmocked; their 404s and the
  // deliberate 403 authorization probe are not uncaught JavaScript failures.
  page.on('console', message => {
    if (message.type() === 'error' && !/status of (403|404)/.test(message.text()))
      errors.push('console: '+message.text());
  });
  await page.route(requestUrl => requestUrl.pathname.startsWith('/api/'), async route => {
    const req = route.request();
    const endpoint = new URL(req.url()).pathname;
    if (req.method() === 'OPTIONS') return route.fulfill({status:204, headers:cors});
    requestEvidence.push({ method:req.method(), endpoint, bearer:req.headers()['authorization'] === 'Bearer intercepted-ui-test-token' });
    const data = endpoint === '/api/auth/me' ? { id:'ui-test-user', role, name:'UI Test' } :
      endpoint === '/api/agent/logs' ? {logs: [],pagination:{page:1,limit:12,total:0,totalPages:0}} :
      endpoint === '/api/purchase-requests' ? {purchaseRequests: []} :
      endpoint === '/api/agent/executions/test-run/summary' ? run : null;
    if (endpoint === '/api/agent/executions/forbidden-run/summary') {
      return route.fulfill({status:403, contentType:'application/json',headers:cors,
        body:JSON.stringify({success:false,message:'Forbidden'})});
    }
    return route.fulfill({ status:data ? 200 : 404, contentType:'application/json', headers:cors,
      body:JSON.stringify(data ? {success:true,data} : {success:false,message:'Not found'}) });
  });
  try {
    await page.goto(url + '/admin/agent', { waitUntil:'domcontentloaded' });
    await page.waitForURL(u => u.pathname === '/admin/agent-logs', { timeout: 15000 });
    await page.getByRole('tab', { name: 'Truy vết phiên & Graph' }).click();
    await page.locator('#agent-run-id').waitFor({ timeout: 10000 });
    await page.screenshot({ path:path.join(screenshots,'AGENT-UI-ADMIN-DESKTOP-FIXTURE.png'), fullPage:true });

    await page.locator('#agent-run-id').fill('test-run');
    await page.getByRole('button', {name:'Tra cứu'}).click();
    await page.getByText('Agent đang chờ người có thẩm quyền xem xét.').waitFor();
    assert.ok((await page.locator('.agent-run-summary').innerText()).includes('HOLD'));
    assert.ok((await page.locator('#agent-tools').innerText()).includes('getIngredientBatches'));
    assert.ok(!(await page.locator('body').innerText()).includes('TOP_SECRET'));
    await page.screenshot({ path:path.join(screenshots,'AGENT-UI-ADMIN-HOLD-FIXTURE.png'), fullPage:true });

    await page.setViewportSize({width:390,height:844});
    await page.locator('.admin-sidebar').waitFor({state:'hidden',timeout:4000});
    const sidebarMobile = await page.locator('.admin-sidebar').evaluate(el => ({
      classes: el.className, visible: getComputedStyle(el).visibility,
      transform: getComputedStyle(el).transform, left: el.getBoundingClientRect().left
    }));
    process.stdout.write('Mobile sidebar: '+JSON.stringify(sidebarMobile)+'\n');
    await page.screenshot({ path:path.join(screenshots,'AGENT-UI-MOBILE-HOLD-FIXTURE.png'), fullPage:true });
    const overflow = await page.locator('.agent-workspace').evaluate(el => ({client:el.clientWidth,scroll:el.scrollWidth}));
    assert.ok(overflow.scroll <= overflow.client + 2, 'mobile workspace overflow '+JSON.stringify(overflow));

    await page.setViewportSize({width:1440,height:900});
    await page.locator('#agent-run-id').fill('forbidden-run');
    await page.getByRole('button', {name:'Tra cứu'}).click();
    await page.getByRole('alert').getByText('Bạn không có quyền truy cập dữ liệu này (403).').waitFor();
    assert.equal(await page.locator('.agent-run-summary').count(), 0);

    await page.goto(url + '/admin/inventory?tab=demand-analysis', { waitUntil:'domcontentloaded' });
    await page.getByRole('tab', { name: 'Kho sản phẩm đóng gói', selected: true }).waitFor({ timeout: 10000 });
    assert.equal(await page.getByRole('tab', { name: 'Phân tích nhu cầu' }).count(), 0);

    role = 'STAFF';
    await page.goto(url + '/admin/agent', { waitUntil:'domcontentloaded' });
    await page.waitForURL(u => u.pathname === '/admin/agent-logs', { timeout: 15000 });
    assert.equal(await page.locator('#agent-run-id').count(), 0);
    assert.equal(await page.getByRole('tab', { name: 'Truy vết phiên & Graph' }).count(), 0);
    await page.screenshot({ path:path.join(screenshots,'AGENT-UI-STAFF-READONLY-FIXTURE.png'), fullPage:true });
    assert.equal(errors.length, 0, errors.join('; '));
    assert.ok(requestEvidence.some(r => r.endpoint === '/api/agent/logs' && r.bearer));
    assert.ok(requestEvidence.some(r => r.endpoint === '/api/agent/executions/test-run/summary' && r.bearer));
    const result = {verdict:'BROWSER_UI_FIXTURE_PASS_NOT_BACKEND_E2E',
      screenshots:fs.readdirSync(screenshots).filter(n => n.endsWith('.png')),
      assertions:['/admin/agent redirects to /admin/agent-logs','ADMIN trace tab & run lookup','HOLD blocked execution',
        'responsive 390px without page overflow','403 sanitized','ADMIN legacy demand URL selects packaged inventory','STAFF no run lookup','auth header sent'],
      requests:requestEvidence, uncaughtPageErrors:errors, viewportMobile:overflow};
    fs.writeFileSync(path.join(screenshots,'BROWSER-UI-FIXTURE-EVIDENCE.json'),JSON.stringify(result,null,2));
    process.stdout.write(JSON.stringify(result,null,2)+'\n');
  } catch (error) {
    try {
      await page.screenshot({path:path.join(screenshots,'AGENT-UI-BROWSER-DEBUG.png'),fullPage:true});
      process.stderr.write('Browser location: '+page.url()+'\n');
      process.stderr.write('Browser text preview: '+(await page.locator('body').innerText()).slice(0,1700)+'\n');
      process.stderr.write('HTTP requests: '+JSON.stringify(requestEvidence)+'\n');
      process.stderr.write('Page errors: '+JSON.stringify(errors)+'\n');
    } catch { /* diagnostic best effort only */ }
    throw error;
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
