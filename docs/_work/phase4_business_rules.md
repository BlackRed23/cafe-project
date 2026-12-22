# Phase 4.1 · Danh mục quy tắc nghiệp vụ thực tế

[Danh mục 83 Flow ID](phase2_flow_catalog.md) · [Preflight Phase 3](phase3_preflight.md) · [Bảng truy vết Phase 3](phase3_traceability.md) · [Sổ vấn đề Phase 4](phase4_issue_register.md) · [Checkpoint](checkpoint.md)

- **Phạm vi**: Tổng hợp hoàn toàn từ tài liệu Phase 2 và Phase 3 (83 Flow ID, 81 tệp). **Không sửa mã nguồn, không suy đoán quy tắc theo thông lệ ngành.**
- **Runtime**: `NOT_RUN`. Mọi trạng thái xác minh là tĩnh (`VERIFIED_STATIC` hoặc `PARTIAL`).
- **Tổng số quy tắc**: **61 quy tắc** chia theo **13 nhóm** sát mã nguồn thực tế (`Giá vốn` không có module riêng, được tổng hợp từ công thức, nhập/xuất kho, nhận hàng và dashboard).

---

## Thống kê theo nhóm nghiệp vụ

| # | Nhóm nghiệp vụ | Mã nhóm | Số quy tắc | Flow ID bao phủ |
|---|---|---|---:|---|
| 1 | Tài khoản và phân quyền | `BR-AUTH` | 6 | BF-001–007, BF-082 |
| 2 | Sản phẩm và danh mục | `BR-CAT` | 5 | BF-008, BF-009, BF-020–025 |
| 3 | Đơn hàng | `BR-ORD` | 6 | BF-010–013, BF-079–081 |
| 4 | Thanh toán | `BR-PAY` | 6 | BF-014–019, BF-083 |
| 5 | Tồn kho | `BR-INV` | 6 | BF-029–039 |
| 6 | Nguyên liệu và công thức | `BR-REC` | 3 | BF-026–028 |
| 7 | Giá vốn (xuyên suốt) | `BR-COST` | 3 | BF-026, BF-030, BF-032, BF-033, BF-054, BF-061 |
| 8 | Nhà cung cấp | `BR-SUP` | 3 | BF-042–044 |
| 9 | Yêu cầu mua và đơn mua | `BR-PUR` | 6 | BF-045–053 |
| 10 | Nhận hàng và đối chiếu | `BR-RCV` | 4 | BF-054–058 |
| 11 | Agent và tự động hóa | `BR-AGT` | 6 | BF-063–078 |
| 12 | Thông báo, cấu hình và giám sát | `BR-NTF` | 3 | BF-059–062 |
| 13 | Khôi phục, mô phỏng và xử lý ngoại lệ | `BR-EX` | 4 | BF-004, BF-013, BF-017, BF-018, BF-023, BF-034–038, BF-040, BF-041, BF-053, BF-055, BF-056, BF-066, BF-068, BF-072, BF-080 |
| | **Tổng cộng** | | **61** | **83/83 Flow ID** |

---

## 1. Tài khoản và phân quyền (`BR-AUTH`)

| Rule ID | Tên quy tắc | Mô tả tự nhiên | Điều kiện áp dụng | Hành vi thực tế | Ngoại lệ | Flow ID | Bằng chứng mã nguồn | Xác minh |
|---|---|---|---|---|---|---|---|---|
| BR-AUTH-01 | Đăng ký tài khoản mặc định CUSTOMER | Tài khoản đăng ký cục bộ luôn nhận vai trò khách hàng. | Gửi biểu mẫu W04 hoặc `POST /api/auth/register`. | Tạo `User` local với vai trò `CUSTOMER`. | Email trùng bị từ chối; giới hạn tên/SĐT giữa UI và API chưa đồng nhất (`ISS-011`). | BF-001 | `apps/api/src/modules/auth/auth.service.ts:80-105` | VERIFIED_STATIC |
| BR-AUTH-02 | Đăng nhập và kiểm vai trò phiên | Hỗ trợ mật khẩu cục bộ và Google OAuth, phát hành JWT và kiểm lại tài khoản khi gọi API. | Người dùng đăng nhập W03/W04 hoặc gửi Bearer JWT. | Cấp access token; `authMiddleware` đọc lại `User` hiện tại từ DB. Google tạo user mới nếu chưa tồn tại. | `validUser()` chấp nhận thêm role `USER` khác enum `CUSTOMER/STAFF/ADMIN` (`ISS-019`). | BF-002 | `apps/api/src/modules/auth/auth.service.ts:143-201`; `apps/api/src/modules/auth/auth.middleware.ts:28-58` | VERIFIED_STATIC |
| BR-AUTH-03 | Dọn phiên phía trình duyệt | Đăng xuất chủ động hoặc phát hiện phiên không hợp lệ đều xóa dữ liệu phiên cục bộ. | Người dùng bấm đăng xuất hoặc xác minh phiên thất bại/tài khoản bị vô hiệu. | Xóa bộ nhớ web, `localStorage`, `sessionStorage` và chuyển về đăng nhập. | Không thu hồi JWT phía server (`ISS-012`). | BF-003, BF-082 | `apps/web/src/contexts/AuthProvider.tsx:24-36`; `apps/web/src/contexts/AuthProvider.tsx:58-76` | VERIFIED_STATIC |
| BR-AUTH-04 | Sửa hồ sơ cá nhân | Người đăng nhập tự sửa tên và số điện thoại của chính mình. | Có phiên hợp lệ tại W14 `/profile`. | Ghi `User.name`, `User.phone` rồi đồng bộ lại `/me`. | Web gửi cả hai ô nên có thể ghi đè giá trị mới từ tab khác (`ISS-011`). | BF-005 | `apps/api/src/modules/auth/auth.service.ts:106-110` | VERIFIED_STATIC |
| BR-AUTH-05 | Đổi mật khẩu tài khoản hiện hành | Chỉ đổi mật khẩu của `req.user.id` khi có mật khẩu cục bộ và khớp mật khẩu cũ. | Có phiên hợp lệ, `User.password` khác null. | Kiểm chính sách 8–64 ký tự (hoa, thường, số, ký tự đặc biệt), băm bcrypt hệ số 10 sau `trim`, xóa `resetToken`/`resetTokenExpiresAt`; web hẹn logout sau 3s. | API so khác mật khẩu cũ trước `trim` nhưng băm sau `trim` (`ISS-001`). Route thiếu `validateBody`. | BF-006 | `apps/api/src/modules/auth/auth.service.ts:111-141`; `apps/api/src/modules/auth/auth.repository.ts:48-57` | VERIFIED_STATIC |
| BR-AUTH-06 | Quản trị thành viên theo quyền ADMIN | Chỉ `ADMIN` được xem, tạo, sửa vai trò hoặc xóa tài khoản người khác. | Đường dẫn `/admin/users` và `/api/users`. | Thực thi CRUD tài khoản theo quyền quản trị. | Chưa xác minh thu hồi JWT ngay khi khóa hoặc đổi vai trò (`ISS-012`). | BF-007 | `apps/api/src/modules/user/user.service.ts:61-149` | VERIFIED_STATIC |

