# BF-050 · Soạn và gửi đơn mua

CORE · CRITICAL · PARTIAL · Tài liệu hoàn thành · Runtime NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Quản trị viên mở đơn mua, kiểm tra địa chỉ và nội dung thư, sửa nếu cần rồi xác nhận gửi. Hệ thống ghi nhận lần gửi trước khi liên hệ máy chủ thư. Nếu chưa rõ kết quả, màn hình yêu cầu kiểm tra lại. Ngay cả khi máy chủ tiếp nhận, vẫn chưa biết nhà cung cấp đã nhận thư hay đồng ý giao hàng [A–C,H–J].

## 1. Mục đích nghiệp vụ

Gửi nội dung đã xem lại từ đơn mua (PO) đã lập và lưu dấu vết lần gửi. Phiếu yêu cầu mua (PR) chỉ có bản tham khảo ở đường email của PR [D–E,K].

## 2. Actor và phân quyền

ADMIN trên trang chi tiết PR có PO hiện hành. API kiểm tra đăng nhập, quyền ADMIN và dịch vụ kiểm tra lại vai trò. Không có bước tự gửi khi mở bản xem trước [A,D,F,H].

## 3. Điều kiện thực hiện

Muốn sửa cần PO CREATED, chưa có lần điều phối nào, nhà cung cấp ACTIVE chưa xóa, PR trực tiếp APPROVED có người và thời điểm duyệt, cùng nhà cung cấp. Muốn gửi còn cần dòng hàng, địa chỉ hợp lệ không phải địa chỉ mẫu và khớp email nhà cung cấp, đủ điều kiện hàng và kênh gửi [E–G].

## 4. Trigger

Tại /api/purchase-orders/:id, GET email-preview tải thư, PATCH email-recipient lưu chỉnh sửa, POST send-email gửi. Web tải khi mở khung thư, yêu cầu tích xác nhận và canSend, không cho gửi lúc lưu, sửa, đang gửi, bản xem trước cũ hoặc kết quả chưa rõ [A–D].

## 5. Luồng chính

1. Đọc PO và bên liên quan. Khi có bản lưu của lần gửi, dùng địa chỉ, tiêu đề và nội dung đã lưu. Nếu thiếu, dùng dữ liệu còn có, ưu tiên nháp có phiên bản cao nhất rồi mẫu mặc định. LEGACY_PREVIEW không chứng minh nội dung thực gửi [E].

2. Web gửi UUID, previewHash và confirm=true. Máy chủ lập lại bản xem trước, đối chiếu mã băm rồi xác định cấu hình gửi đúng phiên bản [B,D,G–H].

3. Ghi lần gửi, sự kiện và trạng thái chưa rõ. Sau commit mới gọi SMTP. Ghi kết quả trong giao dịch tiếp theo và trả đơn cho web tải lại trạng thái [B,H–J].

## 6. Luồng thay thế

Web yêu cầu tiêu đề và nội dung, xác nhận khi đổi địa chỉ. API cho sửa riêng người nhận hoặc gửi cả tiêu đề và nội dung. Khi địa chỉ khác hồ sơ nhà cung cấp và có thay đổi người nhận hoặc xác nhận đồng bộ, API yêu cầu xác nhận cập nhật liên hệ. Chỉ cập nhật hồ sơ nếu còn hoạt động và email, thời điểm cập nhật cũ còn khớp. Sửa nội dung tạo phiên bản nháp mới trong sự kiện [C,D,F].

## 7. Luồng ngoại lệ

Không tìm thấy PO trả 404. Địa chỉ thay đổi không hợp lệ hoặc thiếu xác nhận đồng bộ trả 400. Sai phiên bản, thay đổi tài khoản, mã xem trước cũ, tắt kênh hoặc đã có lần gửi SMTP đều có thể chặn gửi mới với 409. Web đánh dấu chưa rõ khi mất phản hồi, lỗi 5xx, 408 hoặc không nhận kết quả tiếp nhận đúng đơn. Không thấy tự gửi lại [B,F–J].

## 8. Quy tắc nghiệp vụ và validation

Mẫu mặc định ghi lượng đặt, đơn vị, quy cách khi khác đơn vị gốc và đơn giá. Tổng bằng tổng lượng đặt nhân đơn giá từng dòng. Sửa nội dung thư chỉ ghi bản nháp, không cập nhật số lượng, giá hay tồn. API giới hạn tiêu đề 250 và nội dung 20.000 ký tự, kiểm tra ký tự điều khiển. Mã xem trước bao gồm PO, thông tin tài khoản, địa chỉ, tiêu đề và nội dung [D–F].

