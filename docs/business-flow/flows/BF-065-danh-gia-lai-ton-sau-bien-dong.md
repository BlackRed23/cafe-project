# BF-065 — Đánh giá lại tồn sau biến động

Nhóm: AUTOMATED · Mức độ: IMPORTANT (phát hiện thay đổi sau giao dịch) · Xác minh: VERIFIED_STATIC · Runtime: NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Sau giao dịch kho đã commit, API gửi sự kiện có nguồn và actor để Agent phân tích đúng phần tồn vừa thay đổi.

## 1. Actor, trigger và quyền

Điểm gọi như nhập kho BF-030 gửi INVENTORY_IMPORTED khi không replay; điều chỉnh gửi INVENTORY_ADJUSTED. Agent nhận POST /internal/agent/business-event với principal business-event.

## 2. Điều kiện kích hoạt, bỏ qua và dừng

Agent chỉ nhận actor ADMIN/STAFF, schema trigger/sourceId/actorId khớp người xác thực, đọc lại event đã commit để lấy scope; ai.enabled=false trả DISABLED. Scope rỗng, quá 100 hoặc ID sai bị từ chối.

## 3. Chuỗi xử lý

runCommittedBusinessEvent gọi readEventScope rồi executeScoped. Chuỗi thực thi xếp hàng trong process, claim từng item, chạy graph và ghi audit; trạng thái cuối của claim phụ thuộc CREATED/EXISTS/NOT_NEEDED/UNCONFIRMED hoặc BLOCKED.

## 4. Quy tắc và quyết định

Phạm vi và ưu tiên là logic xác định trước; graph đánh giá từng item, nhánh lập PR chỉ khi đủ điều kiện và bật BF-073. Đọc sự kiện, tồn, lô, cam kết mua; có thể ghi AgentLog, cảnh báo, đề xuất hoặc PR.

## 5. Dữ liệu và tác động

Các đối tượng đọc/ghi được phân biệt trong phần quy tắc; trạng thái phát sinh chứng từ chỉ thuộc nhánh đủ bằng chứng. Cơ chế quét chung đã ghi ở BF-063 và BF-067.

## 6. Ngoại lệ, retry và giới hạn

Caller gửi fire-and-forget ở một số đường, lỗi Agent không rollback giao dịch kho. Event replay được ghi REPLAYED; kết quả ghi không chắc chắn được giữ để đối soát, không retry mù. Liên hệ BF-063/BF-064/BF-066.

## 7. Bằng chứng mã nguồn

`apps/api/src/modules/inventory/inventory.service.ts:513 — scanCommittedBusinessEvent()`; `apps/agent/src/server.ts:114 — handleRequest()`; `apps/agent/src/services/restricted-analysis.ts:18 — businessEventSchema`; `apps/agent/src/services/restricted-analysis.ts:34 — readEventScope()`; `apps/agent/src/services/restricted-analysis.ts:399 — runCommittedBusinessEvent()`; `apps/agent/src/services/restricted-analysis.ts:43 — executeScoped()`
