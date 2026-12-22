# BF-066 — Khôi phục cảnh báo tồn

Nhóm: RECOVERY · Mức độ: IMPORTANT (duy trì phân tích) · Xác minh: PARTIAL · Runtime: NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Agent tìm cảnh báo tồn bị bỏ dở sau khởi động lại hoặc theo chu kỳ, rồi thử phân tích lại từng phạm vi đủ điều kiện.

## 1. Actor, trigger và quyền

Agent HTTP server gọi recoverAlerts STARTUP khi mở và PERIODIC theo recoveryIntervalMs; biến recovering ngăn chồng lượt trong process.

## 2. Trạng thái bất thường và điều kiện

Nếu ai.enabled=false trả DISABLED; graphReadOnlyEnabled=false trả GRAPH_DISABLED. Chỉ cảnh báo PENDING hoặc RUNNING quá 5 phút, bỏ dòng warning và JSON lỗi.

## 3. Chuỗi xử lý

recoverPendingInventoryAlerts đọc SystemSetting prefix agent.inventory-alert.v1., tách ID nguyên liệu/sản phẩm, chia nhóm tối đa 100 và gọi executeScoped SCHEDULED. Đếm SUCCEEDED/REPLAYED; các quyết định mua về sau thuộc BF-073.

## 4. Dữ liệu, trạng thái và quan hệ

Đọc/ghi cảnh báo, graph/audit/AgentLog theo executeScoped; liên hệ BF-064/BF-065. Logic chọn cảnh báo là xác định trước, LLM chỉ có thể tham gia nhánh graph được bật.

## 5. Transaction, xử lý trùng và thất bại

PARTIAL theo U04/U08: chưa xác minh cờ, dữ liệu cảnh báo và kết quả runtime. Lỗi một lượt ghi ALERT_CHECK_FAILED; thời điểm thử tiếp theo theo lịch, không khẳng định mọi cảnh báo sẽ hồi phục.

## 6. Giới hạn xác minh

Chỉ xác nhận đường mã đã dẫn; cờ môi trường, dữ liệu thật và kết quả chạy chưa kiểm chứng.

## 7. Bằng chứng mã nguồn

`apps/agent/src/server.ts:363 — recoverAlerts()`; `apps/agent/src/server.ts:374 — recoverAlerts()`; `apps/agent/src/services/restricted-analysis.ts:502 — recoverPendingInventoryAlerts()`; `apps/agent/src/services/restricted-analysis.ts:533 — executeScoped()`
