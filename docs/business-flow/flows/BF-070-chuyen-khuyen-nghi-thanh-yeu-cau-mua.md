# BF-070 · Chuyển khuyến nghị thành yêu cầu mua

CORE · CRITICAL · VERIFIED_STATIC · Runtime NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Quản trị viên chọn một khuyến nghị đã ghi trong nhật ký để chuẩn bị mua hàng. Hệ thống tra quy cách và giá hiện tại rồi lưu một bản đề xuất để xét duyệt. Kết quả trả về là bản đề xuất có số phiên bản, chưa phải phiếu yêu cầu mua [A–H].

## 1. Mục đích nghiệp vụ

Giữ tên theo [danh mục Phase 2](../../_work/phase2_flow_catalog.md). Mục tiêu là đưa nhu cầu đã khuyến nghị vào bước xem xét mua, tránh tạo nhiều bản đầu tiên cho cùng nhật ký. Phạm vi xác minh kết thúc ở kết quả lưu đề xuất [A,F–H]. **Ghi chú Phase 4.2 (`ISS-018`, quyết định `FIX` tài liệu/thông điệp P1):** tên luồng gợi ý tạo PR trực tiếp, nhưng hành vi thực tế chỉ lưu `AgentPurchaseProposal` V1 (HTTP `202`), chưa tạo `PurchaseRequest` và chưa đổi `AgentLog.result` sang `CONVERTED_TO_PR`.

## 2. Actor và phân quyền

ADMIN gọi API. Backend xác thực và giới hạn vai trò. Agent kiểm tra thông tin xác thực nội bộ và tra lại tài khoản theo ID được chuyển từ Backend, yêu cầu ADMIN còn hoạt động. Lệnh ghi trở lại Backend sử dụng xác thực dịch vụ, không cấp quyền duyệt [A–C,F–G].

## 3. Điều kiện thực hiện

Nhật ký phải tồn tại, action là RECOMMEND_REORDER hoặc RECOMMEND_REORDER_INGREDIENT, result khác CONVERTED_TO_PR và có output phân tích được thành dữ liệu khuyến nghị. Truy vấn nhật ký theo ID. Không thấy điều kiện chỉ người tạo nhật ký được dùng hay chỉ nhận result SUCCESS tại đây [D].

## 4. Trigger

API-only E030. POST /api/agent/recommendations/:id/create-purchase-request chuyển ID nhật ký và người gọi đến POST /internal/agent/recommendations/:id/create-purchase-request. Chưa xác minh thao tác web hoặc người gọi thực tế theo U07. Không thấy bước chuyển tự động chỉ vì nhật ký xuất hiện [A–D].

## 5. Luồng chính

1. Đọc output và lấy định danh hàng, recommendedSupplierId, lượng đề nghị, lý do và bản nháp thư [D].

2. Nếu có ingredientId, tìm nguyên liệu và liên kết nhà cung cấp. Nếu không, lấy kho theo productId và liên kết sản phẩm. Chuẩn hóa số lượng, đơn vị và giá [E].

3. Agent POST đến /api/agent/internal/purchase-proposals với proposalId bằng recommendation- ghép ID nhật ký. Backend kiểm tra nội dung, lưu phiên bản hoặc trả bản đã khớp. Agent kiểm tra danh tính và mã băm phản hồi [F–H].

## 6. Luồng thay thế

Nhánh nguyên liệu lấy số kiện lớn hơn giữa mức đặt tối thiểu và lượng khuyến nghị chia hệ số làm tròn lên. Giá kiện bằng giá trên đơn vị gốc nhân hệ số, định dạng 2 số lẻ. Với hàng đóng gói, nếu đủ quy cách và đích đúng đơn vị kho, chia lượng cho hệ số làm tròn lên rồi nhân hệ số và làm tròn lên lần nữa. Thiếu quy cách phù hợp thì giữ lượng đề xuất. Bản gửi dùng đơn vị kho, hệ số 1 và giá từ liên kết sản phẩm [E].

## 7. Luồng ngoại lệ

Nhật ký không tồn tại trả 404, sai loại, đã chuyển hoặc thiếu dữ liệu sau khi đọc trả 400. Thiếu mặt hàng hoặc liên kết làm dừng trước khi gửi. Dịch vụ chỉ ánh xạ một số thông báo lỗi cụ thể, chưa gán cùng mã HTTP cho mọi lỗi. Điều kiện cung ứng thay đổi hoặc mã đề xuất xung đột trả 409. Agent báo 502 nếu kết quả Backend không có dữ liệu hoặc không khớp kiểm tra phiên bản và mã băm [D–H].

## 8. Quy tắc nghiệp vụ và validation

Máy chủ yêu cầu đúng một ingredientId hoặc inventoryId, lượng nguyên dương tối đa 2.147.483.647, hệ số dương, đơn vị và giá đúng định dạng. Với bản mới, đối tác phải ACTIVE chưa xóa, hàng hoạt động chưa xóa. Nguyên liệu cần khớp đơn vị, quy đổi, mức tối thiểu và giá. Hàng đóng gói cần khớp đơn vị kho, hệ số 1 và giá liên kết. Không thấy tính lại nhu cầu thiếu hàng trong create [G–H].

## 9. Dữ liệu đọc và ghi