---

## 2. Sản phẩm và danh mục (`BR-CAT`)

| Rule ID | Tên quy tắc | Mô tả tự nhiên | Điều kiện áp dụng | Hành vi thực tế | Ngoại lệ | Flow ID | Bằng chứng mã nguồn | Xác minh |
|---|---|---|---|---|---|---|---|---|
| BR-CAT-01 | Hiển thị thực đơn theo khả năng bán | Khách xem danh mục và sản phẩm còn hoạt động, kèm số lượng khả dụng được tính từ tồn/lô/công thức. | Mở W02, W07, W08 hoặc gọi `GET /api/products`, `/categories/storefront`. | Trả danh sách không ghi DB; món có thể hiển thị nhưng bị khóa chọn nếu không đủ khả dụng. | Thao tác UI chọn topping chưa xác minh (`ISS-029`). | BF-008 | `apps/api/src/modules/product/product.service.ts:67-146`; `apps/api/src/modules/product/product.service.ts:276-305` | VERIFIED_STATIC |
| BR-CAT-02 | Giỏ hàng lưu cục bộ theo người dùng | Giỏ hàng không lưu DB; chỉ lưu trong React state và `localStorage` gắn ID tài khoản. | Thêm/sửa/xóa món ở W08/W09. | Cộng dồn cùng mã giữ bản sản phẩm cũ; khi checkout (BF-010) server tính lại giá và kiểm tồn. | Hành vi khi trình duyệt chặn ghi `localStorage` hoặc vượt tồn chưa xác minh (`ISS-030`). | BF-009 | `apps/web/src/contexts/CartProvider.tsx:14-100` | VERIFIED_STATIC |
| BR-CAT-03 | Quản trị danh mục và hàng bán | Chỉ `ADMIN` được tạo, sửa danh mục và sản phẩm (kèm tải ảnh Cloudinary). | W18, W20, W21, W26. | Lưu thông tin danh mục, sản phẩm và URL ảnh. | Ảnh lỗi/tồn đọng xử lý nền bởi BF-025. | BF-020, BF-021 | `apps/api/src/modules/product/product.service.ts:323-335`; `apps/api/src/modules/category/category.route.ts:20-20` | VERIFIED_STATIC |
| BR-CAT-04 | Ngừng kinh doanh và hẹn xóa sản phẩm | Xóa sản phẩm hỗ trợ xóa trực tiếp, hẹn xóa hoặc xóa hẳn theo điều kiện ràng buộc. | `ADMIN` thao tác xóa tại W18. | `scheduleDelete` đặt hạn chờ xóa; cho phép `restore` bỏ hạn chờ khi bản ghi còn tồn tại. | Không khôi phục được bản ghi đã xóa hẳn (`purge`). | BF-022, BF-023 | `apps/api/src/modules/product/product.service.ts:409-437` | VERIFIED_STATIC |
| BR-CAT-05 | Dọn sản phẩm đến hạn và ảnh thừa theo lịch | Cron nền định kỳ dọn sản phẩm hết hạn chờ xóa và xóa ảnh Cloudinary tồn đọng mỗi 5 phút. | Lịch API/startup đang chạy. | `runProductPurge` bỏ qua sản phẩm bị chặn; `runProductImageCleanup` thử dọn ảnh thừa. | Runtime chưa xác minh (`ISS-038`). | BF-024, BF-025 | `apps/api/src/modules/cron/cron.service.ts:24-36`; `apps/api/src/modules/cron/cron.service.ts:112-112` | VERIFIED_STATIC |

---

## 3. Đơn hàng (`BR-ORD`)

