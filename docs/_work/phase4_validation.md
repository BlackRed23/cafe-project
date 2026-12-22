# Phase 4.2 — Business Rule Validation

[Danh mục 61 quy tắc](phase4_business_rules.md) · [Sổ vấn đề đã cập nhật](phase4_issue_register.md) · [Danh sách ứng viên FIX](phase4_fix_candidates.md) · [Đối chiếu Phase 5](phase5_discrepancies.md) · [Checkpoint](checkpoint.md)

- **Ngày thực hiện**: `2026-12-20`
- **Nguồn đối chiếu**: `phase4_business_rules.md` (61 `BR-*`), `phase4_issue_register.md` (`ISS-001`–`ISS-038`), `phase5_discrepancies.md` (`NEW-01`–`NEW-03`), `phase3_preflight.md` (`U01`–`U08`, 9 `PARTIAL`), `phase3_traceability.md` (`BR-Q01`–`BR-Q07`, `BF-070`), và mã nguồn trực tiếp liên quan.
- **Trạng thái runtime**: **`NOT_RUN`** (chỉ phân tích tĩnh; không sửa source, database, cấu hình hoặc dependency).
- **Quy mô chuẩn**: **61 quy tắc nghiệp vụ** · **41 mục vấn đề** (**38 `ISS`** + **3 `NEW`**) · **9 `PARTIAL`** (`BF-018`, `BF-050`, `BF-055`, `BF-066`, `BF-073`, `BF-074`, `BF-075`, `BF-076`, `BF-078`) · **8 điểm mở `U01`–`U08`** · **7 câu hỏi `BR-Q01`–`BR-Q07`**.

---

## Tóm tắt quyết định Phase 4.2

| Quyết định | Số lượng | Mã vấn đề |
|---|---:|---|
| **FIX** | **6** | `NEW-01`, `ISS-001`, `ISS-002`, `ISS-003`, `NEW-02`, `ISS-018` |
| **KEEP** | **4** | `ISS-019`, `ISS-021`, `ISS-024`, `ISS-028` |
| **DEFER** | **31** | `ISS-004`–`ISS-017`, `ISS-020`, `ISS-022`, `ISS-023`, `ISS-025`–`ISS-027`, `ISS-029`–`ISS-038`, `NEW-03` |
| **Tổng** | **41** | **38 `ISS` + 3 `NEW` (100% có quyết định)** |

| Mức ưu tiên | Số lượng | Mã vấn đề |
|---|---:|---|
| **P0** (Toàn vẹn tài chính, dữ liệu, phân quyền) | **11** | `NEW-01`, `ISS-001`, `ISS-002`, `ISS-004`, `ISS-005`, `ISS-006`, `ISS-007`, `ISS-008`, `ISS-012`, `ISS-014`, `ISS-015` |
| **P1** (Sai lệch hành vi nghiệp vụ & FE/BE/DB) | **10** | `ISS-003`, `ISS-009`, `ISS-010`, `ISS-011`, `ISS-013`, `ISS-017`, `ISS-018`, `ISS-020`, `ISS-022`, `ISS-023` |
| **P2** (Yêu cầu chưa rõ & giới hạn thiết kế) | **10** | `ISS-016`, `ISS-019`, `ISS-021`, `ISS-024`, `ISS-025`, `ISS-026`, `ISS-027`, `ISS-028`, `NEW-02`, `NEW-03` |
| **P3** (Chưa xác minh runtime / caller / môi trường) | **10** | `ISS-029`, `ISS-030`, `ISS-031`, `ISS-032`, `ISS-033`, `ISS-034`, `ISS-035`, `ISS-036`, `ISS-037`, `ISS-038` |

> Ghi chú hiệu chỉnh tham chiếu: `ISS-015` trong Phase 4.1 dẫn `purchase-order.service.ts:1492-1536` (thực chất là `reconcileInvoice`), trong khi `markPaid` và `complete` đều nằm tại `apps/api/src/modules/purchase/purchase.service.ts:816-834`. Số liệu tổng thực tế sau Phase 5 là **41 mục** (38 `ISS` + 3 `NEW`), **P0: 11**, **P1: 10**, **P2: 10**, **P3: 10**.

---

## Đối chiếu nhanh 61 quy tắc nghiệp vụ (`BR-*`)

| Nhóm | Số BR | Đánh giá hợp lệ tĩnh | Vấn đề liên quan |
|---|---:|---|---|
| `BR-AUTH` | 6 | 4 ổn định, 2 có lỗi/điểm mở | `ISS-001` (FIX), `ISS-011`/`ISS-012` (DEFER), `ISS-019` (KEEP) |
| `BR-CAT` | 5 | 3 ổn định, 2 cần kiểm runtime | `ISS-029`/`ISS-030`/`ISS-038` (DEFER) |
| `BR-ORD` | 6 | 2 ổn định, 4 có câu hỏi nghiệp vụ | `ISS-004`–`ISS-007` (DEFER) |
| `BR-PAY` | 6 | 1 sai tài liệu (`NEW-02`), 1 lỗi code (`NEW-01`), 3 câu hỏi/runtime | `NEW-01`/`NEW-02` (FIX), `ISS-007`/`ISS-008`/`ISS-031`/`ISS-038` (DEFER), `ISS-028` (KEEP) |
| `BR-INV` | 6 | 3 ổn định, 3 khác biệt ngưỡng/endpoint | `ISS-020`/`ISS-022`/`ISS-023` (DEFER) |
| `BR-REC` | 3 | 2 ổn định, 1 caller chưa rõ | `ISS-029`/`ISS-037` (DEFER) |
| `BR-COST` | 3 | 2 ổn định, 1 câu hỏi đối chiếu Dashboard | `ISS-010` (DEFER) |
| `BR-SUP` | 3 | 2 ổn định, 1 giới hạn thiết kế chấp nhận | `ISS-024` (KEEP), `ISS-037` (DEFER) |
| `BR-PUR` | 6 | 1 ổn định, 5 câu hỏi/PARTIAL | `ISS-009`/`ISS-013`/`ISS-014`/`ISS-016`/`ISS-032`/`ISS-037` (DEFER) |
| `BR-RCV` | 4 | 1 ổn định, 3 câu hỏi/PARTIAL/giới hạn | `ISS-014`/`ISS-015`/`ISS-026`/`ISS-033` (DEFER) |
| `BR-AGT` | 6 | 1 lệch tên/hành vi, 5 PARTIAL/câu hỏi | `ISS-018` (FIX tài liệu/phản hồi), `ISS-017`/`ISS-027`/`ISS-034`–`ISS-036` (DEFER), `ISS-028` (KEEP) |
| `BR-NTF` | 3 | 1 lỗi lọc thông báo, 1 giới hạn chấp nhận, 1 runtime | `ISS-003` (FIX), `ISS-021` (KEEP), `ISS-010`/`ISS-020`/`ISS-038` (DEFER) |
| `BR-EX` | 4 | 2 ổn định, 1 thiếu idempotency, 1 tham chiếu chéo | `ISS-002` (FIX), `ISS-012` (DEFER) |

---

## Phần A — P0: Toàn vẹn tài chính, dữ liệu và phân quyền (11 mục)

### `NEW-01` — `BF-018` (`BR-PAY-05`, `PARTIAL`) — **`FIX`**
1. **Hiện tượng**: Đã xác minh tĩnh tại `apps/api/src/modules/payment/payment-refund.service.ts:25-43`. Khi `!payment.providerTxnId || !payment.merchantRef || payment.method === PaymentMethod.CASH`, hàm ném `HttpError(409)` bên trong `try { ... } catch (error)`. Khối `catch` bắt luôn lỗi 409 này, gọi `paymentRefundRepository.markTransportUnknown(refund.id, error)` và ném `502 REFUND_OUTCOME_UNKNOWN`.
2. **Nguyên nhân gốc**: Kiểm tra tiền điều kiện nghiệp vụ (không có liên quan transport mạng) bị đặt sai phạm vi `try/catch` dùng riêng cho lời gọi cổng thanh toán (`submitProviderRefund`).
3. **Đối chiếu yêu cầu nghiệp vụ**: `BR-PAY-05` yêu cầu tách biệt lỗi tiền điều kiện (chưa gửi ra cổng, không cần đối soát provider) với lỗi truyền thông không rõ kết quả (`UNKNOWN`).
4. **Phản biện giả định**: Không có kịch bản hợp lệ nào muốn biến lỗi cấu hình/dữ liệu `CASH` thành trạng thái `UNKNOWN` phải chờ đối soát provider.
5. **Có thực sự cần sửa không**: **Có**. Đây là lỗi logic tĩnh rõ ràng, không cần runtime để chứng minh.
6. **Hậu quả nếu không sửa**: Bản ghi refund tiền mặt hoặc thiếu mã giao dịch bị ghi sai thành `UNKNOWN`, kẹt quy trình đối soát/hoàn tiền và trả sai mã HTTP 502 thay vì 409.
7. **So sánh phương án**: (A) Di chuyển câu kiểm tra 409 ra trước `try` (thay đổi tối thiểu, đúng gốc); (B) Thêm `if (error instanceof HttpError)` trong `catch` (vẫn có nguy cơ nuốt lỗi nội bộ sau này).
8. **Phương án chọn**: **Phương án A** — kiểm tra tiền điều kiện trước `try` (hoặc trước khi gọi `beginDispatch` nếu muốn giữ refund ở trạng thái gốc).
9. **Phạm vi tệp có thể cần sửa**: `apps/api/src/modules/payment/payment-refund.service.ts`.
10. **Tiêu chí nghiệm thu**: Gọi `executePaymentRefund` với payment `CASH` hoặc thiếu `providerTxnId`/`merchantRef` trả HTTP `409`, không gọi `markTransportUnknown`, không đổi trạng thái refund sang `UNKNOWN`.

