import { useEffect, useState } from 'react';
import { agentWorkspaceApi } from '../../api/agentWorkspace.api';
import type { AgentRunSummary } from './agentWorkspace.types';
import { AgentStatusPill } from './AgentStatusPill';
import { GraphPurchasingPanel } from './GraphPurchasingPanel';
import './agent-workspace.css';

const dateText = (value?: string | null): string => {
  if (!value || !Number.isFinite(Date.parse(value))) return 'Chưa được ghi nhận';
  return new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(value));
};

const safeError = (error: unknown) => {
  const status = (error as { response?: { status?: number } })?.response?.status;
  if (status === 401) return 'Phiên đăng nhập hết hạn. Vui lòng đăng nhập lại.';
  if (status === 403) return 'Bạn không có quyền truy cập dữ liệu này (403).';
  if (status === 404) return 'Không tìm thấy dữ liệu trong phạm vi quyền truy cập.';
  // Do not render raw backend stack traces, internal responses or error payloads.
  if (error instanceof Error && error.message.startsWith('Mã run')) return error.message;
  if (error instanceof Error && /cấu trúc|xác minh|không hợp lệ/.test(error.message)) return error.message;
  return 'Không tải được dữ liệu. Vui lòng thử lại hoặc kiểm tra quyền truy cập.';
};

export function AgentTechnicalPanel({
  selectedId,
  selectedGraph,
  selectRun,
  selectGraph,
}: {
  selectedId: string;
  selectedGraph: string;
  selectRun: (id: string) => void;
  selectGraph: (id: string) => void;
}) {
  const [input, setInput] = useState(selectedId);
  const [prevSelectedId, setPrevSelectedId] = useState(selectedId);
  if (prevSelectedId !== selectedId) {
    setPrevSelectedId(selectedId);
    setInput(selectedId);
  }
  const [error, setError] = useState('');
  const [result, setResult] = useState<{ id: string; revision: number; run: AgentRunSummary | null; error?: string } | null>(null);
  const [revision, setRevision] = useState(0);
  const matched = result?.id === selectedId && result.revision === revision ? result : null;
  const run = matched?.run;

  useEffect(() => {
    if (!selectedId) return;
    let active = true;
    agentWorkspaceApi.runSummary(selectedId).then(nextRun => {
      if (active) setResult({ id: selectedId, revision, run: nextRun });
    }).catch(failure => {
      if (active) setResult({ id: selectedId, revision, run: null, error: safeError(failure) });
    });
    return () => { active = false; };
  }, [selectedId, revision]);

  return (
    <div className="agent-technical-content">
      <section className="agent-panel" aria-label="Chi tiết lần thực thi">
        <div className="agent-section-head">
          <span className="agent-eyebrow">TRA CỨU</span>
          <h2>Chi tiết lần thực thi</h2>
        </div>
        <form
          className="agent-run-form"
          onSubmit={event => {
            event.preventDefault();
            const id = input.trim();
            if (!/^[A-Za-z0-9_-]{1,120}$/.test(id)) {
              setError('Vui lòng nhập mã thực thi hợp lệ.');
              return;
            }
            setError('');
            selectRun(id);
            setRevision(value => value + 1);
          }}
        >
          <label htmlFor="agent-run-id">Mã lần thực thi (AgentExecution)</label>
          <div className="agent-input-row">
            <input
              id="agent-run-id"
              value={input}
              onChange={event => setInput(event.target.value)}
              maxLength={120}
              placeholder="Nhập mã để đối chiếu"
              autoComplete="off"
            />
            <button type="submit" disabled={!input.trim()}>Tra cứu</button>
          </div>
        </form>
        {(error || matched?.error) && <p className="agent-error" role="alert">{error || matched?.error}</p>}
        {selectedId && !matched && <p className="agent-loading" role="status">Đang tải kết quả thực thi...</p>}
        {run && (
          <div className="agent-run-summary">
            <div className="agent-record-head">
              <strong>Trạng thái lần thực thi</strong>
              <AgentStatusPill status={run.status} />
            </div>
            <p>{run.messageVi}</p>
            <dl className="agent-facts">
              <div><dt>Bắt đầu</dt><dd>{dateText(run.startedAt)}</dd></div>
              <div><dt>Kết thúc</dt><dd>{dateText(run.completedAt)}</dd></div>
            </dl>
            {run.selectedTools.length > 0 && (
              <div className="agent-table-scroll" id="agent-tools">
                <table className="agent-table">
                  <thead><tr><th>Bước</th><th>Công cụ</th><th>Kết quả</th></tr></thead>
                  <tbody>
                    {run.selectedTools.map((tool, index) => (
                      <tr key={index}>
                        <td>{tool.stepNo}</td>
                        <td><code>{tool.name}</code></td>
                        <td><AgentStatusPill type="tool" status={tool.status} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="agent-footnote">Thông tin này chỉ phản ánh các bước đã lưu; không xác nhận đã mua hàng.</p>
          </div>
        )}
      </section>
      <p className="agent-intro">Đề xuất theo quy trình Graph và bằng chứng kiểm tra dùng để đối chiếu và phê duyệt.</p>
      <GraphPurchasingPanel selectedId={selectedGraph} select={selectGraph} />
    </div>
  );
}