| Rule ID | Tên quy tắc | Mô tả tự nhiên | Điều kiện áp dụng | Hành vi thực tế | Ngoại lệ | Flow ID | Bằng chứng mã nguồn | Xác minh |
|---|---|---|---|---|---|---|---|---|
| BR-ORD-01 | Tạo đơn tính lại giá và giữ hàng | Cả đơn khách (checkout) và đơn tại quán dùng chung logic tạo đơn, tính lại giá và giữ tồn ngay khi tạo. | `POST /api/orders`. | Tạo `Order`, `OrderItem`, `OrderItemTopping`, `Payment`, và giữ hàng (`RESERVE`). | Checkout khách không gửi `requestId` (`ISS-005`). Địa chỉ rỗng tại quán vẫn tính phí giao vùng tỉnh 50.000đ nếu dưới 500.000đ (`ISS-004`). | BF-010, BF-079, BF-081 | `apps/api/src/modules/order/order.repository.ts:596-891`; `apps/api/src/modules/order/shipping.service.ts:3-43` | VERIFIED_STATIC |
| BR-ORD-02 | Tìm lại đơn tại quán chưa rõ kết quả | Đơn lập tại quầy sinh `requestId`, lưu tạm `sessionStorage` để tra lại trước khi gửi tiếp. | Lần gửi gặp lỗi/mất phản hồi tại W31. | Gọi `GET /api/orders/by-request/:requestId`; chỉ POST lại khi nhận 404. | Không áp dụng cho checkout khách (`ISS-005`). | BF-080 | `apps/web/src/features/sales/salesFeedback.ts:90-118`; `apps/api/src/modules/order/order.controller.ts:48-55` | VERIFIED_STATIC |
| BR-ORD-03 | Tách biệt ba trạng thái của đơn hàng | Tiến độ phục vụ, trạng thái thu tiền của đơn và trạng thái từng lần thanh toán được lưu độc lập. | Mọi thao tác đọc/cập nhật đơn. | `Order.status`, `Order.paymentStatus`, `Payment.status` cập nhật theo nhánh riêng; lịch sử `/my-orders` ưu tiên `Order.paymentStatus`. | Nhận tiền mặt không tự đặt `COMPLETED`; IPN thất bại không tự đổi `Order.paymentStatus`. | BF-011, BF-012, BF-014, BF-015 | `apps/api/src/modules/order/order.repository.ts:901-915`; `apps/api/src/modules/payment/payment.repository.ts:407-469` | VERIFIED_STATIC |
| BR-ORD-04 | Giữ, tiêu hao và giải phóng tồn theo đơn | Hàng được giữ lúc tạo đơn, trừ thật khi chuyển sang chuẩn bị và nhả giữ khi hủy hợp lệ. | Tạo đơn và đổi trạng thái đơn. | `RESERVE` khi tạo; `consumeReservedOrder` khi `shouldFinalizeStock`; `releaseReservedOrder` khi hủy trước tiêu hao. | Hủy sau tiêu hao đi qua nhánh phê duyệt ngoại lệ (BF-013). | BF-081, BF-012 | `apps/api/src/modules/order/order.repository.ts:809-880`; `apps/api/src/modules/order/order.repository.ts:1014-1132` | VERIFIED_STATIC |
| BR-ORD-05 | Điều kiện hoàn tất đơn bán | Nhân viên/admin chuyển trạng thái đơn thường tại W31/W32, kiểm tra món chưa chuẩn bị/thay thế. | `PATCH /api/orders/:id/status`. | Chặn hoàn tất nếu còn món thay thế chờ xử lý; gửi sự kiện `ORDER_COMPLETED` tùy điều kiện `stockDeductedAt`. | Không bắt buộc mọi lần `COMPLETED` phải `PAID` (`ISS-006`). | BF-012 | `apps/api/src/modules/order/order.service.ts:327-370`; `apps/api/src/modules/order/order.repository.ts:1013-1041` | VERIFIED_STATIC |
| BR-ORD-06 | Phê duyệt thao tác ngoại lệ trên đơn | Hủy sau tiêu hao, làm lại (`REMAKE`) hoặc sửa sai đơn yêu cầu lập hồ sơ và xét duyệt theo thẩm quyền. | W32 `SalesOperations`. | Ghi `OrderOperation`, xét duyệt riêng trước khi áp dụng tác động kho/tiền. | Nhánh duyệt hủy không đóng giao dịch đang chờ giống hủy trực tiếp (`ISS-007`). | BF-013 | `apps/api/src/modules/order/order.route.ts:27-39`; `apps/api/src/modules/order/order-operations.ts:125-178` | VERIFIED_STATIC |

---

## 4. Thanh toán (`BR-PAY`)

| Rule ID | Tên quy tắc | Mô tả tự nhiên | Điều kiện áp dụng | Hành vi thực tế | Ngoại lệ | Flow ID | Bằng chứng mã nguồn | Xác minh |
|---|---|---|---|---|---|---|---|---|
| BR-PAY-01 | Ghi nhận thu thủ công tại quán | `STAFF` hoặc `ADMIN` xác nhận đã thu tiền mặt/tại quầy cho đơn chưa hủy. | `POST /api/orders/:id/confirm-payment` hoặc `PATCH /api/payments/:id/status`. | Đặt `Order.paymentStatus=PAID`, ghi `paidAt` và `manualUpdates`; ghi nhật ký `PAYMENT_CONFIRMED_MANUAL`. | Từ chối đơn đã hủy; không tự tính lại tổng tiền hiện hữu trên `Payment` đã có (`ISS-004`). | BF-014 | `apps/api/src/modules/order/order.service.ts:293-325`; `apps/api/src/modules/order/order.repository.ts:894-967` | VERIFIED_STATIC |
| BR-PAY-02 | Khởi tạo liên kết VNPay và kiểm lần chờ | Khách tạo URL thanh toán từ checkout, trang kết quả hoặc lịch sử đơn. | `POST /api/payments/create-url` trên đơn chưa hủy. | Chặn nếu còn `GATEWAY_OUTCOME_UNKNOWN`, `INITIATED`, `PENDING` hoặc `EXPIRED` chưa xác minh (trừ tái sử dụng lần đầu đủ điều kiện). | Điều kiện hiện nút thử lại ở UI chưa hoàn toàn khớp chặn 409 của API (`ISS-008`). | BF-015, BF-011 | `apps/api/src/modules/payment/payment.service.ts:208-282`; `apps/api/src/modules/payment/payment.repository.ts:101-138` | VERIFIED_STATIC |
| BR-PAY-03 | Xử lý callback IPN VNPay | Cổng thanh toán gọi độc lập, server kiểm chữ ký, số tiền và kết quả đã ghi trước đó. | `GET /api/payments/webhook/vnpay-ipn`. | Ghi `PaymentCallback`, cập nhật `Payment` và `Order`; nhánh thường chuyển `PENDING` → `PROCESSING`; `FAILED` và `PAID_AFTER_CANCEL` trả `RspCode: '00'`, `DUPLICATE_PAYMENT_OTHER_ATTEMPT` trả `RspCode: '02'`. | IPN thành công đến muộn sau khi hủy giữ `Order.status=CANCELLED` nhưng ghi `PAID` và `REFUND_REQUIRED` (`ISS-007`). Đã sửa URI theo `payment.route.ts:30` (`NEW-02`). | BF-016, BF-083 | `apps/api/src/modules/payment/payment.route.ts:30`; `apps/api/src/modules/payment/payment.service.ts:285-438`; `apps/api/src/modules/payment/payment.repository.ts:351-382` | VERIFIED_STATIC |
| BR-PAY-04 | Đánh dấu khoản thu khi hủy đơn | Hủy đơn không tự chuyển tiền hoàn; chỉ đánh dấu cần hoàn với khoản đã thu và đóng lần chờ (ở nhánh trực tiếp). | Hủy đơn từ BF-012, BF-013 hoặc BF-019. | Đánh dấu `REFUND_REQUIRED` cho khoản đã thu; đóng lần chờ theo nhánh hủy trực tiếp. | Duyệt hủy sau tiêu hao khác nhánh hủy trực tiếp (`ISS-007`). | BF-083 | `apps/api/src/modules/order/order.repository.ts:1100-1128` | VERIFIED_STATIC |
| BR-PAY-05 | Đối soát và hoàn tiền tách biệt | `ADMIN` tra nhà cung cấp để đối soát độc lập (API-only E105) và ghi/thực thi hoàn tiền theo chính sách. | Chính sách hoàn tiền cho phép; hồ sơ `REFUND_REQUIRED`. | `markPaymentRefunded` ghi thủ công; `payment-refund.repository.ts` kiểm chính sách và cổng thực thi riêng. | Chính sách và quyền gọi cổng thực tế chưa xác minh (`PARTIAL`, `ISS-031`). **Lỗi tĩnh `NEW-01` (FIX P0)**: `executePaymentRefund` ném `HttpError(409)` bên trong `try/catch` transport, bị chuyển thành `UNKNOWN` và `502 REFUND_OUTCOME_UNKNOWN`. | BF-017, BF-018 | `apps/api/src/modules/payment/payment-reconciliation.service.ts:9-33`; `apps/api/src/modules/payment/payment-refund.repository.ts:13-86`; `apps/api/src/modules/payment/payment-refund.service.ts:25-43` | PARTIAL |
| BR-PAY-06 | Hết hạn giao dịch và tự hủy đơn quá hạn | Cron nền đóng giao dịch chưa gửi provider quá hạn; chỉ hủy đơn nếu tùy chọn được bật. | Lịch API hoặc khi khởi động. | `runPaymentExpiration` xử lý payment chưa gửi provider; tách riêng với hủy đơn chưa trả. | Chưa xác minh cấu hình runtime (`ISS-028`, `ISS-038`). | BF-019 | `apps/api/src/modules/cron/cron.service.ts:60-69`; `apps/api/src/modules/order/order.service.ts:384-398` | VERIFIED_STATIC |

