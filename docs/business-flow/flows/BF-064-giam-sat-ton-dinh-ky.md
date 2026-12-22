# BF-064 — Giám sát tồn định kỳ

Nhóm: AUTOMATED · Mức độ: IMPORTANT (phát hiện tồn cần chú ý) · Xác minh: VERIFIED_STATIC · Runtime: NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Worker Agent đăng ký quét tồn theo lịch; có thể quét một lần khi khởi động. API cũng có nhánh quét khi RUN_CRON_ON_START=true.

## 1. Actor, trigger và quyền

worker.ts main() gọi runScan(MANUAL) cho --scan-once/RUN_ON_START, hoặc initInventoryScanJob(). Lịch lấy ai.scanCron, timezone Asia/Ho_Chi_Minh; API scheduleJobs() chỉ gọi runInventoryScan khi cờ startup.

## 2. Điều kiện kích hoạt, bỏ qua và dừng

Nếu ai.enabled=false thì không đăng ký lịch hoặc runScan trả DISABLED. Cron sai dùng mặc định 5 0 * * *. Một worker bỏ lượt mới khi busy; --scan-once thoát sau một lượt.

## 3. Chuỗi xử lý

runScan cần internal secret, đọc Inventory và tính quantity-reservedStock <= minThreshold. Nếu graphReadOnlyEnabled, gọi runScheduledReadOnlyAnalysis để lọc ứng viên và chạy từng phạm vi; không có graph thì ghi log tồn thấp. Kết quả SCAN_INVENTORY ghi mode, số kiểm, tình trạng graph.

## 4. Quy tắc và quyết định

Ngưỡng và ứng viên xác định bằng mã. Graph/LLM chỉ đi khi cờ cho phép, tham chiếu BF-067/BF-073; không đồng nhất mọi quét với tạo PR. Đọc Inventory, Ingredient, Product, lô, cam kết mua; ghi AgentLog, có thể ghi audit graph hoặc PR theo nhánh có thẩm quyền.

## 5. Dữ liệu và tác động

Các đối tượng đọc/ghi được phân biệt trong phần quy tắc; trạng thái phát sinh chứng từ chỉ thuộc nhánh đủ bằng chứng. Cơ chế quét chung đã ghi ở BF-063 và BF-067.

## 6. Ngoại lệ, retry và giới hạn

Lỗi cron được log; lỗi runScan ghi FAILED rồi ném lại. busy chỉ trong process; chưa chứng minh scheduler/worker đang chạy, cấu hình DB/env thực tế hoặc khóa toàn hệ thống.

## 7. Bằng chứng mã nguồn

`apps/agent/src/worker.ts:27 — main()`; `apps/agent/src/jobs/inventory-scan.job.ts:9 — register()`; `apps/agent/src/services/agent.service.ts:2289 — runScan()`; `apps/agent/src/services/restricted-analysis.ts:485 — runScheduledReadOnlyAnalysis()`; `apps/api/src/modules/cron/cron.service.ts:107 — scheduleJobs()`