### `ISS-001` — `BF-006` (`BR-AUTH-05`) — **`FIX`**
1. **Hiện tượng**: Đã xác minh tĩnh tại `apps/api/src/modules/auth/auth.service.ts:127-140`. Dòng 135 kiểm `if (input.currentPassword === input.newPassword)` trên chuỗi thô chưa `trim`, nhưng dòng 139 băm `trimmedNew = input.newPassword.trim()`.
2. **Nguyên nhân gốc**: Không đồng nhất biến đầu vào giữa bước so sánh khác mật khẩu cũ và bước băm lưu DB.
3. **Đối chiếu yêu cầu nghiệp vụ**: `BR-AUTH-05` yêu cầu mật khẩu mới phải khác mật khẩu hiện tại.
4. **Phản biện giả định**: UI web đã `trim` trước khi gửi nên người dùng trình duyệt ít gặp, nhưng API công khai vẫn cho phép client gọi thẳng gửi `" Password1! "` khi mật khẩu hiện tại là `"Password1!"`.
5. **Có thực sự cần sửa không**: **Có**. Lỗi tĩnh chắc chắn 100%, sửa 1 dòng, rủi ro hồi quy bằng 0.
6. **Hậu quả nếu không sửa**: Client gửi chuỗi chỉ khác khoảng trắng hai đầu nhận HTTP 200 thành công và bị xóa `resetToken` dù mật khẩu hiệu lực không thay đổi.
7. **So sánh phương án**: (A) Đổi sang `if (input.currentPassword === trimmedNew)` (tối thiểu, chính xác); (B) `await bcrypt.compare(trimmedNew, user.password)` (tương đương nhưng tốn thêm 1 lần bcrypt không cần thiết vì đã xác thực `currentPassword` ở dòng 121).
8. **Phương án chọn**: **Phương án A** (`input.currentPassword === trimmedNew`, hoặc an toàn hơn là `input.currentPassword.trim() === trimmedNew` tùy chuẩn khoảng trắng — khuyến nghị so trực tiếp với `bcrypt.compare(trimmedNew, user.password)` chỉ nếu mật khẩu cũ có thể chứa khoảng trắng đầu/cuối; thực tế dòng 135 đang so plain string nên `input.currentPassword === trimmedNew` nhất quán nhất).
9. **Phạm vi tệp có thể cần sửa**: `apps/api/src/modules/auth/auth.service.ts` (tùy chọn bổ sung schema `validateBody` ở `auth.routes.ts` — xem `ISS-011`).
10. **Tiêu chí nghiệm thu**: Gửi `currentPassword = "Password1!"`, `newPassword = " Password1! "` trả HTTP `400` và không cập nhật DB.

### `ISS-002` — `BF-040`, `BF-041` (`BR-EX-03`) — **`FIX`**
1. **Hiện tượng**: Đã xác minh tĩnh tại `apps/api/src/modules/simulate-sale/simulate-sale.service.ts:44-63`. Mỗi lần gọi `run()` đều sinh `const scenarioId = randomUUID()` mới mà không nhận `requestId`/idempotency key từ client.
2. **Nguyên nhân gốc**: Thiếu cơ chế khóa chống trùng theo yêu cầu (`requestId`) ở tầng API cho thao tác trừ tồn kho thật (`SIMULATE_SALE`).
3. **Đối chiếu yêu cầu nghiệp vụ**: `BR-EX-03` ghi nhận mô phỏng trừ kho thật trong transaction 60s. Các thao tác trừ kho tương tự như nhập kho (`BF-030`), tạo đơn tại quán (`BF-080`), nhận hàng (`BF-054`) đều có khóa chống trùng.
4. **Phản biện giả định**: UI hiện đã khóa nút và yêu cầu đối soát thủ công, nhưng không bảo vệ được khi mất phản hồi mạng, retry proxy hoặc gọi API trực tiếp.
5. **Có thực sự cần sửa không**: **Có**. Mô phỏng tác động trực tiếp vào tồn kho thật nên rủi ro trừ kép là rủi ro toàn vẹn dữ liệu P0.
6. **Hậu quả nếu không sửa**: Khi request đầu đã commit nhưng client mất kết nối rồi gửi lại, kho thật bị trừ hai lần và tạo 2 `scenarioId` khác nhau.
7. **So sánh phương án**: (A) Hỗ trợ `requestId` tùy chọn (nếu có thì suy ra/kiểm `scenarioId` đã tồn tại và trả kết quả cũ hoặc 409 nếu payload khác); (B) Bắt buộc `requestId` cho mọi client (breaking change nếu có caller cũ); (C) Giữ nguyên chỉ dựa vào khóa UI.
8. **Phương án chọn**: **Phương án A** — bổ sung `requestId` tùy chọn tương thích ngược (giống mẫu `BF-080`).
9. **Phạm vi tệp có thể cần sửa**: `apps/api/src/modules/simulate-sale/simulate-sale.validator.ts`, `simulate-sale.service.ts`, `simulate-sale.repository.ts`, (tùy chọn) `apps/web` gửi `requestId`.
10. **Tiêu chí nghiệm thu**: Hai lệnh `run` cùng `requestId` chỉ trừ tồn kho một lần; payload khác cùng `requestId` trả HTTP `409`.

### `ISS-004` (`BR-Q01`) — `BF-079`, `BF-010`, `BF-014`, `BF-015`, `BF-011` (`BR-ORD-01`) — **`DEFER`**
1. **Hiện tượng**: Đã xác minh tĩnh tại `apps/api/src/modules/order/shipping.service.ts:30-44`. Hàm `detectShippingZone('')` trả `'PROVINCE'`, nên đơn dưới 500.000đ có địa chỉ rỗng bị tính phí `50_000`.
2. **Nguyên nhân gốc**: `shipping.service.ts` không phân biệt kênh đơn tại quán (pickup/dine-in) với đơn giao hàng có địa chỉ không nhận diện được.
3. **Đối chiếu yêu cầu nghiệp vụ**: Chưa có tài liệu chính sách xác nhận đơn tại quán phải miễn phí giao hàng hay giữ phí mặc định.
4. **Phản biện giả định**: Không thể tự sửa `'' -> 0` khi chưa rõ có đơn giao hàng hợp lệ nào để trống địa chỉ không.
5. **Có thực sự cần sửa không**: Cần chủ dự án xác nhận chính sách (`BR-Q01`) trước khi sửa.
6. **Hậu quả nếu không sửa**: Đơn tại quán dưới 500.000đ tiếp tục cộng 50.000đ phí vận chuyển vào tổng đơn và doanh thu.
7. **So sánh phương án**: (A) Thêm cờ `fulfillmentType`/`isInStore` để miễn phí tại quán; (B) Sửa trực tiếp `detectShippingZone` trả 0 khi chuỗi rỗng (rủi ro cho đơn giao thiếu địa chỉ).
8. **Phương án chọn**: **DEFER** chờ chốt `BR-Q01`; khuyến nghị phương án A sau khi chốt.
9. **Phạm vi tệp có thể cần sửa**: `apps/api/src/modules/order/shipping.service.ts`, `order.repository.ts`, `apps/web/src/features/sales/SalesCreateOrder.tsx`.
10. **Tiêu chí nghiệm thu**: Sau khi chốt chính sách, đơn tại quán có phí giao đúng quy định và đơn giao hàng giữ nguyên bảng phí vùng.

