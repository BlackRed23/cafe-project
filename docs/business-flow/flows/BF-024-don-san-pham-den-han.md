# BF-024 — Dọn sản phẩm đến hạn

Nhóm: AUTOMATED · Mức độ: IMPORTANT (dọn danh mục) · Xác minh: VERIFIED_STATIC · Runtime: NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Theo lịch, hệ thống thử xóa các sản phẩm đã qua thời gian chờ xóa; sản phẩm còn ràng buộc được giữ lại.

## 1. Actor, trigger và quyền

API scheduleJobs; ENABLE_PRODUCT_PURGE_CRON khác false, mặc định 0 0 * * *; RUN_CRON_ON_START=true chạy thêm.

## 2. Điều kiện kích hoạt, bỏ qua và dừng

Chỉ lấy sản phẩm pending delete đã hết hạn; purge kiểm lại pendingDeleteUntil và điều kiện xóa.

## 3. Chuỗi xử lý

runProductPurge đọc danh sách, duyệt từng ID, gọi purge; ghi tổng số xóa, bị chặn và thất bại.

## 4. Quy tắc và trạng thái

Các trạng thái, lịch và điều kiện ở trên là nhánh mã; cấu hình đang có hiệu lực và kết quả chạy thực tế chưa được kiểm chứng.

## 5. Dữ liệu và tác động

Đọc/ghi Product; xóa thành công có dọn ảnh qua deleteProductRecord. Liên hệ BF-022 và BF-025.

## 6. Ngoại lệ, retry và giới hạn

409 hoặc dữ liệu đã phát sinh được tính blocked, trường hợp khác failed; vòng lặp tiếp tục. Chưa xác minh cron chạy thực tế hay nhiều instance cùng quét.

## 7. Bằng chứng mã nguồn

`apps/api/src/modules/cron/cron.service.ts:22 — runProductPurge()`; `apps/api/src/modules/cron/cron.service.ts:85 — scheduleProductPurgeCron()`; `apps/api/src/modules/product/product.service.ts:440 — purge()`; `apps/api/src/modules/product/product.service.ts:257 — deleteProductRecord()`
