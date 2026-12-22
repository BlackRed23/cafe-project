# BF-022 — Ngừng kinh doanh sản phẩm

Nhóm: ADMINISTRATIVE · Mức độ: CRITICAL (toàn vẹn sản phẩm) · Xác minh: VERIFIED_STATIC · Runtime: NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Quản trị viên xem sản phẩm có thể xóa, dừng bán, phục hồi hoặc xóa hẳn sau thời gian chờ.

## 1. Mục đích, actor và trigger

ADMIN từ W18; API eligibility, DELETE, schedule-delete, restore và purge đều adminOnly.

## 2. Điều kiện thực hiện

Xóa hẳn có kiểm điều kiện tham chiếu. Purge chỉ được khi đã hẹn xóa và qua bảy ngày.

## 3. Các bước xử lý

Schedule đặt isActive=false, deletedAt và pendingDeleteUntil; restore đảo các trường; purge kiểm hạn rồi gọi xóa bản ghi.

## 4. Quy tắc và phân quyền

Quyền API là ranh giới thực thi; thao tác UI không thay thế kiểm tra ở API. Chỉ mô tả các nhánh có bằng chứng bên dưới.

## 5. Dữ liệu và kết quả

Đọc/ghi Product; xóa bản ghi còn dọn ảnh. Liên hệ BF-021, BF-023/BF-024 và BF-008; các luồng khôi phục/xóa nền có tài liệu riêng ở phase sau.

## 6. Ngoại lệ quan trọng

Khi liên kết dữ liệu hoặc trạng thái thay đổi, thao tác xóa có thể bị từ chối 409. Không mặc định việc hẹn xóa đồng nghĩa xóa hẳn.

## 7. Bằng chứng mã nguồn

`apps/api/src/modules/product/product.route.ts:34 — router.get()`; `apps/api/src/modules/product/product.route.ts:41 — router.patch()`; `apps/api/src/modules/product/product.service.ts:248 — getProductDeletionEligibility()`; `apps/api/src/modules/product/product.service.ts:413 — scheduleDelete()`; `apps/api/src/modules/product/product.service.ts:440 — purge()`

## 8. Sơ đồ luồng

```mermaid
flowchart LR
 A[ADMIN] --> B[API kiểm tra quyền và đầu vào]
 B --> C[Dịch vụ xử lý]
 C --> D[(Dữ liệu)]
 C --> E[Phản hồi hoặc lỗi]
```