---

## 5. Tồn kho (`BR-INV`)

| Rule ID | Tên quy tắc | Mô tả tự nhiên | Điều kiện áp dụng | Hành vi thực tế | Ngoại lệ | Flow ID | Bằng chứng mã nguồn | Xác minh |
|---|---|---|---|---|---|---|---|---|
| BR-INV-01 | Tra cứu tồn, lô và lịch sử biến động | `STAFF` và `ADMIN` đọc tồn sổ, khả dụng, hạn dùng và lịch sử giao dịch kho. | W22, W23, W25, W27–W29. | Chỉ đọc, không ghi biến động kho. | API lô độc lập xét `expirationEligible`, dữ liệu nguyên liệu xét thêm chất lượng (`ISS-020`). | BF-029 | `apps/api/src/modules/ingredient/ingredient.service.ts:190-210`; `apps/api/src/modules/inventory/inventory.service.ts:389-431` | VERIFIED_STATIC |
| BR-INV-02 | Nhập kho trực tiếp tạo lô và chống trùng | Nhập trực tiếp nguyên liệu hoặc hàng đóng gói tạo lô mới, cộng tồn, ghi `IMPORT` dương theo khóa duy nhất (loại + UUID). | W22, W27, W29. | Khóa dòng, ghi cùng giao dịch; phát `INGREDIENT_IMPORTED` / `INVENTORY_IMPORTED` sau commit. | Trang chi tiết kho có điểm khác biệt UUID/chi phí so với schema nhập (`ISS-022`). | BF-030 | `apps/api/src/modules/ingredient/ingredient.service.ts:351-524`; `apps/api/src/modules/inventory/inventory.repository.ts:143-232` | VERIFIED_STATIC |
| BR-INV-03 | Đặt ngưỡng tồn để cảnh báo | `ADMIN` xem gợi ý và lưu mốc ngưỡng cảnh báo thiếu hàng. | W27, W29. | Cập nhật ngưỡng làm đầu vào cho tính trạng thái thấp và quét tự động. | Phân biệt `<` và `<=` giữa Dashboard, chuông thông báo và agent (`ISS-020`). | BF-031 | `apps/api/src/modules/inventory/inventory.service.ts:600-624`; `apps/api/src/modules/inventory/inventory.service.ts:90-93` | VERIFIED_STATIC |
| BR-INV-04 | Xuất dùng nội bộ và hao hụt theo lô FIFO/FEFO | Xuất nội bộ và ghi nhận hao hụt cùng khóa nguyên liệu, trừ lô ưu tiên hạn gần, ghi `CONSUME`/`WASTE` âm. | W23 (nội bộ, ADMIN), W22 (hao hụt, STAFF/ADMIN). | `confirm` xuất nội bộ tra chống trùng theo `InternalUsage`; `recordWaste` cho chỉ định lô hoặc FEFO và phát `INGREDIENT_WASTE`. | Web hao hụt xét khả dụng nhưng API xét `Q - R` và lượng lô; gửi lại dùng UUID mới (`ISS-023`). | BF-032, BF-033 | `apps/api/src/modules/ingredient/ingredient-internal-use.service.ts:9-55`; `apps/api/src/modules/ingredient/ingredient.service.ts:526-605` | VERIFIED_STATIC |
| BR-INV-05 | Kiểm soát chất lượng lô và cấm xóa vật lý | Truy xuất, cách ly/thu hồi lô và nhận lại nguyên liệu đã xuất đều giữ vết lịch sử; không cho xóa vật lý lô. | W25, `ADMIN`. | Ghi `lotEvent`, chuyển trạng thái chất lượng; `remove()` bị chặn sau kiểm tra tham chiếu. | — | BF-037, BF-038 | `apps/api/src/modules/ingredient/ingredient-lot.service.ts:47-140` | VERIFIED_STATIC |
| BR-INV-06 | Xử lý phiên kiểm kê cũ và chặn tạo mới | Chỉ xem, nhập đếm, nộp, duyệt, từ chối hoặc mở lại các phiên kiểm kê đã có; đường tạo mới trả HTTP 410. | W24, W27, `STAFF`/`ADMIN`. | Duyệt chênh lệch ghi `ADJUSTMENT` và phát `STOCKTAKE_APPROVED`. Phiên chưa chốt chặn xác minh nhu cầu mua tự động. | `POST /api/stocktakes` trả 410. | BF-039 | `apps/api/src/modules/inventory/stocktake.route.ts:23-46`; `apps/api/src/modules/inventory/stocktake.service.ts:193-390`; `apps/api/src/modules/purchase/purchase-need.guard.ts:95-137` | VERIFIED_STATIC |