Nguyên liệu dùng kiểm tra liên kết của [BF-046](BF-046-tim-nguon-cho-nhu-cau-mua.md) mục 2. Hàng đóng gói phải còn kinh doanh, khớp kho, đơn vị và hệ số. Lượng đặt nguyên dương an toàn, lượng sau quy đổi đạt tối thiểu, đơn giá dương bằng giá liên kết nhân hệ số [E].

## 9. Dữ liệu đọc và ghi

Đọc PurchaseOrder, dòng, liên kết PR, đối tác, sự kiện, lần điều phối và cấu hình gửi. Khi sửa có thể ghi Supplier.email, PurchaseOrder.recipientEmail và sự kiện sửa. Khi gửi ghi PurchaseDispatchAttempt, PurchaseOrderEvent với bản lưu thư, người gửi, số lần, trạng thái và mã tham chiếu SMTP nếu có [E–J].

## 10. Trạng thái trước và sau

PO CREATED → DISPATCH_UNKNOWN khi ghi SUBMISSION_RESERVED. Chỉ coi là tiếp nhận nếu danh sách accepted chứa địa chỉ đích và rejected rỗng. Khi đó lần gửi thành SMTP_ACCEPTED và PO chỉ chuyển SMTP_SUBMITTED nếu vẫn DISPATCH_UNKNOWN. Trường hợp khác, kể cả ngoại lệ SMTP, ghi UNKNOWN nếu giao dịch kết quả thành công. Không chuyển PR sang SENT ở đây [H–J].

## 11. Transaction và rollback

GET dùng RepeatableRead. Ghi qua orderTransaction khóa PR trực tiếp rồi PO, đọc lại chi tiết, giới hạn 20 giây. Ngoại lệ trước commit hủy ghi trong lần đó. Gọi SMTP nằm giữa hai giao dịch, lỗi ghi kết quả không đảo lần giữ chỗ đã commit hoặc thu hồi thư. Gián đoạn có thể để lại SUBMISSION_RESERVED [F,H–J,L].

## 12. Concurrency, retry và idempotency

recipientRevision ràng buộc PO, người nhận, hồ sơ đối tác và nháp. Gửi kiểm tra cờ bật trước khi tra UUID. Cùng PO, chế độ SMTP, người và mã băm nội dung thì trả lần trước, không gọi lại SMTP. Mã xung đột trả 409. Schema đặt duy nhất requestId và cặp PO với số lần gửi. UUID mới vẫn chịu điều kiện không có lần gửi trước [D–F,H,L].

## 13. Kết quả nghiệp vụ

**Đã xác minh tĩnh.** Các đường PO trả 200 khi thành công ở mức xử lý. Kết quả gửi có thể là SMTP_ACCEPTED_NOT_DELIVERY_VERIFIED hoặc SUBMISSION_UNKNOWN. Cờ PURCHASE_ORDER_SMTP_ENABLED phải bằng YES. Có kiểm tra tài khoản hoạt động, phiên bản và điều kiện gửi. Nếu từng có tài khoản động nhưng không còn tài khoản hoạt động thì kênh bị chặn. Nhánh cấu hình cũ còn kiểm tra email cửa hàng và cấu hình SMTP [D–J].

**Chưa xác minh · PARTIAL.** [Phase 2, U02 và U08](../../_work/phase2_flow_catalog.md) và [preflight, mục C](../../_work/phase3_preflight.md) chưa có bằng chứng về cờ bật thực tế, tài khoản hiệu lực, kết quả chuyển phát hay điểm gọi khác của router email riêng. Chưa có xác nhận dịch vụ ngoài, dữ liệu và schema đang chạy hoặc rà soát độc lập. Không kiểm tra môi trường hay gửi thử trong lượt này [G,J,K].

## 14. Quan hệ với nghiệp vụ khác

[BF-045](BF-045-lap-va-quan-ly-yeu-cau-mua.md) và [BF-047](BF-047-gop-nhu-cau-mua.md) tạo nguồn cho [BF-048](BF-048-xet-duyet-yeu-cau-mua.md) và [BF-049](BF-049-lap-don-mua-cho-nha-cung-cap.md). Với PO gom, bước kiểm tra thư đọc PR mà đầu đơn trỏ tới [E]. BF-059 liên quan tài khoản gửi. [BF-052](BF-052-ghi-nhan-phan-hoi-don-mua.md) ghi phản hồi riêng.

Trên router PR, xem trước chỉ cho APPROVED hoặc SENT. Gửi và gửi lại đều trả 409. markSent chỉ trả phiếu đã SENT có emailSentAt, không tạo bằng chứng. Router email riêng khai báo ba đường tương tự, chưa xác minh điểm gọi khác [K].

