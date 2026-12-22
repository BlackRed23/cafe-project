# 04 — Quy tắc nghiệp vụ đã xác minh tĩnh

Tài liệu chỉ ghi nhận các quy tắc có **bằng chứng trực tiếp trong mã nguồn** (kiểm chứng tĩnh). Các điểm còn mơ hồ hoặc nghi vấn chưa đủ kết luận được tách riêng ở phần cuối và không đưa vào danh sách quy tắc đã xác minh.

## 1. Tài khoản, phiên và phân quyền

| Mã | Quy tắc nghiệp vụ | Điều kiện và ngoại lệ | Phạm vi / Flow ID | Bằng chứng |
|---|---|---|---|---|
| BR-01 | Tài khoản đăng ký mới mặc định có vai trò `CUSTOMER`. | Enum `UserRole` chỉ gồm `ADMIN`, `STAFF`, `CUSTOMER`. | BF-001, BF-002, BF-007 | `packages/database/prisma/schema/user.prisma:1-18` |
| BR-02 | Giao diện và API kiểm tra quyền độc lập theo từng route. | `AdminRoute` cho phép `ADMIN`/`STAFF`; `AdminOnlyRoute` chỉ cho phép `ADMIN`; API kiểm qua `verifyAuthToken()` và `roleMiddleware()`/`requireRole()`. | Toàn bộ `/admin/*` và `/api/*` | `apps/api/src/modules/auth/auth.middleware.ts:39-79`, `apps/web/src/routes/AdminOnlyRoute.tsx:23-32` |
| BR-03 | Đăng xuất chủ động hoặc phát hiện phiên không hợp lệ sẽ xóa dữ liệu phiên tại trình duyệt. | Chưa xác minh thu hồi JWT còn lưu ngoài trình duyệt phía máy chủ. | BF-003, BF-082 | `apps/web/src/contexts/AuthProvider.tsx:24-31`, `58-76` |

## 2. Bán hàng, giữ hàng và thanh toán

| Mã | Quy tắc nghiệp vụ | Điều kiện và ngoại lệ | Phạm vi / Flow ID | Bằng chứng |
|---|---|---|---|---|
| BR-04 | Hai kênh tạo đơn (khách đặt và nhân sự lập tại quán) dùng chung cơ chế giữ hàng (`RESERVE`). | Khi đơn chuyển sang chuẩn bị, phần hàng đã giữ được tiêu hao (`CONSUME`); khi hủy hợp lệ sẽ giải phóng (`RELEASE`). | BF-010, BF-079, BF-081 | `apps/api/src/modules/order/order.repository.ts:809-880`, `1014-1018`, `1130-1132` |
| BR-05 | Nhân sự lập đơn tại quán giữ mã yêu cầu để tra lại khi mất phản hồi trước khi gửi lại. | Giúp tránh tạo trùng đơn khi kết quả gửi trước chưa rõ. Không áp dụng khẳng định tương đương cho checkout của khách không có mã yêu cầu. | BF-079, BF-080 | `apps/web/src/features/sales/salesFeedback.ts:90-113` |
| BR-06 | Đơn đã hủy (`CANCELLED`) không được tạo liên kết thanh toán mới hoặc xác nhận thu tiền mặt. | Ngoại lệ: callback VNPay (IPN) về muộn sau khi hủy vẫn có thể ghi nhận khoản đã thu kèm dấu hiệu cần hoàn (`REFUND_REQUIRED`). | BF-014, BF-015, BF-016, BF-083 | `apps/api/src/modules/payment/payment.service.ts:213-228`, `apps/api/src/modules/order/order.service.ts:298-310`, `apps/api/src/modules/payment/payment.repository.ts:351-382` |
| BR-07 | Hủy đơn có khoản đã thu chỉ đánh dấu cần hoàn và đóng lần thanh toán đang chờ, không tự động chuyển tiền hoàn. | Việc hoàn tiền phải thực hiện riêng ở nghiệp vụ hoàn tiền (`BF-018`). | BF-012, BF-013, BF-018, BF-083 | `apps/api/src/modules/order/order.repository.ts:1101-1122` |
| BR-08 | Callback VNPay (IPN) tại `GET /api/payments/webhook/vnpay-ipn` phải qua bước kiểm tra chữ ký, số tiền và kết quả đã ghi trước đó. | Tránh ghi nhận trùng hoặc sai số tiền khi cổng gửi lặp (`DUPLICATE_PAYMENT_OTHER_ATTEMPT` trả `RspCode: '02'`; `PAID_AFTER_CANCEL` và nhánh thất bại trả `RspCode: '00'`). Đã hiệu chỉnh URI theo `payment.route.ts:30` (`NEW-02`). | BF-016 | `apps/api/src/modules/payment/payment.route.ts:30`, `apps/api/src/modules/payment/payment.service.ts:285-438` |
| BR-09 | Tác vụ nền hết hạn thanh toán chỉ đóng giao dịch trực tuyến chưa gửi tới cổng; việc hủy đơn quá hạn là bước xét riêng khi bật tùy chọn. | Không mặc định mọi giao dịch hết hạn đều hủy đơn ngay. | BF-019 | `apps/api/src/modules/cron/cron.service.ts:60-69` |

