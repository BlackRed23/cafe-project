# BF-075 · Xem xét phương án mua theo từng bước

CORE · CRITICAL · PARTIAL · Runtime NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Quản trị viên mở một phiên mua, xem số liệu và cảnh báo rồi duyệt hoặc từ chối bản đang xem. Màn hình báo đã ghi quyết định trước khi biết kết quả xử lý tiếp. Muốn biết đã có yêu cầu mua hay chưa phải xem lại hồ sơ. [A–D,H]

## 1. Mục đích nghiệp vụ

Gắn quyết định mua với đúng phiên phân tích và đúng nội dung đã xem. CRITICAL vì một quyết định có thể dẫn đến tạo yêu cầu mua (PR). [C–H]

## 2. Actor và phân quyền

ADMIN thao tác tại W37. API /api/agent/graph-purchasing yêu cầu xác thực và vai trò ADMIN. Người quyết định lấy từ req.user.id. Khi tiếp tục, dịch vụ dùng actorId của phiên gốc, không lấy mặc định người bấm duyệt. Agent kiểm token nội bộ và ADMIN hoạt động. [A,C–F]

## 3. Điều kiện thực hiện

UI hiện vùng quyết định khi bản PENDING_APPROVAL, reviewable và phiên AWAITING_APPROVAL. Khóa thao tác khi bận hoặc có lỗi, duyệt cần xác nhận, từ chối cần ít nhất ba ký tự sau khi cắt khoảng trắng. API kiểm graphId, lệnh, tham chiếu và quy tắc [BF-074](BF-074-kiem-soat-phien-ban-de-xuat-mua.md). Không thấy POST kiểm lại toàn bộ điều kiện hiển thị. [A–D]

## 4. Trigger

Mở bảng, chọn phiên rồi gửi approve hoặc reject kèm version, contentHash và lý do nếu từ chối. Danh sách làm mới mỗi 15 giây, chi tiết tải lại mỗi 4 giây khi continuationPending. [A,B]

## 5. Luồng chính

1. GET danh sách phân trang lấy 20 đề xuất graph- và đối chiếu nhật ký. GET /:graphId lấy bản hiện hành, lịch sử, nhà cung cấp, bằng chứng tính toán, cảnh báo, nhu cầu và việc chờ xử lý. [C]

2. POST /:graphId/:decision gọi dịch vụ BF-074 với callback enqueue. HTTP 200 trả phiên bản và thời điểm quyết định. UI bỏ bản vừa xem và tải lại. [A,B,D]

3. Tác vụ nền đọc lại đề xuất. Nếu cùng phiên bản, cùng hash và đã có quyết định thì gọi graph-purchasing-resume với phiên quét và danh sách nguyên liệu. Agent đối chiếu trạng thái backend trước khi quyết định thực thi. [E–H]

## 6. Luồng thay thế

Chỉ đọc rủi ro nhu cầu cho nguyên liệu chưa duyệt và chưa từ chối. Khi đọc lỗi trả demand rỗng. Nếu có nguồn trong ghi chú thì so rowVersion và movementCursor để cảnh báo thay đổi. Khả năng cung ứng ghi UNKNOWN. Hai API Agent xem trạng thái và xem kèm rủi ro là nhánh riêng, chưa có bằng chứng UI này gọi hết các chế độ. [B,C,F]

## 7. Luồng ngoại lệ

Sai mã phiên hoặc lệnh trả 404, sai thân lệnh trả 400. Không ghép được nhật ký khi cần xếp việc trả 409 GRAPH_LINEAGE_UNAVAILABLE. UI hiện lỗi và nhả khóa. Agent từ chối khi không đủ quyền hoặc chế độ mua bị tắt. Thiếu phiên phù hợp thì không tiếp tục. Quan sát hoặc xác nhận PR thất bại đưa phiên về HELD_POLICY, chưa thể suy ra PR không tồn tại. [A,D,F–H]

## 8. Quy tắc nghiệp vụ và validation

Nhật ký phải khớp định danh phiên, người khởi tạo và tham chiếu đề xuất gồm ID, phiên bản, hash. Agent nhận 1–4 ID nguyên liệu khác nhau. Nhánh mua cần các cờ AGENT_GRAPH_PURCHASING, AGENT_GRAPH_PG_READONLY, AGENT_D4_PURCHASING_INTELLIGENCE, AGENT_GRAPH_READONLY, AGENT_GRAPH_BACKEND_RISK bật YES và không chạy chung joint. Khi tiếp tục cần khớp actorId, requestId và có đề xuất hoặc dấu hiệu mất phản hồi lưu đề xuất. [C,F,G]

## 9. Dữ liệu đọc và ghi

Đọc AgentLog, đề xuất và tối đa 20 phiên bản lịch sử, nguyên liệu, nhà cung cấp, dữ liệu nhu cầu và SystemSetting. Ghi quyết định qua BF-074, việc chờ vào SystemSetting, lưu bằng chứng quan sát qua checkpoint của Agent. Chỉ nhánh thực thi mới gọi công cụ tạo hoặc lấy lại PR. [C–I]

## 10. Trạng thái trước và sau

proposalReview đọc backend. PENDING_APPROVAL → AWAITING_APPROVAL. REJECTED → HELD_POLICY. APPROVED_AWAITING_BACKEND hoặc EXECUTED → RUNNING và gọi executeD4ApprovedProposal. Phải có ID PR hợp lệ và quan sát lại EXECUTED kèm purchaseRequestPresent mới ghi PR_VERIFIED và trả SUCCEEDED tại nút thực thi. [H,I]

## 11. Transaction và rollback

Quyết định và enqueue dùng cùng transaction của BF-074. Lỗi callback làm giao dịch không hoàn tất. Tác vụ tiếp tục chạy riêng sau đó. Chưa thấy rollback quyết định do lỗi gọi Agent. [D,E]

