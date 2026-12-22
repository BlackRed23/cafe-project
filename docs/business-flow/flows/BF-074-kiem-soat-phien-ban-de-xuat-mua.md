# BF-074 · Kiểm soát phiên bản đề xuất mua

CORE · CRITICAL · PARTIAL · Runtime NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Quản trị viên duyệt đúng bản báo giá đã xem. Khi nội dung được sửa, bản mới phải được duyệt lại. Duyệt xong chưa đồng nghĩa đã có yêu cầu mua (PR). Khi thực thi lần đầu, hệ thống còn kiểm tra nguồn hàng và nhu cầu mua. [D–H]

## 1. Mục đích nghiệp vụ

Lưu từng phiên bản, quyết định và kết quả thực thi để tránh dùng bản cũ hoặc tạo thêm PR khi gửi lại. CRITICAL vì quyết định cho phép tạo PR đã duyệt. [C–I]

## 2. Actor và phân quyền

API-only. ADMIN đăng nhập được xem, duyệt, từ chối và yêu cầu thực thi. Dịch vụ nội bộ dùng x-agent-internal-token để tạo, đọc, sửa hoặc thực thi. Cấu hình token không đạt trả 503, sai token trả 403. Đọc trạng thái nội bộ còn đối chiếu ADMIN đang hoạt động. [A,C,D]

## 3. Điều kiện thực hiện

Một dòng mua nguyên liệu hoặc hàng đóng gói, đúng một trong ingredientId và inventoryId. Số lượng nguyên dương, quy đổi dương tối đa ba số lẻ, giá không âm tối đa hai số lẻ. Nhóm trường kế hoạch nếu có phải đủ và khoảng thời gian hợp lệ. [B]

## 4. Trigger

Dưới /api/agent, POST internal/purchase-proposals tạo V1 (201), GET hoặc PUT /:id đọc hoặc sửa, POST /:id/execute thực thi. Phía ADMIN dùng purchase-proposals/:id và hậu tố approve, reject, execute (POST). Agent còn có cổng POST /internal/agent/purchase-proposals/:id/execute kiểm tra dịch vụ và ADMIN, chuyển lệnh sang backend. [A,J]

## 5. Luồng chính

1. Kiểm tra điều khoản, lưu nội dung và mã băm. Đọc bản hiện hành kèm PR nếu có. [C,D]

2. ADMIN gửi version và contentHash. Duyệt kiểm tra bản chưa bị từ chối, điều khoản và độ mới dữ liệu kho, ghi người và giờ duyệt. [E,F]

3. Thực thi mới cần có duyệt và người duyệt vẫn là ADMIN hoạt động. Khóa nguồn, kiểm tra lại kho, kiểm tra nhu cầu nguyên liệu hoặc giao dịch mua sản phẩm đang mở. Tạo PR một dòng, ghi biên nhận và trả kết quả. [G–I]

## 6. Luồng thay thế

Chưa có PR thì có thể sửa đúng bản để tăng version, kể cả sau quyết định. Từ chối cần lý do đã cắt khoảng trắng dài 3–1000 ký tự. Có thể từ chối bản đã duyệt trước khi có PR, vẫn giữ dấu duyệt. Gửi lại cùng người và lý do trả kết quả cũ, khác thì xung đột. [E]

## 7. Luồng ngoại lệ

Sai dữ liệu trả 400, thiếu đề xuất 404, sai phiên bản, mã băm hoặc dấu quyết định không nhất quán trả 409. Thiếu duyệt khi tạo PR trả 403. Agent đọc lại và đối chiếu phiên bản, nội dung, PR và dòng hàng, không xác nhận được trả 502. Lỗi đọc lại không chứng minh ghi thất bại. [A,C,G,J]

## 8. Quy tắc nghiệp vụ và validation

Nhà cung cấp ACTIVE, đối tượng còn hoạt động và có liên kết. Nguyên liệu phải đúng đơn vị, quy đổi, mức tối thiểu và giá cơ sở nhân quy đổi làm tròn hai số lẻ. Hàng đóng gói dùng đơn vị kho, hệ số 1 và giá liên kết. Chặn nếu nguồn kho hoặc lô cập nhật sau lúc lập bản, kể cả đơn mua liên quan ở nhánh nguyên liệu. Tổng giá × số lượng phải dưới 10¹⁰. [F,G]

## 9. Dữ liệu đọc và ghi

Đọc User, nhà cung cấp, liên kết, kho, lô, đơn mua và nhu cầu. Ghi đề xuất, phiên bản, PR với agentProposalId/version, aiGenerated, requestedBy trống, thông tin duyệt, ghi chú, nội dung email, dòng mua và AgentPurchaseCommandReceipt. Nhánh verifiedNeed ghi AgentLog thành công. [C–I]

## 10. Trạng thái trước và sau

GET nội bộ /:id/status chỉ đọc. Thứ tự ưu tiên EXECUTED khi có PR, REJECTED khi bị từ chối, APPROVED_AWAITING_BACKEND nếu đã duyệt hợp lệ, còn lại PENDING_APPROVAL. Đây là trạng thái suy ra của đề xuất. PR tạo mới có trạng thái APPROVED. [D,G]

