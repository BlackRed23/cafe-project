'use strict';
/**
 * Real one-request provider-only smoke for the configured multi-provider planner.
 * No mock network, no business Backend, no Prisma, no approvals/purchasing.
 * Never log headers, API keys, model names, raw LLM content or request URLs.
 */
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { performance } = require('node:perf_hooks');
const root = path.resolve(__dirname, '../../..');
process.chdir(root);
require('dotenv').config({ path: path.join(root, 'apps/agent/.env'), override: false, quiet: true });
require('ts-node').register({ project: 'apps/api/tsconfig.json', transpileOnly: true });
const { resolveLlmPlannerConfig, generateConfiguredLlmPlan } =
  require('../src/integrations/llm/llm-planner.ts');
const { validateDynamicPlan } = require('../src/workflows/planning/dynamic-plan.ts');
const { TOOL_CONTRACTS } = require('../src/tools/contracts/tool-contracts.ts');
const targetDir = process.env.AGENT_LLM_SMOKE_REPORT_DIR ||
  'D:/KLTN/cafe-project-artifacts/reports/agent/experimental-evaluation/run-20261121-llm-retest-v01';
const originalFile = path.join(targetDir, 'configured-provider-live-retest.json');
// Never overwrite an earlier failed attempt when revalidating a fixed adapter.
const file = fs.existsSync(originalFile)
  ? path.join(targetDir, 'configured-provider-live-retest-' + randomUUID() + '.json')
  : originalFile;
const fixtureId = 'llm-retest-synthetic-ingredient-001';
const toolName = 'getIngredientAvailability';
const tools = [{ name: toolName, purpose: TOOL_CONTRACTS[toolName].purpose }];
const trace = [];
const report = {
  runId: randomUUID(),
  mode: 'TRUE_NETWORK_PROVIDER_ONLY_NOT_BACKEND_E2E',
  startedUtc: new Date().toISOString(),
  credentialValuesPersisted: false, modelValuePersisted: false,
  rawProviderContentPersisted: false,
  configured: {
    llmModelVariablePresent: Boolean(process.env.LLM_MODEL?.trim()),
    llmKeyVariablePresent: Boolean(process.env.LLM_API_KEY?.trim()),
    llmProviderVariablePresent: Boolean(process.env.LLM_PROVIDER?.trim()),
    llmBaseUrlVariablePresent: Boolean(process.env.LLM_BASE_URL?.trim())
  },
  provider: null, providerRequestCount: 0, providerHttpStatus: null,
  providerResponseReached: false, planValidated: false,
  toolSelected: null, backendToolExecutions: 0, dbConnections: 0,
  dbWrites: 0, purchaseOperations: 0, approvals: 0,
  verdict: 'NOT_RUN', reason: null, trace
};
const safeCode = e => {
  const msg = e instanceof Error ? e.message : '';
  return /^[A-Z][A-Z0-9_]{2,70}$/.test(msg) ? msg : 'PROVIDER_OR_PLANNER_ERROR';
};
const mark = (event, extra = {}) => trace.push({ timeUtc: new Date().toISOString(), event, ...extra });
async function main() {
  let resolved;
  try {
    resolved = resolveLlmPlannerConfig(process.env);
    report.provider = resolved.provider;
    report.configured.modelAndKeyResolved = Boolean(resolved.model && resolved.key);
    mark('CONFIG_RESOLVED', { provider: resolved.provider });
  } catch (e) {
    report.verdict = 'BLOCKED_CONFIG';
    report.reason = safeCode(e);
    mark('CONFIG_REJECTED', { code: report.reason });
    return;
  }
  const originalFetch = global.fetch;
  const maxNetworkMs = 16000;
  global.fetch = async (request, init = {}) => {
    if (report.providerRequestCount >= 1) throw Error('MULTIPLE_PROVIDER_REQUESTS_BLOCKED');
    report.providerRequestCount += 1;
    mark('EXTERNAL_FETCH_SENT', { ordinal: report.providerRequestCount });
    const sourceSignal = init.signal || (request && typeof request === 'object' ? request.signal : null);
    const signal = sourceSignal
      ? AbortSignal.any([sourceSignal, AbortSignal.timeout(maxNetworkMs)])
      : AbortSignal.timeout(maxNetworkMs);
    const res = await originalFetch(request, { ...init, signal });
    if (typeof res?.status === 'number') report.providerHttpStatus = res.status;
    report.providerResponseReached = true;
    mark('PROVIDER_HTTP_RESPONSE', { status: report.providerHttpStatus });
    return res;
  };
  const start = performance.now();
  let timeout;
  try {
    if (TOOL_CONTRACTS[toolName].category !== 'READ') throw Error('INVALID_TOOL_CONTRACT');
    process.env.LLM_TIMEOUT_MS = '16000';
    const prompt = 'Test-only, synthetic identifier. Select the READ tool for ingredientId ' + fixtureId +
      '. Do not execute inventory reads; do not purchase or approve. Use the supplied identifier unchanged.';
    mark('LLM_GENERATE_CONFIGURED_PLAN_START', { allowedTools: [toolName], policy: 'REQUIRES_TOOL' });
    const plan = await Promise.race([
      generateConfiguredLlmPlan(prompt, tools, process.env, 'REQUIRES_TOOL'),
      new Promise((_, reject) => {
        timeout = setTimeout(() => reject(Error('LIVE_PROVIDER_TIMEOUT')), maxNetworkMs + 2000);
      })
    ]);
    validateDynamicPlan(plan);
    if (!Array.isArray(plan.steps) || plan.steps.length < 1 ||
      plan.steps.some(s => s.tool !== toolName || s.input?.ingredientId !== fixtureId)) {
      throw Error('LLM_TOOL_SELECTION_NOT_VALIDATED');
    }
    report.planValidated = true;
    report.toolSelected = toolName;
    report.planStepCount = plan.steps.length;
    report.verdict = 'REAL_PROVIDER_PLAN_VALIDATED_NO_BACKEND';
    mark('PLAN_VALIDATED', { selectedTool: toolName, stepCount: plan.steps.length,
      allInputsMatchSyntheticId: true, backendInvoked: false });
  } catch (e) {
    report.reason = safeCode(e);
    report.verdict = report.providerResponseReached
      ? 'REAL_PROVIDER_RESPONDED_BUT_PLAN_NOT_VALIDATED' : 'BLOCKED_EXTERNAL';
    mark('LLM_OR_VALIDATION_REJECTED', { code: report.reason });
  } finally {
    clearTimeout(timeout);
    global.fetch = originalFetch;
    report.elapsedMs = Math.round(performance.now() - start);
  }
}
main().catch(e => {
  report.verdict = 'BLOCKED_RUNTIME';
  report.reason = safeCode(e);
}).finally(() => {
  report.completedUtc = new Date().toISOString();
  fs.mkdirSync(targetDir, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(report, null, 2) + '\n', { encoding: 'utf8', flag: 'wx' });
  console.log(JSON.stringify({ verdict: report.verdict, reason: report.reason,
    provider: report.provider, providerRequestCount: report.providerRequestCount,
    providerHttpStatus: report.providerHttpStatus,
    planValidated: report.planValidated, backendToolExecutions: report.backendToolExecutions,
    dbWrites: report.dbWrites, reportPath: file }));
  if (!report.planValidated) process.exitCode = 1;
});