### `ISS-005` (`BR-Q02`) — `BF-010`, `BF-079`, `BF-080` (`BR-ORD-01`, `BR-ORD-02`) — **`DEFER`**
1. **Hiện tượng**: Đã xác minh tĩnh tại `apps/api/src/modules/order/order.repository.ts:596-610`. Advisory lock chống trùng chỉ chạy khi có `input.requestId`; trang `/checkout` không gửi `requestId`.
2. **Nguyên nhân gốc**: Cơ chế `requestId` được triển khai cho luồng tạo đơn tại quán (`BF-080`), chưa mở rộng sang kênh khách (`/checkout`).
3. **Đối chiếu yêu cầu nghiệp vụ**: Chưa xác nhận yêu cầu idempotency bắt buộc cho checkout khách hay chỉ tại quầy.
4. **Phản biện giả định**: Chưa có bằng chứng runtime về sự cố trùng đơn trên checkout.
5. **Có thực sự cần sửa không**: Chưa đủ yêu cầu nghiệp vụ bắt buộc để nâng thành `FIX` ngay.
6. **Hậu quả nếu không sửa**: Khi khách double-click hoặc gửi lại sau mất mạng trên `/checkout`, có nguy cơ tạo 2 đơn và giữ tồn kho 2 lần.
7. **So sánh phương án**: (A) Sinh `requestId` tại `CheckoutPage` tương tự `SalesCreateOrder`; (B) Giữ nguyên chỉ bảo vệ tại quầy.
8. **Phương án chọn**: **DEFER** chờ xác nhận phạm vi bảo vệ `BR-Q02`.
9. **Phạm vi tệp có thể cần sửa**: `apps/web/src/pages/CheckoutPage.tsx`.
10. **Tiêu chí nghiệm thu**: Hai lần submit checkout cùng `requestId` trả về cùng 1 đơn hàng.

### `ISS-006` (`BR-Q03`) — `BF-012`, `BF-014` (`BR-ORD-05`) — **`DEFER`**
1. **Hiện tượng**: Đã xác minh tĩnh tại `apps/api/src/modules/order/order.service.ts:327-364`. `updateOrderStatus` cho phép chuyển `COMPLETED` khi chưa kiểm `PAID`, và sự kiện `ORDER_COMPLETED` chỉ bắn khi `!order.stockDeductedAt` (trường này thường đã được gán ở bước chuẩn bị trước đó).
2. **Nguyên nhân gốc**: Tách rời tiến độ phục vụ (`Order.status`) và thu tiền (`Order.paymentStatus`); điều kiện `!order.stockDeductedAt` gắn chặt với logic trừ kho cũ.
3. **Đối chiếu yêu cầu nghiệp vụ**: Chưa rõ có cho phép hoàn tất phục vụ trước khi thu tiền (thu sau tại quầy) hay không, và sự kiện `ORDER_COMPLETED` còn được agent tiêu thụ thế nào.
4. **Phản biện giả định**: Nếu cho phép khách trả sau khi dùng xong, việc chặn `COMPLETED` khi chưa `PAID` sẽ phá luồng vận hành hợp lệ.
5. **Có thực sự cần sửa không**: Chưa đủ xác nhận yêu cầu (`BR-Q03`).
6. **Hậu quả nếu không sửa**: Đơn chưa thu tiền có thể ở trạng thái `COMPLETED`; sự kiện `ORDER_COMPLETED` không phát với đơn đã qua `PREPARING`.
7. **So sánh phương án**: (A) Bắt buộc `PAID` khi `COMPLETED` và phát sự kiện mọi lần vào `COMPLETED`; (B) Giữ tách rời thu/phục vụ nhưng tách điều kiện phát sự kiện khỏi `stockDeductedAt`.
8. **Phương án chọn**: **DEFER** chờ chốt `BR-Q03`.
9. **Phạm vi tệp có thể cần sửa**: `apps/api/src/modules/order/order.service.ts`.
10. **Tiêu chí nghiệm thu**: Hành vi `COMPLETED` và phát `ORDER_COMPLETED` khớp quy định vận hành đã chốt.

### `ISS-007` (`BR-Q04`) — `BF-013`, `BF-083`, `BF-016` (`BR-ORD-06`, `BR-PAY-03`, `BR-PAY-04`) — **`DEFER`**
1. **Hiện tượng**: Đã xác minh tĩnh tại `apps/api/src/modules/order/order-operations.ts:125-129` và `apps/api/src/modules/payment/payment.repository.ts:351-382`. Duyệt hủy sau tiêu hao chỉ cập nhật payment `PAID` thành `REFUND_REQUIRED` (không đóng các payment `INITIATED`/`PENDING`). IPN thành công đến muộn trên đơn `CANCELLED` vẫn ghi `PAID` + `REFUND_REQUIRED` (`PAID_AFTER_CANCEL`).
2. **Nguyên nhân gốc**: Nhánh duyệt hủy (`order-operations.ts`) và nhánh hủy trực tiếp (`order.repository.ts:1100-1128`) dùng hai đoạn code cập nhật payment riêng.
3. **Đối chiếu yêu cầu nghiệp vụ**: Hành vi `PAID_AFTER_CANCEL` là có chủ đích (ghi chú `BUG-3` trong code) để không mất dấu tiền thật đã về; phần chưa rõ là xử lý các payment đang mở khi duyệt hủy sau tiêu hao.
4. **Phản biện giả định**: Không được từ chối IPN thành công đến muộn vì tiền đã bị trừ ở cổng thanh toán; phải ghi nhận `PAID` + `REFUND_REQUIRED`.
5. **Có thực sự cần sửa không**: Phần `PAID_AFTER_CANCEL` nên giữ. Phần đóng payment đang chờ ở `order-operations.ts` cần xác nhận có phát sinh song song được không (`BR-Q04`).
6. **Hậu quả nếu không sửa**: Giao dịch đang chờ của đơn đã hủy sau tiêu hao có thể giữ trạng thái mở cho tới khi cron/IPN xử lý.
7. **So sánh phương án**: (A) Đồng bộ hàm đóng giao dịch chưa hoàn tất giữa `order-operations.ts` và hủy trực tiếp; (B) Giữ nguyên.
8. **Phương án chọn**: **DEFER** chờ xác nhận `BR-Q04`.
9. **Phạm vi tệp có thể cần sửa**: `apps/api/src/modules/order/order-operations.ts`.
10. **Tiêu chí nghiệm thu**: Mọi đường hủy đơn đều xử lý nhất quán các payment `INITIATED`/`PENDING` và giữ nguyên logic `PAID_AFTER_CANCEL`.

### `ISS-008` (`BR-Q05`) — `BF-011`, `BF-015` (`BR-PAY-02`) — **`DEFER`**
1. **Hiện tượng**: Đã xác minh tĩnh tại `apps/api/src/modules/payment/payment.repository.ts:101-138`. API chặn HTTP 409 khi còn `INITIATED`/`PENDING`/`EXPIRED`/`GATEWAY_OUTCOME_UNKNOWN`, trong khi UI `/my-orders` hiển thị nút thanh toán lại theo tập điều kiện khác.
2. **Nguyên nhân gốc**: Quy tắc bảo vệ chống trả trùng nằm hoàn toàn ở backend; UI chưa đồng bộ trạng thái chặn này.
3. **Đối chiếu yêu cầu nghiệp vụ**: Chưa rõ trải nghiệm mong muốn khi giao dịch cũ ở trạng thái `EXPIRED` hoặc `PENDING` (chờ đối soát hay cho phép tạo link mới).
4. **Phản biện giả định**: Cơ chế chặn 409 ở BE đang **an toàn tài chính** (tránh trả trùng), nên lỗi nằm ở UX/hiển thị nút chứ không làm mất tiền.
5. **Có thực sự cần sửa không**: Chưa cấp bách P0 về mất tiền, cần chốt `BR-Q05` về trải nghiệm thử lại.
6. **Hậu quả nếu không sửa**: Khách bấm nút thanh toán lại trên UI nhưng nhận lỗi 409.
7. **So sánh phương án**: (A) Trả cờ `canRetryPayment` từ BE để UI ẩn/khóa nút chính xác; (B) Nhân bản logic kiểm ở FE.
8. **Phương án chọn**: **DEFER** chờ chốt `BR-Q05`; khuyến nghị phương án A.
9. **Phạm vi tệp có thể cần sửa**: `apps/api/src/modules/order/order.dto.ts`, `apps/web/src/pages/MyOrdersPage.tsx`.
10. **Tiêu chí nghiệm thu**: UI chỉ hiện nút thanh toán lại khi `createAttemptSupersedingActive()` cho phép.