## 11. Transaction và rollback

Mỗi lệnh dùng transaction Serializable riêng. Lỗi trong giao dịch hủy phần ghi của lệnh, kể cả callback tiếp tục phiên khi có. Sau bước kiểm người duyệt, lỗi AI_LN_DUPLICATE_NEED hoặc AI_LN_STALE_SOURCE có nhánh ghi nhật ký giữ lại trong giao dịch riêng rồi ném lỗi. [C,E,G]

## 12. Concurrency, retry và idempotency

Khóa FOR UPDATE, thử lại P2034/P2002 tối đa ba lần sau lần đầu. Tạo lại chỉ nhận V1 cùng hash. Duyệt lại kiểm tra người duyệt cũ. Khóa thực thi 1–200 ký tự gắn với băm lệnh, khác nội dung trả 409. Có PR đúng bản thì kiểm biên nhận và trả lại trước các kiểm tra tạo mới, có thể ghi biên nhận cho khóa mới. Ràng buộc duy nhất theo đề xuất và phiên bản. [B–E,G,I]

## 13. Kết quả nghiệp vụ

Đã xác minh tĩnh các nhánh trả phiên bản, quyết định hoặc PR. PARTIAL theo [Phase 2](../../_work/phase2_flow_catalog.md) dòng 90 và [preflight](../../_work/phase3_preflight.md) dòng 112. U05/U07/U08 còn thiếu nơi gọi thực tế cho đầy đủ lệnh sửa, duyệt, thực thi và bằng chứng xuyên dịch vụ theo cấu hình triển khai. Đăng ký API chưa chứng minh các lệnh được gọi nối tiếp.

## 14. Quan hệ với nghiệp vụ khác

[BF-070](BF-070-chuyen-khuyen-nghi-thanh-yeu-cau-mua.md) dừng ở V1. [BF-075](BF-075-xem-xet-phuong-an-mua-theo-tung-buoc.md) dùng quyết định kèm callback. Đối chiếu [BF-045](BF-045-lap-va-quan-ly-yeu-cau-mua.md) về kiểm nhu cầu và [BF-071](BF-071-lap-phuong-an-mua-bang-agent.md) về nhánh PR chờ duyệt khác với PR APPROVED tại đây. [D,E,G,H]

## 15. Bằng chứng mã nguồn

- [A] `apps/api/src/index.ts:62-62 — app.use()`, `apps/api/src/modules/agent/agent.route.ts:56-59 — createPurchaseProposalRouter()`, `apps/api/src/modules/agent/purchase-proposal.route.ts:11-56 — requireProposalService(), createPurchaseProposalRouter()`
- [B] `apps/api/src/modules/agent/purchase-proposal.service.ts:11-42 — proposalSnapshotSchema, proposalReferenceSchema, proposalExecuteSchema, proposalRejectSchema`
- [C] `apps/api/src/modules/agent/purchase-proposal.service.ts:48-109 — digest(), transaction(), admin(), currentApprover(), current()`
- [D] `apps/api/src/modules/agent/purchase-proposal.service.ts:161-225 — create(), get(), readReviewStatus()`, `apps/api/src/modules/agent/agent.route.ts:434-441 — readReviewStatus()`
- [E] `apps/api/src/modules/agent/purchase-proposal.service.ts:227-282 — revise(), approve(), reject()`
- [F] `apps/api/src/modules/agent/purchase-proposal.service.ts:111-159 — terms(), stockStillCurrent()`
- [G] `apps/api/src/modules/agent/purchase-proposal.service.ts:284-359 — execute()`
- [H] `apps/api/src/modules/purchase/purchase-need.guard.ts:42-137 — lockAutomaticIngredientSource(), lockProductPurchaseSource(), ensureNoProductPurchaseInProgress(), verifyAndLockAutomaticNeed()`
- [I] `packages/database/prisma/schema/purchase.prisma:58-104 — PurchaseRequest, AgentPurchaseProposalVersion, AgentPurchaseCommandReceipt`
- [J] `apps/agent/src/server.ts:76-111 — validInternalToken(), requireAgentUser()`, `apps/agent/src/server.ts:288-295 — handleRequest()`, `apps/agent/src/integrations/backend/purchase-proposal-client.ts:20-55 — backend(), executeApprovedPurchaseProposal()`

## 16. Sơ đồ nghiệp vụ

```mermaid
flowchart TD
A[Lưu V1] --> B{Đúng bản hiện hành?}
B -->|Không| C[Dừng do xung đột]
B -->|Sửa trước PR| D[Tạo bản mới] --> B
B -->|Từ chối trước PR| E[Ghi lý do]
B -->|Duyệt hợp lệ| F[Chờ thực thi]
F -->|Có lệnh| G{Đã có PR đúng bản?}
G -->|Có và khớp| H[Trả PR đã lưu]
G -->|Chưa| I{Duyệt và nguồn mua còn hợp lệ?}
I -->|Có| J[Tạo PR APPROVED và biên nhận]
I -->|Không| K[Không tạo PR]
```
