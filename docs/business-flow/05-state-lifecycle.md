# 05 — Vòng đời trạng thái thực thể nghiệp vụ

Tài liệu **chỉ liệt kê các trạng thái có bằng chứng trực tiếp trong Prisma schema** (`packages/database/prisma/schema/*.prisma`) và các service liên quan. Không tự suy diễn trạng thái ngoài mã nguồn.

## 1. Đơn bán (`OrderStatus`)

Nguồn: `packages/database/prisma/schema/order.prisma` (`enum OrderStatus`).

Các trạng thái hợp lệ: `PENDING`, `PROCESSING`, `PREPARING`, `COMPLETED`, `CANCELLED`.

```mermaid
stateDiagram-v2
    [*] --> PENDING: Tạo đơn (BF-010 / BF-079)
    PENDING --> PROCESSING: Xác nhận xử lý (BF-012)
    PENDING --> PREPARING: Chuẩn bị món (BF-012)
    PROCESSING --> PREPARING: Chuẩn bị món (BF-012)
    PREPARING --> COMPLETED: Hoàn tất đơn (BF-012)
    PENDING --> CANCELLED: Hủy hợp lệ / Quá hạn (BF-012 / BF-013 / BF-019)
    PROCESSING --> CANCELLED: Hủy hợp lệ (BF-012 / BF-013)
    PREPARING --> CANCELLED: Duyệt ngoại lệ hủy (BF-013)
    COMPLETED --> [*]
    CANCELLED --> [*]
```

- **Actor chuyển trạng thái:** `STAFF`, `ADMIN` (một số thao tác ngoại lệ như duyệt hủy/làm lại thuộc `ADMIN` theo `BF-013`); hệ thống tự động hủy đơn quá hạn chưa trả theo tùy chọn (`BF-019`).
- **Tác động kho kèm theo (`BF-081`):** Tạo đơn giữ hàng (`RESERVE`); chuyển chuẩn bị trừ phần đã giữ (`CONSUME`); hủy hợp lệ nhả phần giữ (`RELEASE`).
- **Tác động tiền kèm theo (`BF-083`):** Hủy đơn đánh dấu khoản đã thu cần hoàn (`REFUND_REQUIRED` ở cờ nghiệp vụ) và đóng lần thanh toán đang chờ.
- **Trạng thái kết thúc:** `COMPLETED`, `CANCELLED`.

## 2. Thanh toán (`PaymentStatus`) và Giao dịch (`TransactionStatus`)

Nguồn: `packages/database/prisma/schema/order.prisma`.

- `PaymentStatus`: `PENDING`, `PAID`, `FAILED`, `REFUNDED`.
- `TransactionStatus`: `INITIATED`, `PENDING`, `AUTHORIZED`, `PAID`, `FAILED`, `CANCELLED`, `EXPIRED`, `REFUNDED`.
- `CallbackStatus` (VNPay IPN): `RECEIVED`, `VERIFIED`, `APPLIED`, `DUPLICATED`, `REJECTED_INVALID_SIGNATURE`, `FAILED`.
- `PaymentRefundStatus` (Sổ hoàn tiền): `REQUESTED`, `PROCESSING`, `UNKNOWN`, `SUCCEEDED`, `FAILED`.

```mermaid
stateDiagram-v2
    [*] --> PENDING: Khởi tạo khoản thu
    PENDING --> PAID: Xác nhận tại quán (BF-014) hoặc IPN hợp lệ (BF-016)
    PENDING --> FAILED: Cổng báo lỗi / Từ chối (BF-016)
    PAID --> REFUNDED: Ghi nhận hoàn tiền (BF-018)
    FAILED --> [*]
    REFUNDED --> [*]
```

- **Trường hợp ngoại lệ:** Đơn đã `CANCELLED` vẫn có thể nhận IPN thành công muộn, dẫn đến đơn `CANCELLED` cùng tồn tại với `PaymentStatus = PAID` và cần xử lý hoàn thủ công (`BF-018`).
- **Lưu ý `PARTIAL`:** Chính sách và hạn mức thực thi sổ hoàn tiền (`PaymentRefundStatus`) chưa xác minh đầy đủ ở runtime (`BF-018`, U01/U08).

## 3. Yêu cầu mua (`PurchaseRequestStatus`)

Nguồn: `packages/database/prisma/schema/purchase.prisma`.

Các trạng thái hợp lệ: `PENDING`, `APPROVED`, `SENT`, `RECEIVED`, `COMPLETED`, `REJECTED`, `MERGED`.

