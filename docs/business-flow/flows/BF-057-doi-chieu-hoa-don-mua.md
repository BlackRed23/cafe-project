# BF-057 · Đối chiếu hóa đơn mua

CORE · CRITICAL · VERIFIED_STATIC · Runtime NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Quản trị viên nhập số hóa đơn và các dòng hàng để so với đơn mua và số lượng đã nhận. Nếu có khoản lệch, hệ thống lưu cả số liệu mong đợi theo phép tính và số liệu vừa nhập. Kết quả khớp cũng chưa cấp quyền thanh toán [A–E].

## 1. Mục đích nghiệp vụ

Lưu căn cứ đối chiếu về mặt hàng, lượng, giá, đơn vị và tiền tệ mà không đổi giá đã đặt hoặc cộng kho [D–E].

## 2. Actor và phân quyền

ADMIN mở mục Đối soát mua hàng, chọn đơn mua (PO) và thẻ hóa đơn. API kiểm tra đăng nhập và vai trò ADMIN. Dịch vụ gọi onlyAdmin trước khi xử lý [A,C–D].

## 3. Điều kiện thực hiện

Web cần PO, số hóa đơn, dữ liệu hợp lệ cho từng dòng, đã tích xác nhận và không có thao tác chờ. API yêu cầu UUID, số hóa đơn, chuỗi tiền tệ đúng 3 ký tự và ít nhất một dòng. Không thấy kiểm tra PO phải RECEIVED trong reconcileInvoice [A–D].

## 4. Trigger

submitInvoice tạo requestId và gọi POST /api/purchase-orders/:id/invoices/reconcile. Web dùng tiền tệ của PO, ID dòng, đơn vị và ID nguyên liệu nếu có. API nhận cả ghi chú tùy chọn [A–C].

## 5. Luồng chính

1. Web đi qua mọi dòng PO, điền sẵn lượng đã nhận, đơn giá PO và tích của hai giá trị. Người dùng sửa lượng, đơn giá và thành tiền [A].

2. Máy chủ đọc lại PO trong giao dịch, tra yêu cầu cũ, so tiền tệ, số dòng rồi đối chiếu theo ID dòng [D–F].

3. Lưu dữ liệu hóa đơn và danh sách chênh lệch. Web hiển thị kết quả và tải lại chứng từ [B,E].

## 6. Luồng thay thế

Nếu thiếu dòng nhưng các dòng gửi đều thuộc PO, API có thể lưu DISPUTED do lệch số dòng. Nếu số lượng đã nhận là 0, giá trị web điền mặc định chưa qua kiểm tra số nguyên dương. Không thấy điều kiện bắt buộc mọi dòng đã nhận đủ trước khi đối chiếu [A,C–E].

## 7. Luồng ngoại lệ

Không thấy PO trả 404. Lặp ID dòng hoặc dùng dòng ngoài PO trả 409, không lưu kết quả đối chiếu mới. Khác tiền tệ hoặc giá hợp lệ nhưng khác PO là chênh lệch được ghi, không phải lỗi kiểm tra đầu vào [C–F].

## 8. Quy tắc nghiệp vụ và validation

Lượng hóa đơn phải nguyên dương, đơn giá và thành tiền hữu hạn không âm. So theo chuỗi đối với lượng đã nhận trên dòng PO, đơn vị mua, giá PO và ID nguyên liệu hoặc null. Thành tiền đối chiếu = lượng do người dùng nhập × đơn giá PO, làm tròn 2 số lẻ. Lượng nhập và đơn giá nhập còn được so riêng. Vì vậy dòng có thể lệch lượng nhưng khớp thành tiền theo công thức này [C–E].

## 9. Dữ liệu đọc và ghi

Đọc PurchaseOrder, PurchaseOrderItem và PurchaseInvoiceReconciliation cũ. Ghi requestId, PO, số hóa đơn, tiền tệ, JSON dòng, danh sách differences, trạng thái, người thao tác và ghi chú. Không thấy lấy số hóa đơn từ GoodsReceipt làm khóa đối chiếu hoặc ghi thay đổi lượng nhận, giá vốn, tồn và tiền đã trả [D–F].

## 10. Trạng thái trước và sau

Không có khác biệt → MATCHED. Có ít nhất một khác biệt → DISPUTED. Trạng thái này thuộc bản đối chiếu. Cả hai nhánh trả financialApproval = NOT_GRANTED. Không chuyển trạng thái PO hoặc PR trong hàm này [D–E].

## 11. Transaction và rollback