---

## 6. Nguyên liệu và công thức (`BR-REC`)

| Rule ID | Tên quy tắc | Mô tả tự nhiên | Điều kiện áp dụng | Hành vi thực tế | Ngoại lệ | Flow ID | Bằng chứng mã nguồn | Xác minh |
|---|---|---|---|---|---|---|---|---|
| BR-REC-01 | Quản lý dữ liệu gốc nguyên liệu | Duy trì danh sách, đơn vị cơ sở và thông tin chi phí nguyên liệu. | W22, W23, `ADMIN`. | Tạo/sửa danh mục nguyên liệu tách biệt với nhập số lượng (BF-030). | — | BF-028 | `apps/api/src/modules/ingredient/ingredient.service.ts:212-235` | VERIFIED_STATIC |
| BR-REC-02 | Quản lý phiên bản công thức pha chế | Lưu nhiều phiên bản công thức cho sản phẩm pha chế và kích hoạt đúng một phiên bản áp dụng. | W18, W19, W21, `ADMIN`. | `activateVersion` chuyển phiên bản hiệu lực và tính lại chi phí ước tính. | — | BF-026 | `apps/api/src/modules/recipe/recipe.service.ts:345-379` | VERIFIED_STATIC |
| BR-REC-03 | Quản lý topping qua API | `ADMIN` thêm, sửa hoặc gỡ lựa chọn bán kèm qua endpoint topping. | API-only E056–058. | Cập nhật `Topping` và thành phần định mức. | Chưa xác nhận UI quản trị/chọn topping (`ISS-029`, `ISS-037`). | BF-027 | `apps/api/src/modules/recipe/recipe.route.ts:58-58` | VERIFIED_STATIC |

---

## 7. Giá vốn (`BR-COST`)

> Ghi chú kiến trúc: Hệ thống **không có module giá vốn độc lập**; logic tính và ghi nhận chi phí nằm rải rác ở nhập kho, công thức, xuất dùng/hao hụt, nhận hàng mua và dashboard.

| Rule ID | Tên quy tắc | Mô tả tự nhiên | Điều kiện áp dụng | Hành vi thực tế | Ngoại lệ | Flow ID | Bằng chứng mã nguồn | Xác minh |
|---|---|---|---|---|---|---|---|---|
| BR-COST-01 | Bình quân gia quyền khi nhập và tính lại sản phẩm | Nhập kho trực tiếp hoặc nhận hàng mua cập nhật giá vốn bình quân và tính lại chi phí sản phẩm liên quan. | BF-030, BF-054. | Tính bình quân dựa trên lượng nhập và đơn giá quy đổi; cập nhật lại `Product` liên quan. | — | BF-030, BF-054 | `apps/api/src/modules/ingredient/ingredient.service.ts:351-524`; `apps/api/src/modules/purchase/purchase.repository.ts:286-702` | VERIFIED_STATIC |
| BR-COST-02 | Chi phí xuất dùng và hao hụt theo lô | Xuất dùng nội bộ và hao hụt cộng giá trị theo từng lô bị trừ, giữ nguyên giá vốn bình quân. | BF-032, BF-033, BF-040. | Ghi đơn giá lô và giá trị tiêu hao vào `InventoryTransaction`. | Mô phỏng bán hàng (`BF-040`) cũng ghi tiêu hao giống bán thật. | BF-032, BF-033, BF-040 | `apps/api/src/modules/ingredient/ingredient-internal-use.service.ts:42-51`; `apps/api/src/modules/simulate-sale/simulate-sale.repository.ts:757-923` | VERIFIED_STATIC |
| BR-COST-03 | Tổng hợp chi phí trên báo cáo kinh doanh | Dashboard phân tích tách doanh thu, tiền thu, giá vốn và tiêu hao theo từng phần. | W17 `/admin/dashboard`. | Đọc từ `Order`, `Payment`, dòng bán, `InventoryTransaction`. | Khác phạm vi giá vốn khi có `REMAKE` và khác tập dòng khi danh mục thay đổi (`ISS-010`). | BF-061 | `apps/api/src/modules/dashboard/dashboard.route.ts:19-27` | VERIFIED_STATIC |

---

## 8. Nhà cung cấp (`BR-SUP`)

| Rule ID | Tên quy tắc | Mô tả tự nhiên | Điều kiện áp dụng | Hành vi thực tế | Ngoại lệ | Flow ID | Bằng chứng mã nguồn | Xác minh |
|---|---|---|---|---|---|---|---|---|
| BR-SUP-01 | Quản lý hồ sơ nhà cung cấp | `ADMIN` tạo, sửa, ngưng hoạt động nhà cung cấp dùng cho mua hàng. | W30 `/admin/suppliers`. | Chỉ đối tác `ACTIVE` chưa xóa mới đủ điều kiện gán/gửi PO. | — | BF-042 | `apps/api/src/modules/supplier/supplier.route.ts:22-22` | VERIFIED_STATIC |
| BR-SUP-02 | Liên kết nguồn cung và bằng chứng | Quản lý quy cách, giá, mức đặt tối thiểu và bằng chứng cung ứng cho từng mặt hàng/đối tác. | W30, E161–E168. | Lưu `SupplierProduct` và bằng chứng cung ứng dùng khi duyệt PR (BF-048) và gửi PO (BF-050). | — | BF-043 | `apps/api/src/modules/supplier/supplier.route.ts:61-88` | VERIFIED_STATIC |
| BR-SUP-03 | Ngưỡng hạn dùng dự thảo | Tra cứu và lưu yêu cầu hạn sử dụng cho hàng mua ở trạng thái dự thảo. | API-only E116–E117. | Chỉ lưu `DRAFT`, chưa có bước phê duyệt chính sách. | Chưa xác minh caller UI (`ISS-024`, `ISS-037`). | BF-044 | `apps/api/src/modules/purchase/purchase.route.ts:119-119` | VERIFIED_STATIC |

---

## 9. Yêu cầu mua và đơn mua (`BR-PUR`)

