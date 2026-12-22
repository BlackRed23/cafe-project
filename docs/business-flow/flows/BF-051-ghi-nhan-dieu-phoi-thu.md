# BF-051 · Ghi nhận điều phối thử

SUPPORTING · IMPORTANT · VERIFIED_STATIC · Runtime NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Quản trị viên ghi một lần gửi thử hoặc đánh dấu chưa rõ kết quả trên đơn mua. Không có thư được gửi cho nhà cung cấp qua thao tác này. Lịch sử và trạng thái của chính đơn mua vẫn thay đổi. [A–D]

## 1. Mục đích, actor và trigger

ADMIN gọi E142 POST /api/purchase-orders/:id/dispatch để ghi tình huống thử. API-only theo [danh mục](../../_work/phase2_flow_catalog.md), chưa xác nhận giao diện gọi. IMPORTANT vì kết quả thử ảnh hưởng các bước gửi và xác nhận đơn sau đó. [A,D,F]

## 2. Điều kiện thực hiện

Cần có đơn mua (PO) gắn yêu cầu mua (PR), xem [BF-049](BF-049-lap-don-mua-cho-nha-cung-cap.md). Với lệnh mới, PO phải ở CREATED, SANDBOX_SENT hoặc DISPATCH_UNKNOWN. Chặn khi có dòng thiếu ingredientId hoặc đã có lần SMTP. Từ DISPATCH_UNKNOWN không được ghi UNKNOWN mới, vẫn có nhánh SANDBOX nếu đạt điều kiện khác. [C,D]

## 3. Các bước xử lý

1. Xác thực, kiểm ADMIN và dữ liệu, gọi dispatch với ID đơn, thân lệnh và người dùng từ phiên. Trong transaction, lấy PR liên quan, khóa PR rồi PO bằng FOR UPDATE, đọc chi tiết và tra requestId. [A–D]

2. Nếu là lệnh mới và có previewHash, dựng lại nội dung từ PO rồi so mã băm. Tính số lần bằng số bản ghi trước cộng một. Tạo dispatchIdentity từ PO, nhà cung cấp, email nhận và các dòng gồm ID, lượng, giá. [D,F]

3. Ghi lần thử, sự kiện DISPATCH và trạng thái PO trong cùng transaction. Đọc lại chi tiết, trả HTTP 200 với order, replayed và externalDelivery bằng NOT_VERIFIED. [A,C,D]

## 4. Quy tắc và phân quyền

Route và service đều kiểm ADMIN. Schema strict chỉ nhận requestId UUID, mode SANDBOX hoặc UNKNOWN, reason sau trim dài 1–1.000 và previewHash tùy chọn gồm 64 ký tự hex thường. Không truyền hash thì không thực hiện bước so bản xem trước. Hash khớp cũng không phải xác nhận SMTP. [A,B,D,F]

Nếu đã có lần thử cùng requestId, đối chiếu PO, mode, người thực hiện và băm payload trong sự kiện. Trùng khớp trả chi tiết hiện tại với replayed=true trước khi kiểm trạng thái cho lệnh mới. Khác trả 409. Không tự suy ra mọi xung đột đồng thời có cùng mã HTTP. [C–E]

## 5. Dữ liệu và kết quả

PurchaseDispatchAttempt lưu người yêu cầu, số lần, nhận diện và địa chỉ nhận chụp từ PO. SANDBOX ghi SANDBOX_ACCEPTED, mã no-network và PO chuyển SANDBOX_SENT. UNKNOWN ghi UNKNOWN, mã tham chiếu null và PO chuyển DISPATCH_UNKNOWN. Sự kiện lưu lý do, adapter NO_NETWORK_TEST_ONLY, địa chỉ thử sandbox.invalid và realSupplierContacted=false. Chưa thấy ghi tồn hoặc gọi vận chuyển email trong dispatch. [C,D]

Schema đặt requestId duy nhất ở từng bảng lần gửi và sự kiện, cặp PO và số lần cũng duy nhất. Transaction timeout 20 giây. Nếu ghi sự kiện hoặc cập nhật PO ném lỗi, các ghi trong transaction cùng bị hủy. Khóa theo PO không thay thế ràng buộc duy nhất giữa các PO. [C–E]

## 6. Ngoại lệ quan trọng

Dữ liệu không đạt schema trả 400, sai quyền 403, không tìm thấy PO hoặc PR khi khóa trả 404. Vi phạm điều kiện trạng thái, đã có SMTP, sai previewHash hoặc dùng lại mã khác nội dung trả 409. [A–D]

**Giới hạn cần xác nhận.** Sau lần thử, PO không còn CREATED nên nhánh gửi mới của [BF-050](BF-050-soan-va-gui-don-mua.md) bị chặn. [BF-052](BF-052-ghi-nhan-phan-hoi-don-mua.md) cũng không thể dùng riêng lần thử làm bằng chứng xác nhận vì confirm đòi SMTP_SUBMITTED và lần SMTP_ACCEPTED. Nếu PO chỉ dùng thử, chưa có căn cứ phải sửa. Nếu cần gửi thật trên cùng PO thì quy trình hiện tại có thể bị dừng ở bước gửi. Trước mắt dùng PO dành riêng cho thử và xác nhận nhu cầu dùng lại trước khi cân nhắc thay đổi. Chưa xác minh có PO vận hành gặp tình huống này. [D,F]

## 7. Bằng chứng mã nguồn

- [A] `apps/api/src/index.ts:73-73 — app.use()`, `apps/api/src/modules/purchase/purchase.route.ts:25-25 — requireRole()`, `apps/api/src/modules/purchase/purchase.route.ts:60-63 — purchaseOrderRoutes.post(), dispatch()`, `apps/api/src/common/validate.ts:5-15 — validateBody()`
- [B] `apps/api/src/modules/purchase/purchase-order.validator.ts:3-4 — uuid, nonempty`, `apps/api/src/modules/purchase/purchase-order.validator.ts:19-24 — poDispatchSchema`
- [C] `apps/api/src/modules/purchase/purchase-order.service.ts:19-30 — hash(), onlyAdmin(), lockRequest(), lockOrder()`, `apps/api/src/modules/purchase/purchase-order.service.ts:45-46 — detail()`, `apps/api/src/modules/purchase/purchase-order.service.ts:220-240 — orderTransaction(), event()`
- [D] `apps/api/src/modules/purchase/purchase-order.service.ts:939-983 — dispatch()`
- [E] `packages/database/prisma/schema/purchase.prisma:214-218 — PurchaseOrderEvent`, `packages/database/prisma/schema/purchase.prisma:283-296 — PurchaseDispatchAttempt`
- [F] `apps/api/src/modules/purchase/purchase-order.service.ts:83-145 — orderEmailPreview()`, `apps/api/src/modules/purchase/purchase-order.service.ts:153-161 — orderEmailPreview()`, `apps/api/src/modules/purchase/purchase-order.service.ts:206-214 — orderEmailPreview()`, `apps/api/src/modules/purchase/purchase-order.service.ts:607-623 — sendEmail()`, `apps/api/src/modules/purchase/purchase-order.service.ts:986-1001 — confirm()`
