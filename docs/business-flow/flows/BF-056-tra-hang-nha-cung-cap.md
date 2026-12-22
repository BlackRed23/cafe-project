# BF-056 — Trả hàng nhà cung cấp

Nhóm: RECOVERY · Mức độ: CRITICAL (tồn và nghĩa vụ mua) · Xác minh: VERIFIED_STATIC · Runtime: NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Quản trị viên trả lại vật tư đã nhận, giảm đúng lô và ghi bút toán trả; khoản được nhà cung cấp ghi có vẫn chưa được tất toán.

## 1. Actor, trigger và quyền

ADMIN từ W34 gọi POST /purchase-orders/:id/returns.

## 2. Trạng thái bất thường và điều kiện

Cần GoodsReceipt CONFIRMED của đúng PO, lô thuộc phiếu nhận và nhà cung cấp. Lượng trả không vượt IMPORT gốc, tồn lô/vật lý còn đủ và phần khả dụng sau trả vẫn phủ reserved.

## 3. Chuỗi xử lý

returnToSupplier khóa PR, PO, Ingredient trong transaction; kiểm requestId, chứng từ nhập gốc và lượng đã trả; ghi InventoryTransaction RETURN_OUT, giảm IngredientBatch/Ingredient và tạo PurchaseSupplierReturn.

## 4. Dữ liệu, trạng thái và quan hệ

Trước: hàng đã nhập và còn trong kho. Sau: lô/tồn giảm, lịch sử trả được lưu với giá vốn lô; supplierCredit UNSETTLED. BF-054 nhận hàng, BF-057 đối chiếu hóa đơn, BF-058 ghi thanh toán riêng.

## 5. Transaction, xử lý trùng và thất bại

requestId trùng cùng nội dung trả replayed, khác nội dung 409. Hàng đã tiêu hao hoặc giữ cho đơn bị chặn. Không coi ghi trả là nhà cung cấp đã hoàn tiền.

## 6. Giới hạn xác minh

Chỉ xác nhận đường mã đã dẫn; cờ môi trường, dữ liệu thật và kết quả chạy chưa kiểm chứng.

## 7. Bằng chứng mã nguồn

`apps/api/src/modules/purchase/purchase.route.ts:101 — purchaseOrderRoutes.post()`; `apps/api/src/modules/purchase/purchase-order.service.ts:1425 — returnToSupplier()`; `apps/api/src/modules/purchase/purchase-order.service.ts:1472 — returnToSupplier()`

## 8. Sơ đồ

```mermaid
flowchart LR
 T[Trigger] --> C{Quyền và điều kiện}
 C -->|đủ| P[Khôi phục hoặc bù trừ]
 C -->|thiếu| H[Giữ hoặc từ chối]
 P --> D[(Dữ liệu)]
```