Đọc User, AgentLog, Ingredient hoặc Inventory và các liên kết cung cấp. Ghi AgentPurchaseProposal cùng AgentPurchaseProposalVersion chứa dữ liệu đề xuất và contentHash. Lý do và thư nháp chỉ là dữ liệu đi kèm. Không thấy ghi PurchaseRequest, đổi tồn, gửi thư hay cập nhật result của AgentLog trong chuỗi này [C–H].

## 10. Trạng thái trước và sau

Bản mới có currentVersion = 1 và revision version = 1, chưa gán thông tin phê duyệt. Kiểm tra CONVERTED_TO_PR chỉ là điều kiện chặn đầu vào. Không có căn cứ nói lệnh này chuyển nhật ký sang trạng thái đó [D,G–I].

## 11. Transaction và rollback

Backend tạo hai bản ghi trong giao dịch Serializable. Ngoại lệ trước commit hủy cả hai ghi. Việc đọc nhật ký, gửi HTTP và kiểm tra phản hồi không cùng giao dịch. Nếu mất phản hồi thì chưa thể suy ra Backend chưa ghi [D–H].

## 12. Concurrency, retry và idempotency

Cùng nhật ký dùng cùng proposalId. Nếu đã tồn tại, khóa dòng, đọc phiên bản hiện tại và kiểm tra tính toàn vẹn. Chỉ trả lại khi vẫn là bản 1 có cùng mã băm nội dung, nếu khác thì xung đột. Giao dịch thử lại tối đa 3 lần sau lần đầu cho P2034 hoặc P2002. Lệnh HTTP từ Agent đặt thời hạn 15 giây, chưa thấy tự gửi lại trong submitPurchaseProposal [F–H].

## 13. Kết quả nghiệp vụ

Backend nội bộ trả 201, Agent trả 200, API bên ngoài trả 202 với proposal. Kết quả xác nhận tĩnh là lưu hoặc nhận lại đề xuất. Chưa có bằng chứng một PR mới đã được tạo từ chính lần gọi này [A,C,F–H].

## 14. Quan hệ với nghiệp vụ khác

Nguồn là nhật ký khuyến nghị BF-069. BF-074 có các đường duyệt và thực thi riêng. [BF-045](BF-045-lap-va-quan-ly-yeu-cau-mua.md) là quản lý PR. [BF-071](BF-071-lap-phuong-an-mua-bang-agent.md) khởi động phiên quét riêng, không phải bước bắt buộc của lệnh này [A,D,G].

## 15. Bằng chứng mã nguồn

- [A] `apps/api/src/index.ts:62-62 — app.use()`, `apps/api/src/modules/agent/agent.route.ts:56-59 — createPurchaseProposalRouter(), requireRole()`, `apps/api/src/modules/agent/agent.route.ts:394-395 — router.post()`, `apps/api/src/modules/agent/agent.controller.ts:54-62 — createPurchaseRequestFromRecommendation()`
- [B] `apps/api/src/modules/agent/agent.client.ts:902-925 — requestJson()`, `apps/api/src/modules/agent/agent.client.ts:1030-1031 — createPurchaseRequestFromRecommendationViaAgentService()`
- [C] `apps/agent/src/server.ts:76-80 — validInternalToken()`, `apps/agent/src/server.ts:104-111 — requireAgentUser()`, `apps/agent/src/server.ts:297-301 — handleRequest()`, `apps/agent/src/internal-auth.ts:19-24 — requireAgentUser()`
- [D] `apps/agent/src/services/agent.service.ts:2258-2286 — createPurchaseRequestFromRecommendation()`, `apps/agent/src/repositories/agent.repository.ts:337-340 — findRecommendationLog()`
- [E] `apps/agent/src/repositories/agent.repository.ts:61-86 — convertRecommendedQuantity()`, `apps/agent/src/repositories/agent.repository.ts:260-285 — proposeFromRecommendation()`
- [F] `apps/agent/src/integrations/backend/purchase-proposal-client.ts:18-40 — backend(), submitPurchaseProposal()`
- [G] `apps/api/src/modules/agent/purchase-proposal.route.ts:11-36 — requireProposalService(), createPurchaseProposalRouter()`, `apps/api/src/modules/agent/purchase-proposal.route.ts:38-50 — createPurchaseProposalRouter()`, `apps/api/src/modules/agent/purchase-proposal.service.ts:11-35 — proposalSnapshotSchema`
- [H] `apps/api/src/modules/agent/purchase-proposal.service.ts:48-64 — digest(), transaction()`, `apps/api/src/modules/agent/purchase-proposal.service.ts:81-108 — current()`, `apps/api/src/modules/agent/purchase-proposal.service.ts:111-130 — terms()`, `apps/api/src/modules/agent/purchase-proposal.service.ts:161-174 — create()`
- [I] `packages/database/prisma/schema/purchase.prisma:72-92 — AgentPurchaseProposal, AgentPurchaseProposalVersion`

## 16. Sơ đồ nghiệp vụ

```mermaid
flowchart TD
A[ADMIN gửi ID nhật ký] --> B{Nhật ký dùng được}
B -->|Không| C[Dừng]
B -->|Có| D[Đổi lượng và lấy giá nhà cung cấp]
D --> E{Đã có mã đề xuất}
E -->|Chưa| F{Điều kiện cung ứng khớp}
F -->|Có| G[Lưu đề xuất và bản 1]
F -->|Không| C
E -->|Có| H{Bản 1 và nội dung khớp}
H -->|Không| C
H -->|Có| I[Trả đề xuất]
G --> I
I --> J[Kiểm tra phản hồi và trả 202 nếu hợp lệ]
```