### `ISS-012` — `BF-003`, `BF-004`, `BF-006`, `BF-007`, `BF-082` (`BR-AUTH-03`, `BR-AUTH-06`, `BR-EX-01`) — **`DEFER`**
1. **Hiện tượng**: Đăng xuất/đổi mật khẩu/reset mật khẩu dọn phía client hoặc cập nhật DB; chưa thấy blacklist/tokenVersion để thu hồi JWT còn hạn trên thiết bị khác (chỉ có `authMiddleware` đọc lại `User` từ DB).
2. **Nguyên nhân gốc**: Thiết kế JWT stateless tiêu chuẩn không kèm `tokenVersion` hoặc bảng phiên server.
3. **Đối chiếu yêu cầu nghiệp vụ**: Chưa xác nhận yêu cầu bảo mật có bắt buộc thu hồi phiên đa thiết bị tức thời sau đổi/reset mật khẩu hay không.
4. **Phản biện giả định**: Việc `authMiddleware` đọc lại DB đã chặn được tài khoản bị khóa/xóa và cập nhật vai trò ngay lập tức.
5. **Có thực sự cần sửa không**: Cần chốt yêu cầu bảo mật/phạm vi đồ án trước khi thêm migration `tokenVersion`.
6. **Hậu quả nếu không sửa**: JWT cũ còn hạn ở thiết bị khác vẫn dùng được sau khi người dùng đổi mật khẩu ở thiết bị hiện tại.
7. **So sánh phương án**: (A) Thêm `tokenVersion` trên `User` và so sánh trong `authMiddleware`; (B) Giữ JWT stateless hiện tại.
8. **Phương án chọn**: **DEFER** chờ quyết định bảo mật (tránh thay đổi schema DB không cần thiết).
9. **Phạm vi tệp có thể cần sửa**: `packages/database/prisma/schema/user.prisma`, `apps/api/src/modules/auth/auth.service.ts`, `auth.middleware.ts`.
10. **Tiêu chí nghiệm thu**: Token phát hành trước khi đổi/reset mật khẩu bị từ chối HTTP 401.

### `ISS-014` — `BF-046`, `BF-052`, `BF-054` (`BR-PUR-01`, `BR-PUR-06`, `BR-RCV-01`) — **`DEFER`**
1. **Hiện tượng**: Theo `phase3_traceability.md` lượt 5, 7, 8: `BF-046` web có nhánh cho `STAFF` nhưng API chặn `ADMIN`; `BF-052` chi tiết PR giới hạn dòng nguyên liệu khác màn hình quản lý mua; `BF-054` web hạn chế `STAFF` với hàng đóng gói nhưng hàm ghi BE chưa chặn tương tự.
2. **Nguyên nhân gốc**: Ràng buộc vai trò và phạm vi loại hàng (nguyên liệu vs đóng gói) phát triển rời rạc giữa FE và BE.
3. **Đối chiếu yêu cầu nghiệp vụ**: Chưa có ma trận phân quyền chuẩn cuối cùng xác nhận `STAFF` có được nhận hàng đóng gói hay đề nghị tìm nguồn không.
4. **Phản biện giả định**: Cần đối chiếu trực tiếp quyền mong muốn với chủ dự án trước khi nới hoặc siết API.
5. **Có thực sự cần sửa không**: Cần chốt ma trận phân quyền chuẩn trước.
6. **Hậu quả nếu không sửa**: Người dùng thấy nút nhưng bị 403 (`BF-046`), hoặc có thể gọi API vượt hạn chế UI (`BF-054`).
7. **So sánh phương án**: (A) Chuẩn hóa ma trận quyền ở BE làm nguồn chân lý duy nhất và đồng bộ FE; (B) Giữ nguyên.
8. **Phương án chọn**: **DEFER** chờ chốt ma trận phân quyền `STAFF`/`ADMIN` và phạm vi hàng đóng gói.
9. **Phạm vi tệp có thể cần sửa**: `apps/api/src/modules/purchase/purchase-order.service.ts`, `purchase.service.ts`, các trang `AdminPurchase*`.
10. **Tiêu chí nghiệm thu**: FE và BE áp dụng cùng một ma trận vai trò và loại hàng trên cả 3 luồng.

### `ISS-015` — `BF-057`, `BF-058` (`BR-RCV-04`) — **`DEFER`**
1. **Hiện tượng**: Đã xác minh tĩnh tại `apps/api/src/modules/purchase/purchase.service.ts:816-834`. `markPaid` chỉ kiểm PR là `RECEIVED` hoặc `COMPLETED` (không kiểm `MATCHED` từ `reconcileInvoice` ở `purchase-order.service.ts:1492-1536`, và cho ghi lặp ngày/ghi chú). `complete` chỉ kiểm `RECEIVED` (không kiểm `PAID`).
2. **Nguyên nhân gốc**: Ba thao tác đối chiếu hóa đơn, ghi đã trả và đóng PR được thiết kế độc lập (`financialApproval: 'NOT_GRANTED'`).
3. **Đối chiếu yêu cầu nghiệp vụ**: Chưa rõ quy định kế toán có cho phép trả tiền khi hóa đơn `DISPUTED` hoặc đóng PR khi chưa trả tiền không.
4. **Phản biện giả định**: Trong vận hành thực tế có thể đóng PR hàng đã nhận xong trước khi thanh toán công nợ cuối tháng; việc ép thứ tự cứng có thể sai nghiệp vụ.
5. **Có thực sự cần sửa không**: Chưa rõ chính sách kế toán.
6. **Hậu quả nếu không sửa**: Có thể ghi `PAID` trên hóa đơn chưa đối chiếu hoặc ghi đè `paidAt` khi gọi lặp API.
7. **So sánh phương án**: (A) Khóa `markPaid` idempotent (chặn nếu đã `PAID`) và tùy chọn kiểm `MATCHED`; (B) Giữ độc lập 3 bước.
8. **Phương án chọn**: **DEFER** chờ chốt chính sách kế toán phải trả.
9. **Phạm vi tệp có thể cần sửa**: `apps/api/src/modules/purchase/purchase.service.ts`.
10. **Tiêu chí nghiệm thu**: Quy tắc thứ tự đối chiếu → thanh toán → đóng PR khớp chính sách đã duyệt.

---

## Phần B — P1: Sai lệch hành vi nghiệp vụ & FE/BE/DB (10 mục)

### `ISS-003` — `BF-062` (`BR-NTF-02`) — **`FIX`**
1. **Hiện tượng**: Đã xác minh tĩnh tại `apps/web/src/components/admin/NotificationPanel.tsx:86` và `apps/web/src/pages/admin/AdminNotificationsPage.tsx:122`. Cả hai lọc `status === "PENDING" || status === "CONFIRMED"`, nhưng enum DB `packages/database/prisma/schema/order.prisma:1-7` chỉ có `PENDING`, `PROCESSING`, `PREPARING`, `COMPLETED`, `CANCELLED` (không có `CONFIRMED`).
2. **Nguyên nhân gốc**: UI lọc nhầm tên nhãn hiển thị (`displayStatus = 'CONFIRMED'`) thay vì giá trị enum DB/API (`PROCESSING`).
3. **Đối chiếu yêu cầu nghiệp vụ**: `BR-NTF-02` yêu cầu thông báo đơn đang chờ xử lý cho `STAFF`/`ADMIN`.
4. **Phản biện giả định**: Dòng code thậm chí đã viết sẵn tiêu đề `"Đơn hàng đang chờ xử lý"` cho nhánh `else` của `PENDING` — chứng tỏ nhánh thứ hai chắc chắn được viết để hiển thị đơn đã xác nhận (`PROCESSING`), không phải code chết cố ý.
5. **Có thực sự cần sửa không**: **Có**. Lỗi tĩnh rõ ràng, nhánh code hiện tại vĩnh viễn không chạy.
6. **Hậu quả nếu không sửa**: Đơn ở trạng thái `PROCESSING` (đã thanh toán/xác nhận chờ pha chế) không bao giờ hiện trong chuông và trang thông báo.
7. **So sánh phương án**: (A) Đổi `"CONFIRMED"` thành `"PROCESSING"` (và hiển thị nhãn thân thiện); (B) Xóa hẳn nhánh `CONFIRMED`.
8. **Phương án chọn**: **Phương án A**.
9. **Phạm vi tệp có thể cần sửa**: `apps/web/src/components/admin/NotificationPanel.tsx`, `apps/web/src/pages/admin/AdminNotificationsPage.tsx`.
10. **Tiêu chí nghiệm thu**: Đơn có `status = 'PROCESSING'` xuất hiện ở cả `NotificationPanel` và `AdminNotificationsPage`.

