# BF-055 — Xử lý giao hàng sai lệch

Nhóm: RECOVERY · Mức độ: CRITICAL (toàn vẹn kho hoặc nghĩa vụ mua) · Xác minh: PARTIAL · Runtime: NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Khi nhà cung cấp giao thiếu, vượt, sai nguyên liệu, hỏng hoặc hạn dùng chưa đạt, nhân sự ghi bằng chứng; hàng vượt chỉ có thể đề nghị sửa đổi, chưa được tự nhập thêm.

## 1. Actor, trigger và quyền

STAFF/ADMIN ở W34 ghi discrepancy; chỉ ADMIN đề nghị sửa đổi giao vượt. API validate theo route.

## 2. Trạng thái bất thường và điều kiện

PO phải CONFIRMED hoặc PARTIALLY_RECEIVED, item thuộc PO. acceptedQuantity không vượt lượng còn lại; hàng hỏng/sai/hạn dùng bị giữ theo chính sách. Đề nghị vượt cần discrepancy OVER_DELIVERY HELD còn lượng bị từ chối.

## 3. Chuỗi xử lý

discrepancy kiểm requestId và ghi PurchaseDeliveryDiscrepancy, không điều chỉnh tồn. requestOverdeliveryAmendment ghi PENDING_POLICY và trả BLOCKED_POLICY; không có bước duyệt vượt đã xác minh.

## 4. Dữ liệu, trạng thái và quan hệ

Đọc/ghi PO, discrepancy và amendment; tồn không thay đổi bởi riêng hai đường này. BF-054 là nhận thực tế, BF-044 chỉ có rule DRAFT.

## 5. Transaction, xử lý trùng và thất bại

PARTIAL theo U03/U08: chưa xác minh chính sách cho giao vượt và hạn dùng, quyết định tiếp theo hoặc dữ liệu thật. Replay cùng requestId trả bản cũ, khác dữ liệu trả 409.

## 6. Giới hạn xác minh

Chỉ xác nhận đường mã được dẫn. Không suy diễn kết quả bên ngoài, chính sách chưa phê duyệt hoặc runtime.

## 7. Bằng chứng mã nguồn

`apps/api/src/modules/purchase/purchase.route.ts:90 — purchaseOrderRoutes.post()`; `apps/api/src/modules/purchase/purchase-order.service.ts:1380 — discrepancy()`; `apps/api/src/modules/purchase/purchase-order.service.ts:1157 — requestOverdeliveryAmendment()`

## 8. Sơ đồ

```mermaid
flowchart LR
 A[Actor] --> C{Quyền và điều kiện}
 C -->|đủ| P[Xử lý ngoại lệ]
 C -->|không| H[Giữ hoặc từ chối]
 P --> D[(Dữ liệu)]
```
