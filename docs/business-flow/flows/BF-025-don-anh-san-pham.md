# BF-025 — Dọn ảnh sản phẩm

Nhóm: AUTOMATED · Mức độ: MINOR (tệp phụ) · Xác minh: VERIFIED_STATIC · Runtime: NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Theo lịch, hệ thống thử xóa ảnh đã ghi vào hàng chờ dọn nhưng không còn sản phẩm dùng.

## 1. Actor, trigger và quyền

API scheduleJobs lập lịch mỗi 5 phút với noOverlap=true.

## 2. Điều kiện kích hoạt, bỏ qua và dừng

Chỉ lấy tối đa 20 ProductImageCleanup có availableAt đến hạn; trước khi xóa kiểm không còn Product tham chiếu ảnh.

## 3. Chuỗi xử lý

runProductImageCleanup duyệt từng publicId; cleanupProductImage xóa ảnh Cloudinary và hàng đợi khi an toàn, nếu còn tham chiếu hoặc lỗi thì đẩy availableAt để thử lại.

## 4. Quy tắc và trạng thái

Các trạng thái, lịch và điều kiện ở trên là nhánh mã; cấu hình đang có hiệu lực và kết quả chạy thực tế chưa được kiểm chứng.

## 5. Dữ liệu và tác động

Đọc ProductImageCleanup và Product; ghi hàng đợi, gọi Cloudinary. Liên hệ BF-021/BF-022.

## 6. Ngoại lệ, retry và giới hạn

Lỗi được ghi cảnh báo, không làm thất bại giao dịch sản phẩm đã commit. noOverlap chỉ là lựa chọn cron tại instance, chưa chứng minh khóa liên instance.

## 7. Bằng chứng mã nguồn

`apps/api/src/modules/cron/cron.service.ts:112 — scheduleJobs()`; `apps/api/src/modules/product/product-image.service.ts:84 — runProductImageCleanup()`; `apps/api/src/modules/product/product-image.service.ts:35 — cleanupProductImage()`