### `ISS-009` — `BF-048` (`BR-PUR-03`) — **`DEFER`**
1. **Hiện tượng**: Web có nút hủy cho PR đã duyệt hoặc có dấu hiệu đã gửi, nhưng API `reject` chỉ nhận `PENDING` (`phase3_traceability.md` lượt 6).
2. **Nguyên nhân gốc**: Chênh lệch vòng đời trạng thái giữa nút thao tác UI và guard API.
3. **Đối chiếu yêu cầu nghiệp vụ**: Chưa xác nhận có được hủy PR sau khi đã duyệt không.
4. **Phản biện giả định**: Không thể mở `reject` cho `APPROVED` một cách tùy tiện vì có thể đã có PO liên kết.
5. **Có thực sự cần sửa không**: Chờ chốt quy tắc hủy PR sau duyệt.
6. **Hậu quả nếu không sửa**: Admin bấm hủy PR đã duyệt trên UI gặp lỗi từ API.
7. **So sánh phương án**: (A) Ẩn/khóa nút hủy trên UI khi PR khác `PENDING`; (B) Thêm luồng hủy PR sau duyệt có kiểm PO.
8. **Phương án chọn**: **DEFER** chờ xác nhận quy tắc nghiệp vụ.
9. **Phạm vi tệp có thể cần sửa**: `apps/web/src/pages/admin/AdminPurchaseRequestDetailPage.tsx`, `apps/api/src/modules/purchase/purchase.service.ts`.
10. **Tiêu chí nghiệm thu**: UI chỉ cho phép hủy/từ chối đúng tập trạng thái được backend hỗ trợ.

### `ISS-010` — `BF-061` (`BR-COST-03`, `BR-NTF-03`) — **`DEFER`**
1. **Hiện tượng**: Dashboard có phạm vi giá vốn khác nhau khi có `REMAKE` và tập dòng khác nhau khi danh mục thay đổi (`BF-061` §6 E–I).
2. **Nguyên nhân gốc**: Các tab tài chính và sản phẩm đọc nguồn/bộ lọc khác nhau.
3. **Đối chiếu yêu cầu nghiệp vụ**: Chưa xác minh yêu cầu đối soát khớp tuyệt đối tổng giữa mọi tab.
4. **Phản biện giả định**: `REMAKE` là chi phí vận hành thực tế nên cần chốt nên tính vào giá vốn đơn hay tách thành chi phí hao hụt/chất lượng.
5. **Có thực sự cần sửa không**: Chờ chốt định nghĩa kế toán trên Dashboard.
6. **Hậu quả nếu không sửa**: Tổng số liệu giữa tab tài chính và sản phẩm có thể lệch khi có đơn `REMAKE`.
7. **So sánh phương án**: (A) Thống nhất quy tắc cộng `REMAKE` và snapshot danh mục; (B) Ghi chú rõ phạm vi từng tab.
8. **Phương án chọn**: **DEFER** chờ chốt yêu cầu báo cáo.
9. **Phạm vi tệp có thể cần sửa**: `apps/api/src/modules/dashboard/analytics/*`.
10. **Tiêu chí nghiệm thu**: Công thức `REMAKE` được nhất quán hoặc ghi chú minh bạch trên Dashboard.

### `ISS-011` — `BF-001`, `BF-005`, `BF-006` (`BR-AUTH-01`, `BR-AUTH-04`, `BR-AUTH-05`) — **`DEFER`**
1. **Hiện tượng**: Validation tên/SĐT khác giữa UI và API; sửa hồ sơ gửi cả hai trường có thể ghi đè giá trị mới từ tab khác; `apps/api/src/modules/auth/auth.routes.ts:17-18` thiếu `validateBody` cho `updateProfile` và `changePassword`.
2. **Nguyên nhân gốc**: Hai route `/profile` và `/change-password` tự validate thủ công trong service thay vì middleware Zod.
3. **Đối chiếu yêu cầu nghiệp vụ**: Chưa xác minh chuẩn SĐT và nhu cầu khóa lạc quan cho hồ sơ.
4. **Phản biện giả định**: Lỗi trim mật khẩu chính của `BF-006` đã tách sang `ISS-001` (`FIX`). Phần `ISS-011` còn lại không gây lỗ hổng nghiêm trọng vì service đã kiểm tay.
5. **Có thực sự cần sửa không**: Chờ thống nhất chuẩn validation FE/BE.
6. **Hậu quả nếu không sửa**: Lỗi validation có thể trả thông báo/mã không đồng nhất giữa các form.
7. **So sánh phương án**: (A) Bổ sung `validateBody` chuẩn cho 2 route; (B) Giữ validation trong service.
8. **Phương án chọn**: **DEFER**.
9. **Phạm vi tệp có thể cần sửa**: `apps/api/src/modules/auth/auth.routes.ts`, `auth.validation.ts`.
10. **Tiêu chí nghiệm thu**: Quy tắc tên/SĐT thống nhất giữa FE và BE.

### `ISS-013` — `BF-049`, `BF-050`, `BF-052`, `BF-054` (`BR-PUR-02`, `BR-RCV-01`) — **`DEFER`**
1. **Hiện tượng**: PO gom lưu nhiều nguồn PR trong sự kiện nhưng đầu đơn chỉ trỏ một PR chính; lượng tăng do MOQ/làm tròn chưa đối chiếu đồng bộ qua bước nhận hàng (`phase3_traceability.md` lượt 6–8).
2. **Nguyên nhân gốc**: Schema đầu PO chỉ có 1 khóa ngoại `purchaseRequestId`, trong khi logic gom nhận nhiều PR.
3. **Đối chiếu yêu cầu nghiệp vụ**: Chưa xác nhận trạng thái mong đợi của các PR nguồn phụ sau khi gom và nhận hàng.
4. **Phản biện giả định**: Thay đổi quan hệ PR–PO từ 1–1 sang N–N đòi hỏi migration DB lớn, không nên tự ý thực hiện.
5. **Có thực sự cần sửa không**: Chờ chốt thiết kế PO gom của đồ án.
6. **Hậu quả nếu không sửa**: PR nguồn phụ khó truy vết/đối chiếu tự động khi nhận hàng một phần.
7. **So sánh phương án**: (A) Thêm bảng nối `PurchaseOrderSource`; (B) Giới hạn phạm vi và ghi rõ trong tài liệu.
8. **Phương án chọn**: **DEFER**.
9. **Phạm vi tệp có thể cần sửa**: `packages/database/prisma/schema/*`, `purchase-order.service.ts`.
10. **Tiêu chí nghiệm thu**: Trạng thái toàn bộ PR nguồn phụ cập nhật nhất quán khi nhận hàng PO gom.

### `ISS-017` — `BF-063`, `BF-067` (`BR-AGT-01`, `BR-AGT-03`) — **`DEFER`**
1. **Hiện tượng**: Cần xác minh thông báo "an toàn" khi chỉ có `RECOMMENDED` (`BF-063`) và bộ lọc đầu vào cho mục tiêu thiếu ngắn hạn ≤7 ngày (`BF-067`).
2. **Nguyên nhân gốc**: Chưa rõ định nghĩa ngưỡng thời gian mục tiêu và phân loại kết quả agent.
3. **Đối chiếu yêu cầu nghiệp vụ**: Chưa xác nhận yêu cầu lọc mục tiêu ngắn hạn ≤7 ngày.
4. **Phản biện giả định**: Có thể bộ lọc được thiết kế có chủ đích để tránh nhiễu ngắn hạn.
5. **Có thực sự cần sửa không**: Chờ xác nhận yêu cầu agent.
6. **Hậu quả nếu không sửa**: Cảnh báo thiếu ngắn hạn có thể không xuất hiện trong một số truy vấn.
7. **So sánh phương án**: (A) Điều chỉnh bộ lọc và thông báo sau khi chốt; (B) Giữ nguyên.
8. **Phương án chọn**: **DEFER**.
9. **Phạm vi tệp có thể cần sửa**: `apps/agent/src/services/inventory-analysis-session.ts`, `agent.service.ts`.
10. **Tiêu chí nghiệm thu**: Mục tiêu ≤7 ngày và thông báo `RECOMMENDED` khớp đặc tả.