## 12. Concurrency, retry và idempotency

UI chặn gửi đồng thời bằng mutation.current. Nếu đã có việc cùng đề xuất và phiên bản thì bỏ qua, nếu phiên đã SUCCEEDED thì không tạo mới. createMany dùng skipDuplicates. Agent dùng khóa graph-pr- ghép graphId. [A,D,I]

Khi API khởi động, tick chạy ngay rồi mỗi 10 giây, có cờ running cục bộ. Tối đa tám việc cũ nhất chạy song song. Bỏ qua bản ghi sai cấu trúc. Xóa việc không còn khớp hoặc khi đúng graphId và kết quả SUCCEEDED, HELD_POLICY, FAILED, CANCELLED. Lỗi hoặc chưa kết thúc thì cập nhật updatedAt để thử lại, chưa thấy giới hạn lượt. Xóa và cập nhật đối chiếu key, updatedAt và value. Chưa xác minh loại trừ giữa nhiều tiến trình. [E]

## 13. Kết quả nghiệp vụ

Đã xác minh tĩnh đường ghi quyết định, điều kiện tiếp tục và nhánh kiểm PR. PARTIAL theo [Phase 2](../../_work/phase2_flow_catalog.md) dòng 91 và [preflight](../../_work/phase3_preflight.md) dòng 113, U05/U08. Còn thiếu bằng chứng từng chế độ rủi ro, cấu hình thực và chuỗi cùng phiên từ quyết định qua gián đoạn đến kết quả cuối. Không lấy thông báo duyệt làm bằng chứng tạo PR.

## 14. Quan hệ với nghiệp vụ khác

[BF-070](BF-070-chuyen-khuyen-nghi-thanh-yeu-cau-mua.md) lưu V1 từ khuyến nghị. [BF-071](BF-071-lap-phuong-an-mua-bang-agent.md) có đường lập phương án riêng. Chưa chứng minh mọi đầu ra của hai luồng đều có mã graph- và nhật ký khớp để vào đây. Quy tắc thực thi và trạng thái PR xem BF-074 §5–12. [C,D,I]

## 15. Bằng chứng mã nguồn

- [A] `apps/web/src/features/agent/AgentTechnicalPanel.tsx:121-126 — AgentTechnicalPanel()`, `apps/web/src/features/agent/GraphPurchasingPanel.tsx:44-68 — GraphPurchasingPanel()`, `apps/web/src/features/agent/GraphPurchasingPanel.tsx:124-174 — ProposalReview(), load(), decide()`, `apps/web/src/features/agent/GraphPurchasingPanel.tsx:215-244 — ProposalReview()`
- [B] `apps/web/src/api/graphPurchasing.api.ts:70-84 — list(), review(), decide()`
- [C] `apps/api/src/modules/agent/agent.route.ts:56-59 — createGraphPurchasingAdminRouter()`, `apps/api/src/modules/agent/graph-purchasing-admin.ts:62-121 — parseLog(), publicRevision(), sameReference()`, `apps/api/src/modules/agent/graph-purchasing-admin.ts:137-244 — createGraphPurchasingAdminRouter()`
- [D] `apps/api/src/modules/agent/graph-purchasing-admin.ts:122-135 — enqueue()`, `apps/api/src/modules/agent/graph-purchasing-admin.ts:246-265 — createGraphPurchasingAdminRouter(), decide()`, `apps/api/src/modules/agent/purchase-proposal.service.ts:239-282 — approve(), reject()`
- [E] `apps/api/src/index.ts:102-102 — startGraphPurchasingContinuations()`, `apps/api/src/modules/agent/graph-purchasing-admin.ts:271-308 — startGraphPurchasingContinuations(), tick()`, `apps/api/src/modules/agent/agent.client.ts:65-66 — resumeGraphPurchasing()`
- [F] `apps/agent/src/server.ts:76-111 — validInternalToken(), requireAgentUser()`, `apps/agent/src/server.ts:238-269 — handleRequest()`
- [G] `apps/agent/src/workflows/orchestration/read-only-graph.ts:277-322 — runLiveReadOnlyGraph()`, `apps/agent/src/workflows/orchestration/read-only-graph.ts:493-496 — runLiveReadOnlyGraph()`, `apps/agent/src/workflows/orchestration/read-only-graph.ts:579-590 — runLiveReadOnlyGraph()`
- [H] `apps/agent/src/workflows/orchestration/agent-langgraph.ts:1295-1347 — compileAgentLangGraph(), verifiedGraphObservation(), proposalReview(), executeD4ApprovedProposal()`
- [I] `apps/agent/src/workflows/purchasing/graph-purchasing.ts:151-167 — executeVerifiedGraphD4Proposal(), executeApprovedPurchaseProposal()`

## 16. Sơ đồ nghiệp vụ

```mermaid
flowchart TD
A[Xem hồ sơ] --> B{Đủ điều kiện UI?}
B -->|Không| C[Chỉ xem]
B -->|Có| D[Gửi quyết định đúng bản]
D -->|Lỗi khi xếp việc| E[Rollback]
D -->|Có việc chờ| F[Đọc lại bản và tiếp tục phiên]
F -->|Lỗi gọi hoặc chưa kết thúc| F
F -->|Phiên cũ| G[Xóa việc]
F -->|Quan sát backend| H{Quyết định}
H -->|Từ chối hoặc không xác minh| I[HELD_POLICY]
H -->|Chờ duyệt| J[AWAITING_APPROVAL]
H -->|Đã duyệt hoặc đã thực thi| K[Thực thi và đọc lại PR]
K -->|Xác nhận được| L[SUCCEEDED]
K -->|Thiếu bằng chứng| I
```
