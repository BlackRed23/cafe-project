# BF-068 — Thử lại phân tích kho

Nhóm: RECOVERY · Mức độ: IMPORTANT (duy trì phân tích) · Xác minh: VERIFIED_STATIC · Runtime: NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Quản trị viên đưa các mặt hàng phân tích lỗi trở lại hàng đợi, giữ nguyên phần đã thành công trong phiên.

## 1. Actor, trigger và quyền

ADMIN tại W27 gọi POST /agent/inventory-analysis/:sessionId/retry-failed; API adminOnly.

## 2. Trạng thái bất thường và điều kiện

sessionId đúng định dạng và phiên tồn tại; phiên không đang chạy; cần ít nhất một item FAILED.

## 3. Chuỗi xử lý

API chuyển lệnh sang Agent. retryFailedInventoryAnalysisItems khóa theo purpose, xóa các dòng item FAILED, đặt session QUEUED, xóa owner/lease/warning, cập nhật activeKey và ghi AgentLog. Worker phân tích lại về sau.

## 4. Dữ liệu, trạng thái và quan hệ

Đọc/ghi phiên phân tích trong SystemSetting và AgentLog. BF-067 là lần phân tích chính; BF-066 là khôi phục cảnh báo nền, khác phiên do ADMIN thử lại.

## 5. Transaction, xử lý trùng và thất bại

Không có item lỗi hoặc phiên đang chạy trả 409. Phản hồi 202 là đã xếp lại, chưa chứng minh lần chạy sau thành công; runtime NOT_RUN.

## 6. Giới hạn xác minh

Chỉ xác nhận đường mã đã dẫn; cờ môi trường, dữ liệu thật và kết quả chạy chưa kiểm chứng.

## 7. Bằng chứng mã nguồn

`apps/api/src/modules/agent/agent.route.ts:370 — router.post()`; `apps/agent/src/services/inventory-analysis-session.ts:315 — retryFailedInventoryAnalysisItems()`; `apps/agent/src/services/inventory-analysis-session.ts:340 — retryFailedInventoryAnalysisItems()`