| Rule ID | Tên quy tắc | Mô tả tự nhiên | Điều kiện áp dụng | Hành vi thực tế | Ngoại lệ | Flow ID | Bằng chứng mã nguồn | Xác minh |
|---|---|---|---|---|---|---|---|---|
| BR-PUR-01 | Lập, tìm nguồn và giữ chờ PR | PR mới ở trạng thái `PENDING`, chưa cộng kho; nếu thiếu nguồn đủ điều kiện thì lưu phiếu giữ chờ. | W27, W29, W34, W35. | `create` lập PR có nguồn; `createSourcingHold` giữ chờ; `assignSupplier`/`selectSupplier` gắn hoặc đổi đối tác. | Web có nhánh đề nghị cho `STAFF` nhưng API giới hạn `ADMIN` (`ISS-014`). Chưa xác minh nút xóa UI (`ISS-025`). | BF-045, BF-046 | `apps/api/src/modules/purchase/purchase.service.ts:334-398`; `apps/api/src/modules/purchase/purchase-order.service.ts:396-517` | VERIFIED_STATIC |
| BR-PUR-02 | Gộp nhu cầu trước duyệt và gom lập PO sau duyệt | Tách hai bước: gộp PR `PENDING` thành PR mới (nguồn `MERGED`) khác với gom PR `APPROVED` vào một PO. | W34, W35, API gom. | `aggregateIndependentDemand` so tập ID/người/lý do; `consolidateApprovedRequestsToOrder` nâng lượng theo MOQ/quy cách làm tròn. | PO gom chỉ trỏ một PR ở đầu đơn, các nguồn phụ lưu trong sự kiện (`ISS-013`). | BF-047, BF-049 | `apps/api/src/modules/purchase/purchase-order.service.ts:1218-1323`; `apps/api/src/modules/purchase/purchase-order.service.ts:736-936` | VERIFIED_STATIC |
| BR-PUR-03 | Xét duyệt yêu cầu mua theo bằng chứng cung ứng | Duyệt/từ chối PR yêu cầu đối chiếu `currentSupplyEvidence` trên từng dòng. | W35, `ADMIN`. | Chuyển `PENDING` → `APPROVED` hoặc `REJECTED`; từ chối xóa đề xuất liên quan. | Web có nút hủy cho PR đã duyệt/đã gửi, nhưng API `reject` chỉ nhận `PENDING` (`ISS-009`). | BF-048 | `apps/api/src/modules/purchase/purchase.service.ts:401-700` | VERIFIED_STATIC |
| BR-PUR-04 | Soạn, sửa và gửi PO qua SMTP | Gửi đơn mua chỉ thực hiện từ PO (PR chỉ xem trước, send/retry trả 409) khi `PURCHASE_ORDER_SMTP_ENABLED=YES`. | PO `CREATED`, PR trực tiếp `APPROVED`, `recipientRevision` và `previewHash` khớp. | Ghi `SUBMISSION_RESERVED` (`DISPATCH_UNKNOWN`) trước, gọi SMTP sau commit; chỉ đặt `SMTP_ACCEPTED`/`SMTP_SUBMITTED` khi `accepted` chứa email đích và `rejected` rỗng. | Cờ bật, tài khoản thực tế, kết quả chuyển phát chưa xác minh (`PARTIAL`, `ISS-032`). | BF-050 | `apps/api/src/modules/purchase/purchase-order.service.ts:545-687`; `apps/api/src/modules/email/email.controller.ts:5-14` | PARTIAL |
| BR-PUR-05 | Điều phối thử không liên hệ nhà cung cấp | Lưu trạng thái gửi thử hoặc chưa rõ kết quả để kiểm tra quy trình mà không gọi SMTP. | API-only E142, `ADMIN`. | Ghi `PurchaseDispatchAttempt`, sự kiện và đổi trạng thái PO. | Trạng thái sau thử chặn gửi email thật lần đầu (`ISS-016`, `ISS-037`). | BF-051 | `apps/api/src/modules/purchase/purchase-order.service.ts:950-976` | VERIFIED_STATIC |
| BR-PUR-06 | Ghi nhận phản hồi đối tác và yêu cầu hủy PO | `ADMIN` ghi nhận thủ công đối tác đồng ý/từ chối hoặc yêu cầu hủy PO; không tự xác thực đối tác. | W34, W35. | `confirm` bị chặn khi chưa rõ kết quả gửi; `DISPATCH_UNKNOWN` chỉ cho `reject` nếu không còn `SUBMISSION_RESERVED` và chưa nhận hàng. Hủy PO có thể ở trạng thái chờ chính sách. | Màn hình chi tiết PR giới hạn dòng nguyên liệu khác màn hình quản lý mua (`ISS-014`). | BF-052, BF-053 | `apps/api/src/modules/purchase/purchase-order.service.ts:986-1146` | VERIFIED_STATIC |

---

## 10. Nhận hàng và đối chiếu (`BR-RCV`)

| Rule ID | Tên quy tắc | Mô tả tự nhiên | Điều kiện áp dụng | Hành vi thực tế | Ngoại lệ | Flow ID | Bằng chứng mã nguồn | Xác minh |
|---|---|---|---|---|---|---|---|---|
| BR-RCV-01 | Nhận hàng mua theo PO hoặc PR | Ghi nhận thực nhận tạo `GoodsReceipt`, cộng tồn/lô, tính lại giá vốn và phát `PURCHASE_RECEIVED`. | `STAFF`/`ADMIN` tại W34/W35. | Có unique index `GoodsReceipt.idempotencyKey`; PO gom ánh xạ về dòng đại diện và kiểm tra PR đầu đơn. | `PATCH` nhận theo PR khác bước xét hạn `DRAFT` của `POST` theo PO; `STAFF` bị hạn chế ở UI với hàng đóng gói nhưng hàm ghi chưa chặn tương tự (`ISS-014`, `ISS-026`). | BF-054 | `apps/api/src/modules/purchase/purchase-order.service.ts:1326-1378`; `apps/api/src/modules/purchase/purchase.repository.ts:286-702` | VERIFIED_STATIC |
| BR-RCV-02 | Ghi sai lệch và đề nghị nhận vượt | Sai lệch giao hàng được ghi hồ sơ riêng; giao vượt tạo đề nghị sửa đổi `PENDING_POLICY`. | W34, `STAFF`/`ADMIN`. | Không coi đề nghị sửa đổi là quyền nhập kho vượt. | Chưa thấy điểm ra quyết định cuối cho giao vượt (`PARTIAL`, `ISS-033`). | BF-055 | `apps/api/src/modules/purchase/purchase-order.service.ts:1157-1182`; `apps/api/src/modules/purchase/purchase-order.service.ts:1380-1404` | PARTIAL |
| BR-RCV-03 | Trả hàng nhà cung cấp | Lập bút toán trả hàng vật lý sau khi đã nhận; chưa tự động tất toán công nợ. | W34, `ADMIN`. | Giảm tồn/ghi trả hàng; công nợ vẫn `UNSETTLED`. | — | BF-056 | `apps/api/src/modules/purchase/purchase-order.service.ts:1425-1448` | VERIFIED_STATIC |
| BR-RCV-04 | Đối chiếu hóa đơn, ghi trả và đóng PR tách rời | Ba thao tác độc lập: đối chiếu hóa đơn (`MATCHED`/`DISPUTED`), ghi đã trả (`PAID`) và đóng PR (`COMPLETED`). | W34, W35, `ADMIN`. | Đối chiếu không cấp quyền tài chính (`financialApproval=NOT_GRANTED`). Ghi trả lấy `receivedAmount` trên PR. | Không bắt buộc `MATCHED` trước `markPaid` hoặc `PAID` trước `complete`; API có thể ghi lặp ngày/ghi chú (`ISS-015`). | BF-057, BF-058 | `apps/api/src/modules/purchase/purchase-order.service.ts:1492-1536`; `apps/api/src/modules/purchase/purchase.service.ts:816-834` | VERIFIED_STATIC |

