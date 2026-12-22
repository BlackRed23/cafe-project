# BF-023 — Khôi phục sản phẩm chờ xóa

Nhóm: RECOVERY · Mức độ: CRITICAL (quyền truy cập hoặc toàn vẹn dữ liệu) · Xác minh: VERIFIED_STATIC · Runtime: NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Quản trị viên hủy quyết định ngừng bán khi bản ghi sản phẩm vẫn còn.

## 1. Actor, trigger và quyền

ADMIN từ W18 gọi PATCH /products/:id/restore; API adminOnly.

## 2. Trạng thái bất thường và điều kiện

Sản phẩm phải còn bản ghi; đường restore đọc kể cả inactive. Không có thao tác phục hồi sau khi bản ghi bị purge.

## 3. Chuỗi xử lý

Service cập nhật isActive=true, deletedAt=null, pendingDeleteUntil=null và trả ProductDto.

## 4. Dữ liệu, trạng thái và quan hệ

Đọc/ghi Product. Liên hệ BF-022 hẹn xóa, BF-024 dọn khi quá hạn và BF-008 hiển thị món.

## 5. Transaction, xử lý trùng và thất bại

Nếu purge đã xóa bản ghi, ensureProductExists trả 404. Chưa chứng minh restore và purge cạnh tranh trong runtime.

## 6. Giới hạn xác minh

Chỉ xác nhận đường mã đã dẫn; điều kiện runtime và kết quả thực tế chưa kiểm chứng.

## 7. Bằng chứng mã nguồn

`apps/api/src/modules/product/product.route.ts:42 — router.patch()`; `apps/api/src/modules/product/product.service.ts:428 — restore()`; `apps/api/src/modules/product/product.service.ts:440 — purge()`

## 8. Sơ đồ

```mermaid
flowchart LR
 A[Actor] --> C{Quyền và điều kiện}
 C -->|đủ| P[Khôi phục hoặc điều chỉnh]
 C -->|không| H[Từ chối hoặc giữ trạng thái]
 P --> D[(Dữ liệu)]
```
