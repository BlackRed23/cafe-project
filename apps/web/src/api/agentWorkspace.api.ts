import { apiClient, unwrapApiData } from './client';
import { toSafeAuditEvent, validateSummary } from '../features/agent/agentWorkspace.presentation';
import type { AgentRunSummary, AuditPage, WorkflowEvidencePage, WorkflowVerificationReceipt } from '../features/agent/agentWorkspace.types';

export interface WorkflowEvidenceSummary {
  expected: number | null;
  found: number;
  verified: number;
  missing: number | null;
  invalid: number;
  complete: boolean;
}

export type WorkflowEvidenceResponse = WorkflowEvidencePage & {
  evidenceSummary?: WorkflowEvidenceSummary;
};

const isValidEvidenceSummary = (value: unknown): value is WorkflowEvidenceSummary => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const s = value as Record<string, unknown>;
  const nonNegInt = (v: unknown) => Number.isInteger(v) && (v as number) >= 0;
  const nullableNonNegInt = (v: unknown) => v === null || nonNegInt(v);
  return nullableNonNegInt(s.expected) && nonNegInt(s.found) && nonNegInt(s.verified) &&
    nullableNonNegInt(s.missing) && nonNegInt(s.invalid) && typeof s.complete === 'boolean';
};

export const agentWorkspaceApi = {
  async workflowRuns(ingredientId?: string, filter?: { auditIds?: string[]; scanSessionId?: string; purchaseRequestId?: string; recoveryAuditId?: string }): Promise<WorkflowEvidenceResponse> {
    const response = await apiClient.get('/agent/workflow-runs', { params: {
      ingredientId, auditIds: filter?.auditIds?.join(','), scanSessionId: filter?.scanSessionId, purchaseRequestId: filter?.purchaseRequestId, recoveryAuditId: filter?.recoveryAuditId
    } });
    const data = unwrapApiData<WorkflowEvidenceResponse>(response.data);
    if (!data || !Array.isArray(data.runs) || !Number.isInteger(data.omitted) || data.omitted < 0 ||
      (data.evidenceSummary !== undefined && !isValidEvidenceSummary(data.evidenceSummary)) ||
      data.runs.some(run => !/^[a-f0-9]{64}$/.test(run.graphId) || !run.auditId || !Array.isArray(run.events) ||
        !Array.isArray(run.ingredients) || !Array.isArray(run.perception) || !Array.isArray(run.findings) ||
        !Number.isInteger(run.registeredReads) || typeof run.checkpointDurable !== 'boolean' ||
        (run.toolSummaries !== undefined && !Array.isArray(run.toolSummaries)))) {
      throw new Error('Dữ liệu phiên phân tích chưa có cấu trúc hợp lệ.');
    }
    return data;
  },
  async verifyWorkflow(ingredientId: string): Promise<WorkflowVerificationReceipt> {
    if (!/^[A-Za-z0-9][A-Za-z0-9:_-]{0,119}$/.test(ingredientId)) throw new Error('Nguyên liệu không hợp lệ.');
    const response = await apiClient.post('/agent/workflow-verification', { ingredientId }, { timeout: 310000 });
    const data = unwrapApiData<WorkflowVerificationReceipt>(response.data);
    if (!data || !['MODE_UNAVAILABLE','DISABLED','BUSY','COOLDOWN','RECORDED','NO_EVIDENCE','UNCONFIRMED'].includes(data.state) ||
      (data.state === 'RECORDED' && !/^[a-f0-9]{64}$/.test(data.graphId ?? ''))) {
      throw new Error('Chưa xác minh được phản hồi của Agent.');
    }
    return data;
  },
  /** ADMIN only. Backend enforces active JWT actor and per-record ownership. */
  async runSummary(runId: string): Promise<AgentRunSummary> {
    if (!/^[A-Za-z0-9_-]{1,120}$/.test(runId)) throw new Error('Mã run không hợp lệ.');
    const response = await apiClient.get('/agent/executions/' + encodeURIComponent(runId) + '/summary');
    return validateSummary(unwrapApiData<unknown>(response.data));
  },
  /** ADMIN/STAFF: display a strict allowlist only, not raw legacy agent log payloads. */
  async auditPage(page = 1, groupByScan = false): Promise<AuditPage> {
    const safePage = Number.isInteger(page) && page > 0 ? Math.min(page, 10000) : 1;
    const response = await apiClient.get('/agent/logs', { params: { page: safePage, limit: 12, ...(groupByScan ? { groupByScan: 'true' } : {}) } });
    const raw = unwrapApiData<unknown>(response.data);
    if (!raw || typeof raw !== 'object' || !Array.isArray((raw as {logs?: unknown}).logs)) {
      throw new Error('Nhật ký Agent chưa có cấu trúc hợp lệ.');
    }
    const data = raw as Record<string, unknown>;
    const pagination = data.pagination && typeof data.pagination === 'object'
      ? data.pagination as Record<string, unknown> : null;
    const validPagination = pagination && ['page', 'limit', 'total', 'totalPages'].every(
      k => Number.isInteger(pagination[k]) && Number(pagination[k]) >= 0)
      ? pagination as unknown as AuditPage['pagination'] : null;
    return { logs: (data.logs as unknown[]).map(toSafeAuditEvent).filter((x): x is NonNullable<typeof x> => x !== null),
      pagination: validPagination };
  }
};