### `ISS-018` — `BF-070` (`BR-AGT-04`) — **`FIX`** *(mức tài liệu/hợp đồng API)*
1. **Hiện tượng**: Đã xác minh tĩnh tại `apps/agent/src/services/agent.service.ts:2258-2286` và `apps/api/src/modules/agent/purchase-proposal.service.ts:161-174`. Hàm `createPurchaseRequestFromRecommendation` chặn `CONVERTED_TO_PR`, nhưng thực tế chỉ gọi `proposeFromRecommendation` để lưu `AgentPurchaseProposal` V1 (HTTP 202), chưa tạo PR và chưa cập nhật `AgentLog.result = 'CONVERTED_TO_PR'`.
2. **Nguyên nhân gốc**: Luồng tạo PR trực tiếp từ khuyến nghị đã được chuyển sang kiến trúc phê duyệt đề xuất có phiên bản (`AgentPurchaseProposal` V1), nhưng tên hàm, tên nghiệp vụ `BF-070` và kiểm tra `CONVERTED_TO_PR` chưa được cập nhật tương ứng.
3. **Đối chiếu yêu cầu nghiệp vụ**: `BR-AGT-04` đã mô tả đúng hành vi thực tế là chỉ lưu đề xuất V1.
4. **Phản biện giả định**: Đây là **lệch hợp đồng tên vs hành vi** (không phải đề xuất tự tạo PR ngầm, vì kiến trúc hiện tại cố ý yêu cầu duyệt trước khi tạo PR).
5. **Có thực sự cần sửa không**: **Có** (cập nhật mô tả/tên tài liệu và thông điệp phản hồi rõ ràng rằng API tạo đề xuất V1, không tạo PR trực tiếp; không tự ý đổi sang tạo PR bỏ qua duyệt).
6. **Hậu quả nếu không sửa**: Người vận hành/lập trình viên hiểu nhầm đã tạo PR chính thức trong khi thực tế mới có đề xuất V1.
7. **So sánh phương án**: (A) Giữ kiến trúc an toàn (chỉ lưu V1), sửa tên/tài liệu `BF-070` và bổ sung thông điệp rõ; (B) Cho API tạo thẳng PR (phá vỡ kiểm soát phiên bản `BF-074`).
8. **Phương án chọn**: **Phương án A**.
9. **Phạm vi tệp có thể cần sửa**: `docs/business-flow/flows/BF-070-chuyen-khuyen-nghi-thanh-yeu-cau-mua.md`, (tùy chọn) thông điệp trả về ở `apps/agent/src/services/agent.service.ts`.
10. **Tiêu chí nghiệm thu**: Tài liệu và thông điệp API nêu rõ kết quả là đề xuất V1 (`AgentPurchaseProposal`), không tuyên bố đã tạo PR.

### `ISS-020` — `BF-029`, `BF-061`, `BF-062` (`BR-INV-01`, `BR-INV-03`, `BR-NTF-03`) — **`DEFER`**
1. **Hiện tượng**: Đã xác minh tĩnh tại `apps/api/src/modules/inventory/inventory.service.ts:90-95` (`availableStock <= minThreshold` → `LOW_STOCK`), trong khi thông báo kho dùng `<` và API lô độc lập khác dữ liệu nguyên liệu về tiêu chí chất lượng.
2. **Nguyên nhân gốc**: Từng module tự định nghĩa helper so sánh ngưỡng tồn riêng.
3. **Đối chiếu yêu cầu nghiệp vụ**: Chưa chốt chuẩn chính thức `<` hay `<=` cho toàn hệ thống.
4. **Phản biện giả định**: Chênh lệch chỉ xảy ra tại đúng điểm biên `availableStock === minThreshold`.
5. **Có thực sự cần sửa không**: Chờ chốt quy ước biên `<` vs `<=`.
6. **Hậu quả nếu không sửa**: Số đếm cảnh báo tồn thấp giữa Dashboard và chuông lệch nhau khi tồn đúng bằng ngưỡng.
7. **So sánh phương án**: (A) Dùng chung một helper ngưỡng toàn hệ thống; (B) Giữ nguyên.
8. **Phương án chọn**: **DEFER**.
9. **Phạm vi tệp có thể cần sửa**: `apps/api/src/modules/inventory/inventory.service.ts`, `packages/database/src/inventory-alert.ts`.
10. **Tiêu chí nghiệm thu**: Cùng một mặt hàng tại biên `availableStock === minThreshold` cho cùng trạng thái trên mọi màn hình.

### `ISS-022` — `BF-030` (`BR-INV-02`) — **`DEFER`**
1. **Hiện tượng**: Yêu cầu nhập từ trang chi tiết kho thiếu UUID và chi phí so với schema nhập kho chuẩn (`phase3_traceability.md` lượt 4).
2. **Nguyên nhân gốc**: Biểu mẫu chi tiết kho chưa đồng bộ payload với endpoint nhập kho chuẩn.
3. **Đối chiếu yêu cầu nghiệp vụ**: Chưa xác nhận phản hồi lỗi thực tế lúc chạy (cần kiểm chứng runtime khi mở trang).
4. **Phản biện giả định**: Có thể trang này có nhánh gọi API khác hoặc đã bị vô hiệu hóa ở UI.
5. **Có thực sự cần sửa không**: Chưa có bằng chứng runtime khẳng định luồng này bị hỏng hoàn toàn.
6. **Hậu quả nếu không sửa**: Nhập kho từ trang chi tiết kho có thể bị lỗi validation hoặc thiếu trường giá vốn.
7. **So sánh phương án**: (A) Đồng bộ payload gửi UUID và chi phí; (B) Kiểm runtime trước.
8. **Phương án chọn**: **DEFER** (chờ kiểm chứng runtime/xác nhận màn hình còn dùng).
9. **Phạm vi tệp có thể cần sửa**: `apps/web/src/pages/admin/AdminInventoryPage.tsx`.
10. **Tiêu chí nghiệm thu**: Gửi nhập kho từ trang chi tiết khớp schema API và có `requestId`.

### `ISS-023` — `BF-033` (`BR-INV-04`) — **`DEFER`**
1. **Hiện tượng**: Web hao hụt xét tồn khả dụng, API xét `Q - R` và lượng lô; gửi lại sau mất phản hồi dùng UUID mới (`phase3_traceability.md` lượt 4).
2. **Nguyên nhân gốc**: Khác biệt công thức kiểm tồn trước ở FE và kiểm khóa dòng ở BE; thiếu giữ `requestId` khi retry.
3. **Đối chiếu yêu cầu nghiệp vụ**: BE luôn là nơi quyết định cuối cùng khi trừ lô.
4. **Phản biện giả định**: Chưa có bằng chứng lỗi thực tế lúc chạy.
5. **Có thực sự cần sửa không**: Nên kiểm chứng runtime và gộp cùng chuẩn idempotency với `ISS-002` khi thực hiện đợt cải tiến kho.
6. **Hậu quả nếu không sửa**: Retry hao hụt sau mất mạng có thể trừ kho hai lần.
7. **So sánh phương án**: (A) Giữ `requestId` trong form khi gửi lại và đồng bộ công thức; (B) Giữ nguyên.
8. **Phương án chọn**: **DEFER**.
9. **Phạm vi tệp có thể cần sửa**: `apps/web/src/pages/admin/AdminIngredientsPage.tsx`, `apps/api/src/modules/ingredient/ingredient.service.ts`.
10. **Tiêu chí nghiệm thu**: Gửi lại hao hụt cùng `requestId` không trừ lô lần hai.

---

## Phần C — P2: Yêu cầu chưa rõ, giới hạn thiết kế & tài liệu (10 mục)

### `NEW-02` — `BF-016` (`BR-PAY-03`) — **`FIX`** *(tài liệu)*
1. **Hiện tượng**: Đã xác minh tĩnh tại `apps/api/src/modules/payment/payment.route.ts:30`: route đăng ký là `GET /api/payments/webhook/vnpay-ipn`, trong khi tài liệu trước khi sửa tại `docs/_work/phase4_business_rules.md:76` ghi `GET /api/payments/vnpay-ipn` (đã sửa ở Phase 6.1).
2. **Nguyên nhân gốc**: Sai sót chép đường dẫn khi lập tài liệu Phase 4.1.
3. **Đối chiếu yêu cầu nghiệp vụ**: Tài liệu `BR-PAY-03` phải khớp route thực tế.
4. **Phản biện giả định**: Không có tranh chấp nghiệp vụ.
5. **Có thực sự cần sửa không**: **Có** (sửa tài liệu ở đợt hoàn thiện docs).
6. **Hậu quả nếu không sửa**: Cấu hình webhook VNPay theo tài liệu sẽ bị 404.
7. **So sánh phương án**: (A) Sửa đường dẫn trong `phase4_business_rules.md` thành `/api/payments/webhook/vnpay-ipn`.
8. **Phương án chọn**: **Phương án A**.
9. **Phạm vi tệp có thể cần sửa**: `docs/_work/phase4_business_rules.md`.
10. **Tiêu chí nghiệm thu**: Đường dẫn tài liệu khớp chính xác `payment.route.ts:30`.

### `ISS-016` — `BF-051` (`BR-PUR-05`) — **`DEFER`**
1. **Hiện tượng**: Đã xác minh tĩnh tại `apps/api/src/modules/purchase/purchase-order.service.ts:950-976`. Điều phối thử đổi trạng thái PO sang `SANDBOX_SENT`/`DISPATCH_UNKNOWN`.
2. **Nguyên nhân gốc**: `BF-051` là API-only dùng kiểm thử quy trình không gọi mạng.
3. **Đối chiếu yêu cầu nghiệp vụ**: Chưa rõ có yêu cầu gửi email thật trên cùng PO đã điều phối thử không.
4. **Phản biện giả định**: Việc tách PO test và PO thật thực chất an toàn hơn là cho gửi đè.
5. **Có thực sự cần sửa không**: Không cần gấp.
6. **Hậu quả nếu không sửa**: Không thể gửi SMTP thật trên PO đã chạy `SANDBOX`/`UNKNOWN`.
7. **So sánh phương án**: (A) Giữ nguyên chặn an toàn; (B) Thêm cờ reset PO test.
8. **Phương án chọn**: **DEFER**.
9. **Phạm vi tệp có thể cần sửa**: `apps/api/src/modules/purchase/purchase-order.service.ts`.
10. **Tiêu chí nghiệm thu**: Có tài liệu quy ước rõ ràng dùng PO riêng cho test.

