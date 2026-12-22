# BF-013 — Xử lý đơn cần hủy, làm lại hoặc sửa sai

Nhóm: RECOVERY · Mức độ: CRITICAL (tiền, đơn hoặc tồn) · Xác minh: VERIFIED_STATIC · Runtime: NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Khi đơn đã bắt đầu pha mà cần làm lại, sửa món hoặc hủy, nhân viên ghi lý do và hệ thống xét đúng quyền trước khi đổi đơn, kho hoặc dấu cần hoàn.

## 1. Actor, trigger và quyền

STAFF/ADMIN từ W32 gọi POST /orders/:id/operations; ADMIN xét POST /operations/:operationId/approve. API kiểm JWT/vai trò.

## 2. Trạng thái bất thường và điều kiện

Đơn phải đã trừ kho và đang PREPARING/COMPLETED; expectedVersion phải khớp. REMAKE tức thời chỉ cho STAFF đã ghi chuyển đơn sang PREPARING và cần item đã tiêu hao cùng số lượng hợp lệ. Các yêu cầu khác chờ ADMIN.

## 3. Chuỗi xử lý

requestOrderOperation khóa đơn, kiểm requestId+hash+actor để trả lại lần gửi trùng; REMAKE hợp lệ tạo dòng thay thế rồi tiêu hao, ghi operation APPLIED. approveOrderOperation kiểm trạng thái REQUESTED, version và quyền; CANCEL đổi Order CANCELLED, đánh dấu Payment PAID cần hoàn; CORRECTION thay dòng, tính amountDelta, quay PREPARING; REMAKE tạo dòng tiêu hao.

## 4. Dữ liệu, trạng thái và quan hệ

Đọc/ghi Order, OrderItem, OrderOperation, Payment, số giữ/tồn qua các hàm kho chung. Transaction bao toàn bộ thao tác; khi điều kiện kho không đủ, đường ghi không hoàn tất. BF-012 là tiến trình thường; BF-081 là xử lý hàng, BF-083 là tiền khi hủy, BF-018 là hoàn thực tế.

## 5. Transaction, xử lý trùng và thất bại

APPLIED được trả lại khi duyệt lặp; requestId cùng nội dung khác hoặc actor khác trả 409. Nếu đơn đổi version/trạng thái thì không áp dụng yêu cầu cũ. Không suy ra rollback khoản đã thực thu; hủy sau tiêu hao chỉ đánh dấu cần hoàn.

## 6. Giới hạn xác minh

Chỉ xác nhận cơ chế trong mã nguồn. Cấu hình, dữ liệu và kết quả chạy thực tế chưa kiểm chứng; giữ các điểm mở Phase 4 đã ghi trước đó.

## 7. Bằng chứng mã nguồn

`apps/api/src/modules/order/order.route.ts:27 — router.post()`; `apps/api/src/modules/order/order.route.ts:36 — router.post()`; `apps/api/src/modules/order/order-operations.ts:87 — requestOrderOperation()`; `apps/api/src/modules/order/order-operations.ts:115 — approveOrderOperation()`; `apps/api/src/modules/order/order-operations.ts:80 — replay()`

## 8. Sơ đồ

```mermaid
flowchart LR
 A[Actor] --> G{Điều kiện và quyền}
 G -->|đủ| P[Khôi phục hoặc bù trừ]
 G -->|thiếu| H[Giữ trạng thái hoặc từ chối]
 P --> D[(Dữ liệu)]
```