---

## 11. Agent và tự động hóa (`BR-AGT`)

| Rule ID | Tên quy tắc | Mô tả tự nhiên | Điều kiện áp dụng | Hành vi thực tế | Ngoại lệ | Flow ID | Bằng chứng mã nguồn | Xác minh |
|---|---|---|---|---|---|---|---|---|
| BR-AGT-01 | Quét kho chủ động, định kỳ và theo sự kiện | Agent quét kho theo yêu cầu `ADMIN`, theo lịch worker, khi khởi động API hoặc sau sự kiện kho đã commit. | W22, cron, CLI worker, `scanCommittedBusinessEvent`. | Ghi `AgentLog`, cờ trạng thái và kích hoạt nhánh đánh giá phù hợp. | Lịch worker và startup API khác nhau (`ISS-028`). Thông báo an toàn khi chỉ có `RECOMMENDED` cần kiểm (`ISS-017`). | BF-063, BF-064, BF-065 | `apps/agent/src/services/agent.service.ts:855-899`; `apps/agent/src/worker.ts:27-51`; `apps/agent/src/services/restricted-analysis.ts:399-405` | VERIFIED_STATIC |
| BR-AGT-02 | Khôi phục cảnh báo tồn và tự tạo PR chờ duyệt | Hệ thống định kỳ khôi phục cảnh báo chờ; chỉ tự tạo PR chờ duyệt khi cờ `AGENT_AUTO_PENDING_PR` cho phép và đủ bằng chứng. | Nền khởi động/định kỳ; API nội bộ agent. | Không tự đặt hàng (chỉ tạo PR `PENDING` kèm log trong cùng transaction). | Chưa xác minh cấu hình bật thực tế (`PARTIAL`, `ISS-034`). | BF-066, BF-073 | `apps/agent/src/services/restricted-analysis.ts:502-542`; `apps/api/src/modules/agent/agent.route.ts:99-196` | PARTIAL |
| BR-AGT-03 | Phân tích nguy cơ thiếu hàng và gợi ý nhập | Chạy phiên phân tích hàng đợi nền để đối chiếu tồn với nhu cầu/nguồn cung; API sinh khuyến nghị mua. | W27, E028–E029. | Lưu checkpoint phiên, trả kết quả phân tích hoặc `AgentLog` khuyến nghị; hỗ trợ thử lại mục lỗi (BF-068). | Bộ lọc ngắn hạn ≤7 ngày có thể bỏ sót mục cần cảnh báo (`ISS-017`). | BF-067, BF-068, BF-069 | `apps/agent/src/services/inventory-analysis-session.ts:315-354`; `apps/agent/src/services/agent.service.ts:2169-2229` | VERIFIED_STATIC |
| BR-AGT-04 | Đề xuất mua từ khuyến nghị chỉ lưu V1 | Lệnh chuyển từ nhật ký khuyến nghị chặn `CONVERTED_TO_PR`, kiểm điều kiện cung ứng và lưu `AgentPurchaseProposal` V1. | API-only E030, `ADMIN`. | Giao dịch `Serializable` tạo/kiểm mã băm `proposalId = recommendation-<logId>`; trả HTTP 202. | Không trực tiếp tạo PR và không đổi `AgentLog` sang `CONVERTED_TO_PR` dù tên nghiệp vụ gợi ý vậy (`ISS-018`). | BF-070 | `apps/agent/src/services/agent.service.ts:2258-2286`; `apps/api/src/modules/agent/purchase-proposal.service.ts:161-174` | VERIFIED_STATIC |
| BR-AGT-05 | Kiểm soát phiên bản và xem xét phương án mua | Phiên quét đề xuất mua (BF-071) quản lý phiên bản, phê duyệt/từ chối và thực thi qua `purchase-proposal` (BF-074), hiển thị theo từng bước (BF-075) và tự tiếp tục nền mỗi 10s (BF-076). | W34, W37, API nội bộ, worker tick 10s. | Chặn thực thi sai phiên bản hoặc chưa duyệt; cho thử lại/loại mặt hàng lỗi ở BF-072. | Giới hạn 100 mục tổng hợp (`ISS-027`). Liên kết/cấu hình graph và caller đầy đủ chưa xác minh (`PARTIAL`, `ISS-035`). | BF-071, BF-072, BF-074, BF-075, BF-076 | `apps/api/src/modules/agent/purchase-proposal.service.ts:284-338`; `apps/api/src/modules/agent/graph-purchasing-admin.ts:246-305` | PARTIAL |
| BR-AGT-06 | Tra cứu nhật ký và kiểm chứng lần chạy agent | `ADMIN` đọc nhật ký, lần chạy, tóm tắt và gọi kiểm chứng workflow theo nguyên liệu. | W37–W39, E207. | Đọc tối đa 1.000 log gần nhất từ Agent; kiểm chứng có thể trả `MODE_UNAVAILABLE`. | Chưa xác nhận nút UI gọi `verifyWorkflow()` và chế độ khả dụng (`PARTIAL`, `ISS-036`). | BF-077, BF-078 | `apps/agent/src/services/agent.service.ts:2038-2077`; `apps/api/src/modules/agent/agent-frontend-summary.route.ts:835-843` | PARTIAL |