Dùng orderTransaction như [BF-050](BF-050-soan-va-gui-don-mua.md) mục 11. Khóa PR trực tiếp rồi PO, đọc và ghi kết quả trong một giao dịch. Ngoại lệ trước commit hủy thao tác, khác biệt hợp lệ vẫn được lưu [D–F].

## 12. Concurrency, retry và idempotency

Tra requestId duy nhất. So PO, người dùng, số hóa đơn, tiền tệ và JSON.stringify của các dòng, không so note. Khớp trả bản cũ kèm replayed, không tính lại theo lượng nhận mới. Khác trả 409. Chưa thấy ràng buộc duy nhất theo số hóa đơn trong model. Web giữ yêu cầu khi mất phản hồi, lỗi 5xx hoặc 408 và có thể tìm mã trong danh sách hóa đơn trước khi thử lại cùng nội dung [B,D,F].

## 13. Kết quả nghiệp vụ

HTTP 201 trả reconciliation, replayed và financialApproval. Web phân biệt thông báo có chênh lệch với kết quả đối chiếu thông thường. Không có bước chuyển tiền trong đường xử lý [B–E].

## 14. Quan hệ với nghiệp vụ khác

[BF-049](BF-049-lap-don-mua-cho-nha-cung-cap.md) tạo dòng và giá PO. [BF-054](BF-054-nhan-hang-mua.md) cập nhật quantityReceived. [BF-058](BF-058-ghi-thanh-toan-va-dong-yeu-cau-mua.md) ghi tiền trên PR theo receivedAmount. Không thấy markPaid yêu cầu MATCHED. Chính sách mong đợi khi hóa đơn còn chênh chưa xác minh [D–G].

## 15. Bằng chứng mã nguồn

- [A] `apps/web/src/pages/admin/AdminPurchaseRequestsPage.tsx:37-48 — AdminPurchaseRequestsPage()`, `apps/web/src/pages/admin/AdminPurchasingWorkspace.tsx:16-16 — positiveInt()`, `apps/web/src/pages/admin/AdminPurchasingWorkspace.tsx:309-322 — submitInvoice()`, `apps/web/src/pages/admin/AdminPurchasingWorkspace.tsx:337-352 — AdminPurchasingWorkspace()`, `apps/web/src/pages/admin/AdminPurchasingWorkspace.tsx:424-430 — AdminPurchasingWorkspace()`
- [B] `apps/web/src/pages/admin/AdminPurchasingWorkspace.tsx:185-211 — loadOrder()`, `apps/web/src/pages/admin/AdminPurchasingWorkspace.tsx:219-254 — execute(), run()`, `apps/web/src/pages/admin/AdminPurchasingWorkspace.tsx:329-331 — AdminPurchasingWorkspace()`
- [C] `apps/web/src/api/purchasing.api.ts:31-32 — invoice()`, `apps/api/src/index.ts:73-73 — app.use()`, `apps/api/src/modules/purchase/purchase.route.ts:24-25 — requireRole()`, `apps/api/src/modules/purchase/purchase.route.ts:105-108 — purchaseOrderRoutes.post()`, `apps/api/src/modules/purchase/purchase-order.validator.ts:3-5 — qty, nonempty`, `apps/api/src/modules/purchase/purchase-order.validator.ts:91-100 — poInvoiceSchema`
- [D] `apps/api/src/modules/purchase/purchase-order.service.ts:1492-1522 — reconcileInvoice()`
- [E] `apps/api/src/modules/purchase/purchase-order.service.ts:1523-1536 — reconcileInvoice()`
- [F] `apps/api/src/modules/purchase/purchase-order.service.ts:20-46 — onlyAdmin(), detail()`, `apps/api/src/modules/purchase/purchase-order.service.ts:220-227 — orderTransaction()`, `packages/database/prisma/schema/purchase.prisma:265-279 — PurchaseInvoiceReconciliation`
- [G] `apps/api/src/modules/purchase/purchase.repository.ts:395-406 — receive()`, `apps/api/src/modules/purchase/purchase.service.ts:816-827 — markPaid()`

## 16. Sơ đồ nghiệp vụ

```mermaid
flowchart TD
A[ADMIN nhập hóa đơn và xác nhận] --> B[Khóa chứng từ và tra UUID]
B -->|Khớp yêu cầu đã lưu| C[Trả bản cũ]
B -->|Xung đột| D[Từ chối]
B -->|Mới| E{Dòng thuộc PO và không lặp}
E -->|Không| D
E -->|Có| F{Có chênh lệch}
F -->|Có| G[Lưu DISPUTED]
F -->|Không| H[Lưu MATCHED]
G --> I[Trả kết quả, chưa cấp quyền thanh toán]
H --> I
```