```mermaid
stateDiagram-v2
    [*] --> PENDING: Lập yêu cầu mua (BF-045 / BF-073)
    PENDING --> MERGED: Gộp nhu cầu (BF-047)
    PENDING --> APPROVED: Duyệt PR (BF-048)
    PENDING --> REJECTED: Từ chối PR (BF-048)
    APPROVED --> SENT: Gửi đơn / Xác nhận PO (BF-050 / BF-052)
    APPROVED --> RECEIVED: Nhận hàng theo PR đủ điều kiện (BF-054)
    SENT --> RECEIVED: Nhận hàng (BF-054)
    RECEIVED --> COMPLETED: Đóng yêu cầu mua (BF-058)
    MERGED --> [*]
    REJECTED --> [*]
    COMPLETED --> [*]
```

- **Actor chuyển trạng thái:** `ADMIN` thực hiện duyệt, từ chối, gộp, gửi, đóng; `STAFF` hoặc `ADMIN` nhận hàng theo quyền (`BF-054`).
- **Trạng thái kết thúc:** `COMPLETED`, `REJECTED`, `MERGED`.
- **Ngoại lệ lưu ý:** Giao diện `BF-048` có nút hủy cho phiếu đã duyệt/đã gửi nhưng API `reject` chỉ nhận `PENDING` (cần đối chiếu khi bảo trì).

## 4. Phiếu nhận hàng (`GoodsReceiptStatus`)

Nguồn: `packages/database/prisma/schema/purchase.prisma`.

- Các trạng thái hợp lệ: `DRAFT`, `CONFIRMED`, `CANCELLED`.
- **Actor:** `STAFF`, `ADMIN` (theo phạm vi hàng hóa/quyền ở `BF-054`).
- **Trạng thái kết thúc:** `CONFIRMED`, `CANCELLED`.

## 5. Phiên kiểm kê (`StockCountStatus`)

Nguồn: `packages/database/prisma/schema/inventory.prisma`.

- Các trạng thái hợp lệ: `DRAFT`, `PENDING`, `PENDING_APPROVAL`, `COMPLETED`, `REJECTED`, `NEEDS_INVESTIGATION`, `CANCELLED`.
- **Actor:** `STAFF` và `ADMIN` ghi số đếm và nộp kiểm kê; chỉ `ADMIN` duyệt, từ chối hoặc mở lại để đếm lại (`BF-039`).
- **Lưu ý:** Không còn đường tạo phiên kiểm kê mới (API trả `410`).

## 6. Loại biến động kho (`InventoryTransactionType`)

Nguồn: `packages/database/prisma/schema/inventory.prisma`.

- `IMPORT` (Nhập kho), `ORDER` (Đơn bán), `CANCEL` (Hủy), `DAMAGE` (Hư hỏng), `ADJUSTMENT` (Điều chỉnh), `SIMULATE_SALE` (Mô phỏng bán), `CONSUME` (Tiêu hao/dùng nội bộ), `WASTE` (Hao hụt), `RETURN` (Nhận lại), `RESERVE` (Giữ hàng), `RELEASE` (Giải phóng giữ hàng), `RETURN_OUT` (Trả hàng nhà cung cấp).
- Lý do hao hụt (`WasteReason`): `CUSTOMER_CANCELLED`, `STAFF_ERROR`, `EXPIRED`, `DAMAGED`.

## 7. Tiến trình Agent (`ExecutionStatus` & `ToolCallStatus`)

Nguồn: `packages/database/prisma/schema/system.prisma`.

- `ExecutionStatus`: `RUNNING`, `WAITING_APPROVAL`, `SUCCEEDED`, `FAILED`, `TIMEOUT`, `CANCELLED`.
- `ToolCallStatus`: `PENDING`, `RUNNING`, `SUCCEEDED`, `FAILED`, `BLOCKED_BY_PERMISSION`, `SKIPPED`.
- **Trạng thái chờ duyệt:** `WAITING_APPROVAL` dùng khi phương án cần `ADMIN` xem xét và ra quyết định (`BF-075`, `BF-076`).

## 8. Hộp thư đặt hàng (`PurchaseOrderEmailAccountStatus`)

Nguồn: `packages/database/prisma/schema/system.prisma`.

- Các trạng thái hợp lệ: `UNCONFIGURED`, `ACTIVE`, `INACTIVE`.
- **Actor:** `ADMIN` cấu hình, xác minh, kích hoạt hoặc ngừng kích hoạt (`BF-059`).