---

## 12. Thông báo, cấu hình và giám sát (`BR-NTF`)

| Rule ID | Tên quy tắc | Mô tả tự nhiên | Điều kiện áp dụng | Hành vi thực tế | Ngoại lệ | Flow ID | Bằng chứng mã nguồn | Xác minh |
|---|---|---|---|---|---|---|---|---|
| BR-NTF-01 | Quản lý hộp thư đặt hàng và cấu hình hệ thống | `ADMIN` xác minh/kích hoạt/đổi credential hộp thư gửi PO và cập nhật cờ thiết lập vận hành dùng chung. | W42 `/admin/system-settings`. | Xác minh SMTP tách biệt với việc gửi PO thành công; `upsertSetting` ghi `SystemSetting`. | Chưa xác minh thời điểm worker nhận cờ thiết lập mới (`ISS-038`). | BF-059, BF-060 | `apps/api/src/modules/email-account/email-account.route.ts:21-25`; `apps/api/src/modules/system-setting/system-setting.service.ts:100-145` | VERIFIED_STATIC |
| BR-NTF-02 | Tổng hợp thông báo và dấu đọc cục bộ | Chuông và W43 gom tin kho, đơn, PR và `AgentLog` theo vai trò; dấu đọc lưu `localStorage` riêng trên trình duyệt. | `STAFF`/`ADMIN` (chỉ `ADMIN` thấy PR và log). | Chuông tải mỗi 5s, lấy mẫu theo ngưỡng giới hạn; W43 sắp xếp giảm dần theo thời gian. | Cả hai lọc `status === 'CONFIRMED'` trong khi API trả `PROCESSING` (`ISS-003`). Khác phạm vi đếm và dấu đọc tái diễn (`ISS-021`). | BF-062 | `apps/web/src/components/admin/NotificationPanel.tsx:28-542`; `apps/web/src/pages/admin/AdminNotificationsPage.tsx:44-183` | VERIFIED_STATIC |
| BR-NTF-03 | Giám sát tình hình kinh doanh theo vai trò | `STAFF` chỉ xem tóm tắt vận hành; `ADMIN` xem tài chính, sản phẩm, tồn, xu hướng và nhận định. | W17 `/admin/dashboard`. | Trả dữ liệu tổng hợp có cache theo phần. | Ngưỡng tồn và phạm vi `REMAKE`/danh mục cần đối chiếu (`ISS-010`, `ISS-020`). | BF-061 | `apps/api/src/modules/dashboard/dashboard.route.ts:19-27` | VERIFIED_STATIC |

---

## 13. Khôi phục, mô phỏng và xử lý ngoại lệ (`BR-EX`)

| Rule ID | Tên quy tắc | Mô tả tự nhiên | Điều kiện áp dụng | Hành vi thực tế | Ngoại lệ | Flow ID | Bằng chứng mã nguồn | Xác minh |
|---|---|---|---|---|---|---|---|---|
| BR-EX-01 | Khôi phục mật khẩu qua email token | Gửi mã đặt lại mật khẩu và cho phép đặt mật khẩu mới không cần phiên đang mở. | W05, W06. | Xác minh `resetToken` và hạn dùng trước khi cập nhật mật khẩu. | Giữ chung điểm chưa xác minh thu hồi JWT (`ISS-012`). | BF-004 | `apps/api/src/modules/auth/auth.service.ts:216-245` | VERIFIED_STATIC |
| BR-EX-02 | Xử lý sự cố, điều chỉnh và đối chiếu sổ kho | Sự cố nguyên liệu, sửa sổ nguyên liệu và đối chiếu tồn hàng đều tạo hồ sơ hoặc bút toán điều chỉnh độc lập, phát sự kiện sau commit. | W23, W27, W29. | Tách đối chiếu chỉ đọc, phiếu chờ duyệt và bút toán đảo (`compensate`). | — | BF-034, BF-035, BF-036 | `apps/api/src/modules/ingredient/ingredient-incident.service.ts:32-49`; `apps/api/src/modules/inventory/inventory-adjustment.service.ts:29-53` | VERIFIED_STATIC |
| BR-EX-03 | Mô phỏng bán hàng trừ kho thật và hoàn tác riêng | Mô phỏng trừ kho thật trong một transaction 60s (gọi `SIMULATION_CHANGED` sau commit); hoàn tác thực hiện riêng theo đợt hoặc giao dịch. | W33, `ADMIN`. | Xem trước không trừ kho; áp dụng ghi `SIMULATE_SALE` âm theo lô; hoàn tác bù trừ qua BF-041. | Mỗi lần `run` sinh UUID mới nên mất phản hồi rồi gửi lại có thể trừ hai lần (`ISS-002`). | BF-040, BF-041 | `apps/api/src/modules/simulate-sale/simulate-sale.repository.ts:307-341`; `apps/api/src/modules/simulate-sale/simulate-sale.service.ts:65-94` | VERIFIED_STATIC |
| BR-EX-04 | Tham chiếu chéo các nhánh khôi phục chuyên biệt | Các luồng khôi phục/bù trừ khác không tạo rollback kỹ thuật mà là nghiệp vụ riêng có dấu vết (đối soát bán, hoàn tiền, khôi phục SP, thu hồi/nhận lại lô, hủy/sai lệch/trả PO, phục hồi agent, tìm đơn tại quán). | Từng điều kiện riêng của mỗi nghiệp vụ. | Dẫn chiếu trực tiếp đến `BR-ORD-02`, `BR-ORD-06`, `BR-PAY-05`, `BR-CAT-04`, `BR-INV-05`, `BR-PUR-06`, `BR-RCV-02`, `BR-RCV-03`, `BR-AGT-02`, `BR-AGT-03`, `BR-AGT-05`. | Giữ nguyên trạng thái `PARTIAL` ở BF-018, BF-055, BF-066. | BF-013, BF-017, BF-018, BF-023, BF-037, BF-038, BF-053, BF-055, BF-056, BF-066, BF-068, BF-072, BF-080 | Xem các mục tương ứng ở trên và `docs/_work/phase3_preflight.md` phần B. | VERIFIED_STATIC / PARTIAL |
