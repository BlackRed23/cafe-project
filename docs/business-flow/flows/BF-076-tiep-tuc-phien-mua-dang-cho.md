# BF-076 — Tiếp tục phiên mua đang chờ

Nhóm: AUTOMATED · Mức độ: CRITICAL (quyết định mua sau gián đoạn) · Xác minh: PARTIAL · Runtime: NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Sau khi phương án mua đã có quyết định, API định kỳ đọc hàng chờ và yêu cầu Agent tiếp tục đúng phiên. Kết quả không đồng nghĩa phiếu mua đã được tạo.

## 1. Actor, trigger và quyền

API index.ts gọi startGraphPurchasingContinuations khi server lắng nghe. tick chạy ngay và mỗi 10 giây; server close dừng timer.

## 2. Điều kiện kích hoạt, bỏ qua và dừng

tick lấy tối đa 8 SystemSetting có prefix hàng chờ, parse jobSchema. Chỉ resume khi phiên bản/hash phương án còn khớp và đã approve/reject. Agent yêu cầu AGENT_GRAPH_PURCHASING=YES, scanSessionId và tối đa bốn ingredientId duy nhất.

## 3. Chuỗi xử lý

API gọi resumeGraphPurchasing qua client đến /internal/agent/graph-purchasing-resume. Agent chạy read-only graph. API chỉ coi kết quả cùng graphId và status SUCCEEDED/HELD_POLICY/FAILED/CANCELLED là hoàn thành rồi xóa job đúng phiên bản; lỗi cập nhật updatedAt để thử lại sau.

## 4. Quy tắc và trạng thái

Đọc/ghi SystemSetting queue, đọc PurchaseProposal và graph audit/receipt qua đường resume. So sánh phiên bản và contentHash là logic xác định trước; không thấy tick tự duyệt phương án. Liên hệ BF-074/BF-075.

## 5. Dữ liệu và tác động

Trạng thái và đối tượng thay đổi được nêu trong chuỗi xử lý; kết quả runtime chưa chạy nên chỉ xác nhận đường mã.

## 6. Ngoại lệ, retry và giới hạn

PARTIAL theo U05/U08: chưa xác minh mọi caller lập job, cấu hình graph có hiệu lực, trạng thái sau gián đoạn hoặc kết quả runtime. Biến running chỉ chống chồng tick trong process, điều kiện xóa theo updatedAt/value giảm đua liên instance.

## 7. Bằng chứng mã nguồn

`apps/api/src/index.ts:102 — startGraphPurchasingContinuations()`; `apps/api/src/modules/agent/graph-purchasing-admin.ts:271 — startGraphPurchasingContinuations()`; `apps/api/src/modules/agent/graph-purchasing-admin.ts:273 — tick()`; `apps/agent/src/server.ts:246 — handleRequest()`

## 8. Sơ đồ

```mermaid
flowchart LR
 T[Trigger] --> C{Điều kiện}
 C -->|đủ| P[Xử lý]
 C -->|thiếu| H[Giữ hoặc từ chối]
 P --> D[(Dữ liệu)]
```
