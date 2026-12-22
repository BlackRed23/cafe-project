# BF-072 — Khôi phục phiên đề xuất mua

Nhóm: RECOVERY · Mức độ: CRITICAL (tồn và nghĩa vụ mua) · Xác minh: VERIFIED_STATIC · Runtime: NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Quản trị viên chọn thử lại mặt hàng lỗi kỹ thuật trong phiên đề xuất mua, hoặc loại chúng có ghi vết để tổng hợp phần còn lại. Loại mặt hàng làm thay đổi phạm vi kết quả.

## 1. Actor, trigger và quyền

ADMIN từ W34 gọi POST /agent/ai-purchase-proposal/:sessionId/retry-failed hoặc exclude-failed; API adminOnly.

## 2. Trạng thái bất thường và điều kiện

Phiên phải tồn tại và không đang chạy; chỉ các item được classifier coi là lỗi kỹ thuật mới được thử hoặc loại.

## 3. Chuỗi xử lý

retryFailedScanItems khóa phiên, xóa dòng item lỗi, đặt QUEUED, xóa owner/lease/result/warning, cập nhật activeKey và log. excludeFailedScanItems đánh dấu excluded, ghi danh sách/actor vào AgentLog, rồi đặt lại QUEUED để tổng hợp.

## 4. Dữ liệu, trạng thái và quan hệ

Đọc/ghi session, item, SystemSetting active pointer và AgentLog; kết quả mua chỉ phát sinh ở các bước BF-071/BF-073 sau đó. Không coi 200 là PR đã tạo.

## 5. Transaction, xử lý trùng và thất bại

Không có item lỗi hoặc phiên đang chạy trả 409. Chưa xác minh worker chạy lại thành công; loại item có dấu vết nhưng không đảo kết quả đã commit ngoài phiên.

## 6. Giới hạn xác minh

Chỉ xác nhận đường mã đã dẫn; cờ môi trường, dữ liệu thật và kết quả chạy chưa kiểm chứng.

## 7. Bằng chứng mã nguồn

`apps/api/src/modules/agent/agent.route.ts:386 — router.post()`; `apps/api/src/modules/agent/agent.route.ts:389 — router.post()`; `apps/agent/src/services/scan-orchestrator.ts:16 — retryFailedScanItems()`; `apps/agent/src/services/scan-orchestrator.ts:70 — excludeFailedScanItems()`

## 8. Sơ đồ

```mermaid
flowchart LR
 T[Trigger] --> C{Quyền và điều kiện}
 C -->|đủ| P[Khôi phục hoặc bù trừ]
 C -->|thiếu| H[Giữ hoặc từ chối]
 P --> D[(Dữ liệu)]
```