## 15. Bằng chứng mã nguồn

- [A] `apps/web/src/pages/admin/AdminPurchaseRequestDetailPage.tsx:138-156 — updatePoEmailStatus(), fetchPR()`, `apps/web/src/pages/admin/AdminPurchaseRequestDetailPage.tsx:937-938 — LegacyAdminPurchaseRequestDetailPage()`, `apps/web/src/pages/admin/AdminPurchaseRequestDetailPage.tsx:1495-1541 — PurchaseOrderEmailPanel(), load()`
- [B] `apps/web/src/pages/admin/AdminPurchaseRequestDetailPage.tsx:1542-1576 — send()`, `apps/web/src/pages/admin/AdminPurchaseRequestDetailPage.tsx:1704-1713 — PurchaseOrderEmailPanel()`
- [C] `apps/web/src/pages/admin/AdminPurchaseRequestDetailPage.tsx:1579-1617 — saveRecipient()`, `apps/web/src/api/purchasing.api.ts:9-14 — getEmailPreview(), updateEmailRecipient(), sendEmail()`
- [D] `apps/api/src/index.ts:72-73 — app.use()`, `apps/api/src/modules/purchase/purchase.route.ts:24-25 — requireRole()`, `apps/api/src/modules/purchase/purchase.route.ts:44-54 — purchaseOrderRoutes.get(), purchaseOrderRoutes.patch(), purchaseOrderRoutes.post()`, `apps/api/src/modules/purchase/purchase-order.validator.ts:25-47 — poEmailSendSchema, poEmailRecipientSchema`
- [E] `apps/api/src/modules/purchase/purchase-order.service.ts:31-80 — detail(), emailEnabled(), isExampleEmail(), latestEmailDraft(), recipientRevision()`, `apps/api/src/modules/purchase/purchase-order.service.ts:83-144 — orderEmailPreview()`, `apps/api/src/modules/purchase/purchase-order.service.ts:145-215 — orderEmailPreview()`, `apps/api/src/modules/purchase/purchase-order.service.ts:242-266 — eligibleSupplier()`
- [F] `apps/api/src/modules/purchase/purchase-order.service.ts:545-601 — emailPreview(), updateEmailRecipient()`
- [G] `apps/api/src/modules/email/email.service.ts:218-352 — resolvePurchaseOrderSender()`, `apps/api/src/modules/email/email.service.ts:354-420 — resolveDispatchTransport()`
- [H] `apps/api/src/modules/purchase/purchase-order.service.ts:607-652 — sendEmail()`
- [I] `apps/api/src/modules/purchase/purchase-order.service.ts:653-674 — sendEmail(), sendMail()`
- [J] `apps/api/src/modules/purchase/purchase-order.service.ts:675-687 — sendEmail()`
- [K] `apps/api/src/modules/purchase/purchase.route.ts:160-169 — router.patch(), router.post()`, `apps/api/src/modules/purchase/purchase.service.ts:703-709 — markSent()`, `apps/api/src/modules/email/email.controller.ts:5-14 — getEmailPreview(), sendEmail()`, `apps/api/src/modules/email/email.service.ts:445-457 — getPreview()`, `apps/api/src/modules/email/email.route.ts:6-13 — router.get(), router.post()`
- [L] `apps/api/src/modules/purchase/purchase-order.service.ts:20-30 — onlyAdmin(), lockRequest(), lockOrder()`, `apps/api/src/modules/purchase/purchase-order.service.ts:220-240 — orderTransaction(), event()`, `packages/database/prisma/schema/purchase.prisma:283-296 — PurchaseDispatchAttempt`

## 16. Sơ đồ nghiệp vụ

```mermaid
flowchart TD
A[ADMIN mở PO] --> B[Xem trước]
B -->|Sửa và lưu khi đủ điều kiện| B
B --> C{Xác nhận gửi và bật SMTP}
C -->|Không| D[Không gửi]
C -->|Có| E{Kiểm tra UUID}
E -->|Khớp lần cũ| F[Trả kết quả cũ]
E -->|Xung đột| D
E -->|Mới| G{Đủ điều kiện và khớp bản xem trước}
G -->|Không| D
G -->|Có| H[Commit lần gửi và DISPATCH_UNKNOWN]
H --> I{SMTP tiếp nhận đúng địa chỉ}
I -->|Có| J[Ghi SMTP_ACCEPTED và chuyển PO nếu còn chờ]
I -->|Không rõ| K[Ghi UNKNOWN khi lưu được kết quả]
```