### `ISS-019` — `BF-002` (`BR-AUTH-02`) — **`KEEP`**
1. **Hiện tượng**: `validUser()` chấp nhận thêm giá trị `'USER'`, dù enum `UserRole` chỉ có `CUSTOMER`, `STAFF`, `ADMIN`.
2. **Nguyên nhân gốc**: Mã kiểm tra tương thích/phòng thủ thừa từ phiên bản trước.
3. **Đối chiếu yêu cầu nghiệp vụ**: Không gây leo thang đặc quyền vì `'USER'` không khớp bất kỳ `requireRole(['ADMIN'])` hay `['STAFF']` nào.
4. **Phản biện giả định**: Không có bằng chứng phát sinh `'USER'` trong DB.
5. **Có thực sự cần sửa không**: **Không**.
6. **Hậu quả nếu không sửa**: Không ảnh hưởng bảo mật hay nghiệp vụ.
7. **So sánh phương án**: (A) Giữ nguyên; (B) Xóa nhánh `'USER'`.
8. **Phương án chọn**: **KEEP**.
9. **Phạm vi tệp có thể cần sửa**: Không cần.
10. **Tiêu chí nghiệm thu**: N/A.

### `ISS-021` — `BF-062` (`BR-NTF-02`) — **`KEEP`**
1. **Hiện tượng**: Chuông và trang W43 khác thời điểm tải, giới hạn mẫu và dấu đọc lưu `localStorage`.
2. **Nguyên nhân gốc**: Thiết kế thông báo nhẹ phía client, không dùng bảng Notification lưu DB.
3. **Đối chiếu yêu cầu nghiệp vụ**: Không có yêu cầu đồng bộ trạng thái đã đọc liên thiết bị trong phạm vi dự án.
4. **Phản biện giả định**: Xây bảng Notification riêng là ngoài phạm vi sửa lỗi hiện tại.
5. **Có thực sự cần sửa không**: **Không** (phần lỗi lọc `CONFIRMED`/`PROCESSING` đã tách riêng ở `ISS-003` — `FIX`).
6. **Hậu quả nếu không sửa**: Tổng số giữa chuông và W43 có thể khác nhau do cắt mẫu.
7. **So sánh phương án**: (A) Giữ thiết kế hiện tại; (B) Xây hệ thống Notification DB.
8. **Phương án chọn**: **KEEP**.
9. **Phạm vi tệp có thể cần sửa**: Không cần.
10. **Tiêu chí nghiệm thu**: Ghi nhận giới hạn thiết kế trong tài liệu.

### `ISS-024` — `BF-044` (`BR-SUP-03`) — **`KEEP`**
1. **Hiện tượng**: Thiết lập yêu cầu hạn dùng chỉ lưu `DRAFT`, chưa có bước phê duyệt.
2. **Nguyên nhân gốc**: Chức năng đang ở mức dự thảo (API-only `E116–E117`).
3. **Đối chiếu yêu cầu nghiệp vụ**: Không có yêu cầu phê duyệt chính sách hạn dùng bắt buộc trong phạm vi hiện tại.
4. **Phản biện giả định**: Không thể tự phát minh quy trình phê duyệt mới.
5. **Có thực sự cần sửa không**: **Không**.
6. **Hậu quả nếu không sửa**: Chính sách hạn dùng vẫn ở trạng thái `DRAFT`.
7. **So sánh phương án**: (A) Giữ `DRAFT`; (B) Xây luồng duyệt chính sách.
8. **Phương án chọn**: **KEEP**.
9. **Phạm vi tệp có thể cần sửa**: Không cần.
10. **Tiêu chí nghiệm thu**: N/A.

### `ISS-025` — `BF-045` (`BR-PUR-01`) — **`DEFER`**
1. **Hiện tượng**: API `purchaseService.delete` đã tồn tại (`purchase.service.ts:836-841`), nhưng chưa xác minh nút xóa trên UI và toàn bộ khóa ngoại DB thực tế.
2. **Nguyên nhân gốc**: Thiếu kiểm tra runtime/DB constraint và UI caller.
3. **Đối chiếu yêu cầu nghiệp vụ**: API đã chặn xóa PR thuộc luồng tổng hợp hoặc đã hoàn tất.
4. **Phản biện giả định**: Không nên sửa code khi chưa có lỗi.
5. **Có thực sự cần sửa không**: Chờ kiểm chứng khi rà UI/DB.
6. **Hậu quả nếu không sửa**: Nếu có FK chặn xóa, API trả lỗi DB thay vì thông báo thân thiện.
7. **So sánh phương án**: (A) Kiểm thử tích hợp với DB thật; (B) Giữ nguyên.
8. **Phương án chọn**: **DEFER**.
9. **Phạm vi tệp có thể cần sửa**: `apps/api/src/modules/purchase/purchase.service.ts`.
10. **Tiêu chí nghiệm thu**: Xóa PR có liên kết trả thông báo lỗi rõ ràng.

### `ISS-026` — `BF-054` (`BR-RCV-01`) — **`DEFER`**
1. **Hiện tượng**: `PATCH` nhận theo PR không thấy bước xét hạn `DRAFT` như `POST` theo PO; nhánh replay mã đã nhận trả `isStockSafe=true` cố định (`phase3_traceability.md` lượt 8).
2. **Nguyên nhân gốc**: Hai endpoint nhận hàng (theo PO mới vs theo PR cũ) chưa dùng chung hoàn toàn pipeline kiểm tra.
3. **Đối chiếu yêu cầu nghiệp vụ**: Cần xác nhận endpoint `PATCH` theo PR còn được dùng song song với `POST` theo PO hay không.
4. **Phản biện giả định**: Chưa có bằng chứng runtime phát sinh sai lệch.
5. **Có thực sự cần sửa không**: Chờ xác nhận phạm vi dùng endpoint cũ.
6. **Hậu quả nếu không sửa**: Khác biệt nhỏ về kiểm tra hạn `DRAFT` giữa hai đường nhận hàng.
7. **So sánh phương án**: (A) Hợp nhất logic kiểm tra giữa 2 endpoint; (B) Giữ nguyên.
8. **Phương án chọn**: **DEFER**.
9. **Phạm vi tệp có thể cần sửa**: `apps/api/src/modules/purchase/purchase.repository.ts`.
10. **Tiêu chí nghiệm thu**: Hai đường nhận hàng cho cùng kết quả kiểm tra hạn dùng.

### `ISS-027` — `BF-071` (`BR-AGT-05`) — **`DEFER`**
1. **Hiện tượng**: API tổng hợp phương án mua giới hạn 100 mục.
2. **Nguyên nhân gốc**: Giới hạn phân trang an toàn chống tải lớn.
3. **Đối chiếu yêu cầu nghiệp vụ**: Chưa có bằng chứng quán cà phê vượt 100 nguyên liệu cần quét trong một lần.
4. **Phản biện giả định**: 100 mục là ngưỡng hợp lý cho quy mô hiện tại.
5. **Có thực sự cần sửa không**: Chưa cần; theo dõi nếu mở rộng.
6. **Hậu quả nếu không sửa**: Dữ liệu vượt 100 mục bị cắt bớt.
7. **So sánh phương án**: (A) Thêm phân trang/cursor; (B) Giữ giới hạn 100.
8. **Phương án chọn**: **DEFER**.
9. **Phạm vi tệp có thể cần sửa**: `apps/api/src/modules/agent/*`.
10. **Tiêu chí nghiệm thu**: Hiển thị cảnh báo hoặc phân trang nếu tổng > 100.