## 3. Kho, lô hàng và kiểm kê

| Mã | Quy tắc nghiệp vụ | Điều kiện và ngoại lệ | Phạm vi / Flow ID | Bằng chứng |
|---|---|---|---|---|
| BR-10 | Lô nguyên liệu không bị xóa vật lý qua API; thay vào đó hệ thống chuyển trạng thái chất lượng (cách ly/thu hồi) và giữ lịch sử sự kiện. | Truy xuất lô bao gồm cả lô nguồn và lô nhận lại. | BF-037, BF-038 | `apps/api/src/modules/ingredient/ingredient-lot.service.ts:47-63`, `73-79`, `130-140` |
| BR-11 | Không tạo mới phiên kiểm kê qua đường cũ (API trả `410`); chỉ xử lý các phiên kiểm kê đã tồn tại. | Duyệt kiểm kê có thể phát sự kiện đánh giá lại tồn cho Agent. | BF-039, BF-065 | `apps/api/src/modules/inventory/stocktake.route.ts:23-46`, `apps/api/src/modules/inventory/stocktake.service.ts:267-343` |
| BR-12 | Sản phẩm chờ xóa có thể khôi phục trước khi tác vụ nền xóa hẳn (`purge`). | Tác vụ dọn sản phẩm đến hạn xử lý từng bản ghi và giữ lại bản ghi bị chặn điều kiện. | BF-022, BF-023, BF-024 | `apps/api/src/modules/product/product.service.ts:409-447`, `apps/api/src/modules/cron/cron.service.ts:24-36` |
| BR-13 | Nhập kho, đối chiếu tồn hàng, nhận hàng theo PR và duyệt kiểm kê có thể phát sự kiện sau commit cho Agent đánh giá lại tồn. | Chỉ chạy trên sự kiện đã xác thực sau khi ghi dữ liệu. | BF-030, BF-036, BF-039, BF-054, BF-065 | `apps/api/src/modules/inventory/inventory.service.ts:513-579`, `apps/api/src/modules/purchase/purchase.service.ts:805-805` |

## 4. Mua hàng (PR / PO) và gửi đơn

| Mã | Quy tắc nghiệp vụ | Điều kiện và ngoại lệ | Phạm vi / Flow ID | Bằng chứng |
|---|---|---|---|---|
| BR-14 | Yêu cầu mua (PR) đã tham gia tổng hợp nhu cầu bị hạn chế xóa. | Tránh mất vết các nhu cầu đã gộp. | BF-045, BF-047 | `apps/api/src/modules/purchase/purchase.service.ts:836-841` |
| BR-15 | Gộp nhu cầu ở cấp PR (`BF-047`) tách biệt với gom các PR đã duyệt thành một PO (`BF-049`). | Hai thao tác có khóa chống lặp và kiểm tra dữ liệu đầu vào khác nhau. | BF-047, BF-049 | `apps/api/src/modules/purchase/purchase-order.service.ts:736-752`, `1218-1235` |
| BR-16 | Không hỗ trợ gửi hoặc gửi lại email trực tiếp từ PR; việc gửi email chỉ đi qua PO khi SMTP được bật. | SMTP tiếp nhận thư chưa đồng nghĩa người nhận đã nhận được thư. | BF-050, BF-059 | `apps/api/src/modules/email/email.controller.ts:5-14`, `apps/api/src/modules/purchase/purchase-order.service.ts:647-684` |
| BR-17 | Ghi nhận điều phối thử (`dispatch`) không liên hệ nhà cung cấp bên ngoài. | Trạng thái sau thử có thể chặn gửi email lần đầu trên cùng PO. | BF-051 | `apps/api/src/modules/purchase/purchase-order.service.ts:950-976` |
| BR-18 | Phản hồi đơn mua (xác nhận/từ chối) do `ADMIN` nhập thủ công, không tự xác thực nhà cung cấp. | Khi đang có lần gửi chưa rõ kết quả (`SUBMISSION_RESERVED`), thao tác gửi mới và xác nhận/từ chối bị giới hạn. | BF-050, BF-052 | `apps/api/src/modules/purchase/purchase-order.service.ts:986-1035` |
| BR-19 | Đề nghị sửa đổi khi giao hàng vượt số lượng (`PENDING_POLICY`) chưa phải phê duyệt nhập kho bổ sung. | Chưa xác minh điểm phê duyệt cuối và quyền nhận vượt (`PARTIAL`). | BF-055 | `apps/api/src/modules/purchase/purchase-order.service.ts:1157-1182` |
| BR-20 | Đối chiếu hóa đơn mua tách biệt với ghi nhận thanh toán và đóng yêu cầu mua. | Thanh toán (`markPaid`) và đóng PR (`complete`) là hai thao tác riêng; điều kiện hiện xét trạng thái nhận hàng. | BF-057, BF-058 | `apps/api/src/modules/purchase/purchase.service.ts:816-834`, `apps/api/src/modules/purchase/purchase-order.service.ts:1492-1509` |
| BR-21 | Trả hàng nhà cung cấp chỉ lập bút toán trả hàng vật lý, chưa đồng nghĩa đã tất toán công nợ. | Công nợ cần xử lý riêng ngoài thao tác trả hàng. | BF-056 | `apps/api/src/modules/purchase/purchase-order.service.ts:1425-1448` |

