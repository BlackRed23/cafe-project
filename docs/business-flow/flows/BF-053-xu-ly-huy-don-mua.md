# BF-053 — Xử lý hủy đơn mua

Nhóm: RECOVERY · Mức độ: CRITICAL (toàn vẹn kho hoặc nghĩa vụ mua) · Xác minh: VERIFIED_STATIC · Runtime: NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Quản trị viên hủy PO mới khi được phép; PO đã điều phối hoặc nhận một phần chỉ được ghi yêu cầu hủy và chứng cứ, cam kết với nhà cung cấp vẫn chờ chính sách.

## 1. Actor, trigger và quyền

ADMIN từ W34 gọi cancel, request-cancel hoặc cancellation-resolution.

## 2. Trạng thái bất thường và điều kiện

cancel chỉ cho PO CREATED; PO đã CANCELLED/REJECTED/RECEIVED không hủy. requestCancellation chỉ cho SANDBOX_SENT, DISPATCH_UNKNOWN, SMTP_SUBMITTED, CONFIRMED hoặc PARTIALLY_RECEIVED.

## 3. Chuỗi xử lý

cancel ghi event rồi đặt PO CANCELLED; nếu không còn PO hiệu lực của PR thì PR trở về APPROVED. requestCancellation ghi event và đặt CANCELLATION_PENDING. resolution ghi chứng cứ SUPPLIER_ACKNOWLEDGED có reference nhưng vẫn BLOCKED_POLICY.

## 4. Dữ liệu, trạng thái và quan hệ

Đọc/ghi PurchaseOrder, PurchaseOrderEvent, có thể PurchaseRequest. Không tự đảo hàng đã nhận hoặc tất toán nghĩa vụ. Quan hệ BF-049/BF-050/BF-054.

## 5. Transaction, xử lý trùng và thất bại

requestId+hash chống trùng trong orderTransaction; cùng ID khác nội dung trả 409. Trạng thái chờ chính sách không đồng nghĩa hủy thành công.

## 6. Giới hạn xác minh

Chỉ xác nhận đường mã được dẫn. Không suy diễn kết quả bên ngoài, chính sách chưa phê duyệt hoặc runtime.

## 7. Bằng chứng mã nguồn

`apps/api/src/modules/purchase/purchase.route.ts:72 — purchaseOrderRoutes.post()`; `apps/api/src/modules/purchase/purchase-order.service.ts:1078 — cancel()`; `apps/api/src/modules/purchase/purchase-order.service.ts:1108 — requestCancellation()`; `apps/api/src/modules/purchase/purchase-order.service.ts:1131 — recordCancellationResolution()`

## 8. Sơ đồ

```mermaid
flowchart LR
 A[Actor] --> C{Quyền và điều kiện}
 C -->|đủ| P[Xử lý ngoại lệ]
 C -->|không| H[Giữ hoặc từ chối]
 P --> D[(Dữ liệu)]
```