### `ISS-028` — `BF-019`, `BF-064` (`BR-PAY-06`, `BR-AGT-01`) — **`KEEP`**
1. **Hiện tượng**: `cron.service.ts:60-69` chỉ hết hạn payment chưa gửi provider (an toàn với VNPay) và kiểm biến môi trường `ENABLE_UNPAID_ORDER_AUTO_CANCEL`. Lịch worker agent và startup API khác nhau theo thiết kế triển khai.
2. **Nguyên nhân gốc**: Tách trách nhiệm giữa API process và agent worker process.
3. **Đối chiếu yêu cầu nghiệp vụ**: Hết hạn chỉ với giao dịch chưa gửi provider giúp tránh hủy nhầm đơn đang chờ IPN.
4. **Phản biện giả định**: Tự hủy payment đã gửi provider sẽ gây lỗi tài chính.
5. **Có thực sự cần sửa không**: **Không**.
6. **Hậu quả nếu không sửa**: Không có lỗi; cần đảm bảo cấu hình env khi deploy (`ISS-038`).
7. **So sánh phương án**: (A) Giữ nguyên thiết kế; (B) Gộp lịch.
8. **Phương án chọn**: **KEEP**.
9. **Phạm vi tệp có thể cần sửa**: Không cần.
10. **Tiêu chí nghiệm thu**: Ghi chú rõ biến môi trường khi triển khai.

### `NEW-03` — 29 luồng CRITICAL (`Phase 3.3–3.5`) — **`DEFER`**
1. **Hiện tượng**: 29 tệp CRITICAL dùng khung 8 mục rút gọn thay vì 16 mục CRITICAL (`phase5_discrepancies.md`).
2. **Nguyên nhân gốc**: Tối ưu độ dài khi tạo tài liệu ở Phase 3.3–3.5.
3. **Đối chiếu yêu cầu nghiệp vụ**: Không ảnh hưởng mã nguồn hay tính đúng đắn runtime.
4. **Phản biện giả định**: Nâng toàn bộ 29 tệp lên 16 mục tốn nhiều lượt mà không giải quyết lỗi P0/P1.
5. **Có thực sự cần sửa không**: Trì hoãn đến đợt làm gọn/nghiệm thu cuối tài liệu.
6. **Hậu quả nếu không sửa**: Tài liệu một số luồng CRITICAL thiếu ghi chú chi tiết như `RspCode: '00'` ở `BF-016` hoặc lỗi `NEW-01` ở `BF-018`.
7. **So sánh phương án**: (A) Bổ sung chọn lọc cho `BF-016`, `BF-018` trước khi chốt; (B) Viết lại cả 29 tệp.
8. **Phương án chọn**: **DEFER** (chỉ bổ sung chọn lọc khi nghiệm thu cuối).
9. **Phạm vi tệp có thể cần sửa**: `docs/business-flow/flows/BF-*.md`.
10. **Tiêu chí nghiệm thu**: Các ghi chú thiếu trọng yếu của `BF-016`, `BF-018` được cập nhật.

---

## Phần D — P3: Chưa xác minh runtime, caller & môi trường (10 mục)

Toàn bộ 10 mục P3 đều có quyết định **`DEFER`** vì **bằng chứng còn thiếu là runtime, chính sách môi trường hoặc caller ngoài phạm vi tĩnh** (không thể khẳng định lỗi code khi chưa chạy kiểm thử):

| Issue ID | Liên kết | 1–2. Hiện tượng & nguyên nhân gốc | 3–6. Đối chiếu, phản biện & hậu quả | 7–8. Phương án & Quyết định | 9–10. Phạm vi & Tiêu chí nghiệm thu |
|---|---|---|---|---|---|
| `ISS-029` | `BR-Q06`, `BF-008/009/027` | Có API topping (`E056–058`), chưa xác minh thao tác UI chọn topping và truyền vào đơn. | Chưa rõ UI khách có bắt buộc dùng topping hay tính năng tùy chọn; không sửa code khi chưa rõ phạm vi. | Giữ API hiện có. **`DEFER`**. | `ProductDetailPage.tsx`, `CartProvider.tsx`. Kiểm runtime thêm món kèm topping vào đơn. |
| `ISS-030` | `BR-Q07`, `BF-009` | Effect ghi `localStorage` ở `CartProvider` chưa bọc `try/catch`; cờ thành công gán trong updater state. | Chỉ xảy ra khi trình duyệt chặn storage hoặc chế độ riêng tư hạn chế; không gây mất dữ liệu DB. | Bọc `try/catch` khi bảo trì FE. **`DEFER`**. | `apps/web/src/contexts/CartProvider.tsx`. Test trình duyệt chặn storage không crash app. |
| `ISS-031` | `U01`, `BF-018` (`PARTIAL`) | Ghi nhận hoàn thủ công và gọi cổng provider phụ thuộc chính sách/hạn mức/quyền gọi cổng thực tế. *(Riêng lỗi code `NEW-01` đã tách thành `FIX` P0).* | Thiếu cấu hình cổng hoàn tiền và chính sách vận hành. | Sửa `NEW-01` trước, giữ đối soát chính sách. **`DEFER`**. | `payment-refund.repository.ts`, cấu hình env. Test hoàn tiền thật/sandbox sau khi có thông số. |
| `ISS-032` | `U02`, `BF-050` (`PARTIAL`) | Gửi PO phụ thuộc cờ `PURCHASE_ORDER_SMTP_ENABLED=YES`, tài khoản SMTP hoạt động và caller của router email rời. | Không thể xác nhận chuyển phát email thật bằng phân tích tĩnh. | Kiểm runtime với hộp thư test. **`DEFER`**. | `purchase-order.service.ts`, cấu hình SMTP. Xác nhận nhận email và trạng thái `SMTP_ACCEPTED`. |
| `ISS-033` | `U03`, `BF-055` (`PARTIAL`) | Giao vượt lưu đề nghị `PENDING_POLICY`, chưa thấy điểm ra quyết định cuối. | Không thể tự quyết định chính sách cho nhập vượt hay từ chối. | Chờ chốt chính sách giao vượt. **`DEFER`**. | `purchase-order.service.ts`. Xác nhận người có quyền duyệt/từ chối giao vượt. |
| `ISS-034` | `U04`, `BF-066/073` (`PARTIAL`) | Khôi phục cảnh báo chờ và tự tạo PR `PENDING` phụ thuộc `AGENT_AUTO_PENDING_PR`. | Chưa biết cờ bật thực tế và tập cảnh báo đủ điều kiện trong môi trường chạy. | Kiểm cấu hình env + log worker. **`DEFER`**. | `restricted-analysis.ts`, `agent.route.ts`. Test bật/tắt cờ trên môi trường staging. |
| `ISS-035` | `U05`, `BF-074/075/076` (`PARTIAL`) | Phiên bản đề xuất, duyệt từng bước và vòng lặp tiếp tục 10s phụ thuộc cấu hình graph & caller nội bộ. | Chưa chạy chuỗi xuyên suốt qua nhiều lần gián đoạn. | Chạy kiểm thử end-to-end agent. **`DEFER`**. | `purchase-proposal.service.ts`, `graph-purchasing-admin.ts`. Test gián đoạn và tự tiếp tục thành công. |
| `ISS-036` | `U06`, `BF-078` (`PARTIAL`) | Client `verifyWorkflow()` đã có nhưng chưa thấy UI gọi; nhánh agent có `MODE_UNAVAILABLE`. | Chưa xác nhận có phải tính năng nội bộ/dev-only hay tính năng UI chưa nối. | Xác nhận mục đích sử dụng. **`DEFER`**. | `agentWorkspace.api.ts`, `apps/agent/src/server.ts`. Test gọi endpoint kiểm chứng khi bật mode. |
| `ISS-037` | `U07` (API-only) | Các endpoint `E105`, `E056–058`, `E116–117`, `E142`, `E028–030`, `E209–212`, `E207` không thấy caller UI web. | Chưa rõ có caller bên ngoài, script vận hành hay chỉ dành cho kiểm thử. | Xác nhận mức sử dụng trước khi dọn/bảo trì. **`DEFER`**. | Không sửa code. Lập bảng ánh xạ caller chính thức. |
| `ISS-038` | `U08` (Môi trường chung), `BF-060` | Chưa kiểm chứng runtime, biến môi trường, SMTP/VNPay/Cloudinary/LLM, worker đang chạy và độ trễ đồng bộ `SystemSetting`. | Nằm ngoài phạm vi phân tích tĩnh. | Thực hiện checklist triển khai runtime. **`DEFER`**. | Không sửa code. Chạy smoke test môi trường thực. |

---

## Kiểm tra kết thúc Phase 4.2

- Toàn bộ **41 mục** (`ISS-001`–`ISS-038`, `NEW-01`–`NEW-03`) đã có quyết định `FIX`/`KEEP`/`DEFER` và phân tích đầy đủ 10 điểm.
- Toàn bộ **61 quy tắc nghiệp vụ**, **9 `PARTIAL`**, **`U01`–`U08`**, **`BR-Q01`–`BR-Q07`**, **`BF-070`** đều đã được đối chiếu.
- Không sửa source code, database, cấu hình hoặc dependency.
- **Runtime: `NOT_RUN`.**
- Dừng sau khi hoàn thành Phase 4.2 theo yêu cầu.