## 5. Agent và đề xuất mua

| Mã | Quy tắc nghiệp vụ | Điều kiện và ngoại lệ | Phạm vi / Flow ID | Bằng chứng |
|---|---|---|---|---|
| BR-22 | Các route nội bộ giữa API và Agent được bảo vệ bởi cơ chế xác thực dịch vụ (`requireProposalService`). | Người dùng cuối không gọi trực tiếp route nội bộ. | BF-065, BF-067, BF-071, BF-073, BF-074 | `apps/api/src/modules/agent/agent.route.ts:56-59`, `84-99` |
| BR-23 | Chuyển khuyến nghị từ nhật ký sang đề xuất mua kiểm tra trạng thái để ngăn chuyển lặp cùng một kết quả. | Lưu ý: đường đã truy vết dừng ở lưu đề xuất V1; chưa xác minh tạo PR và đặt `CONVERTED_TO_PR`. | BF-070 | `apps/agent/src/services/agent.service.ts:2258-2285` |
| BR-24 | Thực thi đề xuất mua kiểm tra phiên bản đã duyệt trước khi tạo PR chờ duyệt. | Không tự động đặt hàng gửi nhà cung cấp (`PO`). | BF-073, BF-074, BF-075, BF-076 | `apps/api/src/modules/agent/purchase-proposal.service.ts:284-338`, `apps/api/src/modules/agent/graph-purchasing-admin.ts:246-305` |

## Đồng bộ Phase 4.2 (61 quy tắc, 41 vấn đề)

- Danh mục đầy đủ 61 quy tắc (`BR-*`) lưu tại `docs/_work/phase4_business_rules.md`; đã hiệu chỉnh `BR-PAY-03` thành `GET /api/payments/webhook/vnpay-ipn` (`NEW-02`) và ghi nhận lỗi tĩnh `NEW-01` ở `BR-PAY-05`.
- Kết quả đối chiếu Phase 4.2 (`docs/_work/phase4_validation.md`) trên 41 mục (`ISS-001`–`ISS-038` + `NEW-01`–`NEW-03`): **`FIX` 6** (`NEW-01`, `ISS-001`, `ISS-002`, `ISS-003`, `ISS-018`, `NEW-02`), **`KEEP` 4** (`ISS-019`, `ISS-021`, `ISS-024`, `ISS-028`), **`DEFER` 31** (chờ chốt nghiệp vụ hoặc runtime). Mã nguồn **chưa được sửa**.

## Các điểm quy tắc chưa đủ bằng chứng để coi là đã xác minh

Các câu hỏi sau được bảo lưu từ `docs/_work/phase3_traceability.md` và **chưa đưa vào danh sách quy tắc đã xác minh**:

- **BR-Q01:** Chính sách phí tại quán (phí vẫn giữ trong tổng tiền đã lưu khi dựng URL thanh toán/thu tiền mặt).
- **BR-Q02:** Tính duy nhất của đơn checkout phía khách không kèm mã yêu cầu và hành vi trả `409` khi thanh toán lại.
- **BR-Q03:** Quy định bắt buộc thu tiền trước khi hoàn tất đơn (`COMPLETED`).
- **BR-Q04:** Quy trình hoàn tiền bên ngoài khi đơn đã `CANCELLED` nhưng callback IPN về muộn.
- **BR-Q05:** Toàn bộ điều kiện cho phép thanh toán lại trực tuyến.
- **BR-Q06:** Thao tác UI chọn topping và chuyển lựa chọn vào đơn.
- **BR-Q07:** Hành vi giỏ hàng khi trình duyệt chặn ghi localStorage hoặc khi vượt tồn.
