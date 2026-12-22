# Phase 4.1 · Sổ tổng hợp vấn đề và phân loại sơ bộ

[Danh mục quy tắc nghiệp vụ](phase4_business_rules.md) · [Danh mục 83 Flow ID](phase2_flow_catalog.md) · [Preflight Phase 3](phase3_preflight.md) · [Bảng truy vết Phase 3](phase3_traceability.md) · [Checkpoint](checkpoint.md)

- **Phạm vi**: Gom toàn bộ `BR-Q01`–`BR-Q07`, `U01`–`U08`, `FIX_CANDIDATE`, 9 `PARTIAL`, mâu thuẫn tên nghiệp vụ vs hành vi thực tế và mâu thuẫn FE/BE/DB từ Phase 2–3.
- **Lưu ý nguồn dữ liệu**: Không tồn tại tệp riêng cho Phase 3.6 / Phase 3 Consolidation trong `docs/_work/`; dữ liệu tổng hợp lấy trực tiếp từ `phase2_flow_catalog.md`, `phase3_preflight.md`, `phase3_traceability.md` và các tệp `docs/business-flow/flows/BF-*.md`.
- **Nguyên tắc phân loại**: Không nâng `FIX_CANDIDATE` thành `CONFIRMED_BUG` khi chưa có bằng chứng xác nhận vi phạm yêu cầu hoặc bằng chứng runtime. **Runtime: `NOT_RUN`.**

---

## Thống kê phân loại sơ bộ

| Phân loại | Số lượng | Mã vấn đề | Ghi chú |
|---|---:|---|---|
| `FIX_CANDIDATE` | **3** | `ISS-001` – `ISS-003` | Có dấu hiệu sai lệch rõ trong mã nguồn, chưa sửa |
| `CONFIRMED_BUG` | **0** | — | Chưa đủ bằng chứng xác nhận vi phạm yêu cầu/runtime |
| `OPEN_QUESTION` | **14** | `ISS-004` – `ISS-017` | Chưa rõ yêu cầu nghiệp vụ hoặc chính sách mong đợi |
| `DESIGN_LIMITATION` | **11** | `ISS-018` – `ISS-028` | Giới hạn thiết kế hoặc khác biệt giữa các lớp hiện tại |
| `RUNTIME_UNVERIFIED` | **10** | `ISS-029` – `ISS-038` | Chưa có bằng chứng runtime/caller/cấu hình môi trường |
| **Tổng cộng** | **38** | **`ISS-001` – `ISS-038`** | Đã gộp các ghi nhận cùng nguyên nhân |

---

## Các vấn đề trùng lặp đã gộp

| Issue mới | Các mã/ghi nhận cũ đã gộp | Lý do gộp |
|---|---|---|
| `ISS-003` | BF-062 tại `AdminNotificationsPage` và `NotificationPanel` | Cùng một nguyên nhân lọc `status === 'CONFIRMED'` trong khi API trả `PROCESSING`. |
| `ISS-012` | Điểm JWT mở của BF-003, BF-004, BF-006, BF-007, BF-082 | Cùng một nguyên nhân: không có cơ chế thu hồi JWT phía server sau đăng xuất/đổi/reset mật khẩu/khóa tài khoản. |
| `ISS-013` | Điểm PO gom từ lượt 6 (BF-049), lượt 7 (BF-050, BF-052), lượt 8 (BF-054) | Cùng một nguyên nhân: đầu PO gom chỉ trỏ 1 PR gốc; nguồn phụ và lượng tăng do MOQ/làm tròn chưa được đối chiếu đồng bộ qua các bước. |
| `ISS-014` | Khác biệt phạm vi vai trò/loại hàng tại BF-046, BF-052, BF-054 | Cùng mẫu mâu thuẫn FE vs BE (`STAFF` vs `ADMIN`, nguyên liệu vs hàng đóng gói). |
| `ISS-020` | Điểm ngưỡng tồn (`<` vs `<=`) và hạn dùng của BF-029, BF-061, BF-062 | Cùng liên quan khác biệt định nghĩa trạng thái thấp/khả dụng giữa các điểm đọc. |
| `ISS-034` | `U04` + BF-066 (`PARTIAL`) + BF-073 (`PARTIAL`) | Cùng phụ thuộc cờ môi trường và tập cảnh báo đủ điều kiện khi tự động xử lý. |
| `ISS-035` | `U05` + BF-074 (`PARTIAL`) + BF-075 (`PARTIAL`) + BF-076 (`PARTIAL`) | Cùng phụ thuộc cấu hình graph, chuỗi caller nội bộ và tiếp tục phiên sau gián đoạn. |

---

## 1. `FIX_CANDIDATE` (3 vấn đề)

| Issue ID | Mã cũ | Flow ID | Mô tả hiện tượng | Bằng chứng hiện có | Giả định chưa xác minh | Phạm vi ảnh hưởng | Trạng thái |
|---|---|---|---|---|---|---|---|
| ISS-001 | FIX_CANDIDATE (BF-006) | BF-006 | API kiểm tra mật khẩu mới khác mật khẩu cũ trên chuỗi thô chưa `trim`, nhưng `bcrypt.hash` dùng `trimmedNew`. Client gọi thẳng API gửi chuỗi chỉ khác khoảng trắng hai đầu có thể nhận 200 và xóa `resetToken` dù mật khẩu hiệu lực không đổi. | `apps/api/src/modules/auth/auth.service.ts:111-141` (`changeUserPassword`) | UI web đã `trim` trước khi gửi. Chưa xác minh hành vi runtime và kỳ vọng khi hai lệnh đổi đồng thời. | Bảo mật tài khoản, tính nhất quán quy tắc đổi mật khẩu. | `FIX_CANDIDATE` |
| ISS-002 | FIX_CANDIDATE (BF-040) | BF-040, BF-041 | Mỗi lần chạy mô phỏng bán hàng (`run`) sinh UUID mới; API chưa có khóa chống trùng theo yêu cầu. Nếu lần đầu đã commit mà mất phản hồi rồi gửi lại, kho có thể bị trừ hai lần. | `apps/api/src/modules/simulate-sale/simulate-sale.service.ts:7-63`; `apps/api/src/modules/simulate-sale/simulate-sale.repository.ts:307-341` | UI đã khóa và yêu cầu đối soát thủ công. Chưa rõ yêu cầu có cần idempotency key xuyên yêu cầu ở API không. | Tồn kho thực, lịch sử `SIMULATE_SALE`. | `FIX_CANDIDATE` |
| ISS-003 | FIX_CANDIDATE (BF-062) | BF-062 | Hai màn hình thông báo (`NotificationPanel` và `AdminNotificationsPage`) lọc `status === 'CONFIRMED'` trong khi DB/API giữ `PROCESSING` và chỉ đặt `displayStatus = 'CONFIRMED'`. Nhánh tin đơn đã xác nhận bị bỏ qua. | `apps/web/src/components/admin/NotificationPanel.tsx:28-126`; `apps/web/src/pages/admin/AdminNotificationsPage.tsx:44-143`; `packages/database/prisma/schema/order.prisma:1-7` | Chưa xác nhận yêu cầu vận hành là muốn hiển thị nhóm `PROCESSING` hay bỏ hẳn nhánh `CONFIRMED`. | Hiển thị thông báo đơn bán cho `STAFF`/`ADMIN`. | `FIX_CANDIDATE` |

---

## 2. `OPEN_QUESTION` (14 vấn đề)

| Issue ID | Mã cũ | Flow ID | Mô tả hiện tượng | Bằng chứng hiện có | Giả định chưa xác minh | Phạm vi ảnh hưởng | Trạng thái |
|---|---|---|---|---|---|---|---|
| ISS-004 | BR-Q01 | BF-079, BF-010, BF-014, BF-015, BF-011 | Biểu mẫu đơn tại quán cho phép địa chỉ rỗng; hàm tính phí coi chuỗi rỗng là vùng tỉnh và tính 50.000đ nếu đơn dưới 500.000đ. Các bước thanh toán/hiển thị không loại phí này. | `apps/web/src/features/sales/SalesCreateOrder.tsx:194-215`; `apps/api/src/modules/order/shipping.service.ts:3-43` | Chưa có bằng chứng chính sách miễn phí giao/phí phục vụ riêng cho đơn tại quầy. | Tổng tiền đơn tại quán, doanh thu và thanh toán. | `OPEN_QUESTION` |
| ISS-005 | BR-Q02 | BF-010, BF-079, BF-080 | Trang `/checkout` của khách không gửi `requestId`; cơ chế chống trùng/tra lại đơn (`BF-080`) chỉ áp dụng cho đơn có `requestId` (tại quán). | `apps/web/src/pages/CheckoutPage.tsx:242-255`; `apps/api/src/modules/order/order.repository.ts:597-610` | Chưa có bằng chứng trùng đơn checkout thực tế; chưa rõ yêu cầu bảo vệ idempotency cho kênh khách. | Đơn hàng kênh khách, giữ tồn kho. | `OPEN_QUESTION` |
| ISS-006 | BR-Q03 | BF-012, BF-014 | Chuyển sang `COMPLETED` không bắt buộc mọi lần phải `PAID`; gửi sự kiện `ORDER_COMPLETED` còn đòi thiếu `stockDeductedAt` dù bước chuẩn bị đã gán trường này. | `apps/api/src/modules/order/order.service.ts:327-364`; `apps/api/src/modules/order/order.repository.ts:1013-1041` | Chưa rõ ý nghĩa mong muốn giữa hoàn tất phục vụ, hoàn tất thu và thời điểm phát sự kiện. | Trạng thái đơn bán, đối chiếu doanh thu/sự kiện. | `OPEN_QUESTION` |
| ISS-007 | BR-Q04 | BF-013, BF-083, BF-016 | Nhánh duyệt hủy sau tiêu hao đánh dấu cần hoàn nhưng không đóng giao dịch đang chờ như hủy trực tiếp. IPN thành công đến muộn vẫn ghi `PAID` + `REFUND_REQUIRED` trên đơn `CANCELLED`. | `apps/api/src/modules/order/order-operations.ts:125-129`; `apps/api/src/modules/payment/payment.repository.ts:351-382` | Chưa rõ quy trình mong đợi khi giao dịch đang mở hoặc tiền về muộn sau hủy. | Trạng thái thanh toán, công nợ hoàn tiền. | `OPEN_QUESTION` |
| ISS-008 | BR-Q05 | BF-011, BF-015 | UI `/my-orders` và trang kết quả hiện nút thanh toán lại theo điều kiện khác với điều kiện chặn HTTP 409 của `createAttemptSupersedingActive()` (khi còn `PENDING`/`EXPIRED`/`UNKNOWN`). | `apps/web/src/pages/MyOrdersPage.tsx:160-164`; `apps/api/src/modules/payment/payment.repository.ts:101-138` | Chưa rõ khi nào khách được phép tạo liên kết mới và khi nào phải chờ đối soát. | Trải nghiệm thanh toán trực tuyến, tránh trả trùng. | `OPEN_QUESTION` |
| ISS-009 | Traceability lượt 6 | BF-048 | Web có nút hủy cho PR đã duyệt hoặc có dấu hiệu đã gửi, nhưng API `reject` chỉ nhận `PENDING`. | `docs/_work/phase3_traceability.md` (Quy tắc dùng chung lượt 6) | Chưa xác nhận quy tắc hủy PR sau khi đã duyệt. | Quy trình mua hàng, trạng thái PR. | `OPEN_QUESTION` |
| ISS-010 | Traceability lượt 4 (SUPPORTING) | BF-061 | Dashboard có phạm vi giá vốn khác nhau khi có `REMAKE` và tập dòng khác nhau khi danh mục thay đổi. | `docs/business-flow/flows/BF-061-xem-tinh-hinh-kinh-doanh.md` (§6 E–I) | Chưa xác minh yêu cầu khớp tổng giữa các tab tài chính và sản phẩm. | Báo cáo doanh thu, giá vốn trên Dashboard. | `OPEN_QUESTION` |
| ISS-011 | Traceability lượt 1–2 (SUPPORTING) | BF-001, BF-005, BF-006 | Validation tên/SĐT khác nhau giữa UI và API; sửa hồ sơ gửi cả hai ô có thể ghi đè giá trị mới từ tab khác; `BF-006` thiếu `validateBody`. | `docs/_work/phase3_traceability.md` (Phase 3.2 lượt 1–2); `apps/api/src/modules/auth/auth.routes.ts:18-18` | Chưa xác minh có cần thống nhất điều kiện SĐT và khóa lạc quan khi sửa hồ sơ. | Dữ liệu hồ sơ người dùng, validate đầu vào. | `OPEN_QUESTION` |
| ISS-012 | JWT mở (BF-003/004/006/007/082) | BF-003, BF-004, BF-006, BF-007, BF-082 | Đăng xuất, đổi/reset mật khẩu hoặc khóa/đổi vai trò chỉ dọn phía client hoặc cập nhật DB; chưa thấy thu hồi JWT đang còn hạn ở thiết bị khác (ngoài việc middleware đọc lại DB). | `apps/web/src/contexts/AuthProvider.tsx:24-36`; `apps/api/src/modules/auth/auth.service.ts:111-141` | Chưa xác minh yêu cầu bảo mật có bắt buộc vô hiệu hóa mọi JWT cũ ngay khi đổi mật khẩu/đăng xuất. | Bảo mật phiên đăng nhập đa thiết bị. | `OPEN_QUESTION` |
| ISS-013 | PO gom (lượt 6–8) | BF-049, BF-050, BF-052, BF-054 | PO gom lưu nhiều nguồn PR trong sự kiện nhưng đầu đơn chỉ trỏ một PR. Lượng đặt có thể tăng do MOQ/làm tròn kiện chưa được đối chiếu lại với bằng chứng cung ứng; nhận hàng chỉ kiểm tra PR đầu đơn. | `docs/_work/phase3_traceability.md` (lượt 6–8); `apps/api/src/modules/purchase/purchase-order.service.ts:736-936` | Chưa xác minh trạng thái mong đợi của các PR nguồn phụ và quy tắc làm tròn khi gom. | Truy nguồn mua hàng, chống đặt trùng, nhận hàng PO gom. | `OPEN_QUESTION` |
| ISS-014 | Lệch FE/BE vai trò & loại hàng | BF-046, BF-052, BF-054 | `BF-046`: web có nhánh đề nghị cho `STAFF` nhưng API giới hạn `ADMIN`. `BF-052`: chi tiết PR giới hạn dòng nguyên liệu khác màn hình quản lý mua. `BF-054`: web giới hạn `STAFF` với hàng đóng gói nhưng hàm ghi chưa chặn tương tự. | `docs/_work/phase3_traceability.md` (lượt 5, 7, 8) | Chưa xác minh ma trận phân quyền chuẩn và phạm vi hỗ trợ hàng đóng gói ở từng màn hình. | Phân quyền mua/nhận hàng, tính nhất quán FE/BE. | `OPEN_QUESTION` |
| ISS-015 | Traceability lượt 8 | BF-057, BF-058 | Không thấy ràng buộc bắt buộc `MATCHED` trước khi ghi trả tiền (`markPaid`) hoặc `PAID` trước khi đóng PR (`complete`). API `markPaid` có thể ghi lặp ngày/ghi chú dù web chỉ hiện nút khi `UNPAID`. | `apps/api/src/modules/purchase/purchase-order.service.ts:1492-1536`; `apps/api/src/modules/purchase/purchase.service.ts:816-834` | Chưa rõ chính sách kế toán đối với hóa đơn còn chênh lệch, ghi lặp và đóng trước thanh toán. | Kiểm soát công nợ phải trả và đóng PR. | `OPEN_QUESTION` |
| ISS-016 | Traceability lượt 3 (SUPPORTING) | BF-051 | Điều phối thử đổi trạng thái PO làm chặn gửi email thật lần đầu và không tạo bằng chứng xác nhận của nhà cung cấp. | `apps/api/src/modules/purchase/purchase-order.service.ts:950-976` | Chưa rõ có yêu cầu dùng lại cùng PO sau khi điều phối thử không. | Kiểm thử gửi PO, quy trình đặt hàng. | `OPEN_QUESTION` |
| ISS-017 | Traceability lượt 5 (SUPPORTING) | BF-063, BF-067 | `BF-063`: cần kiểm tra thông báo "an toàn" khi chỉ có `RECOMMENDED`. `BF-067`: mục tiêu thiếu ngắn hạn ≤7 ngày có thể không trúng bộ lọc đầu vào; chưa rõ phạm vi dùng chung phiên theo mục đích và độ mới cache. | `docs/_work/phase3_traceability.md` (Phase 3.2 lượt 5) | Chưa xác nhận yêu cầu lọc mục tiêu ngắn hạn và hiển thị `RECOMMENDED`. | Độ chính xác cảnh báo tồn của Agent. | `OPEN_QUESTION` |

---

## 3. `DESIGN_LIMITATION` (11 vấn đề)

| Issue ID | Mã cũ | Flow ID | Mô tả hiện tượng | Bằng chứng hiện có | Giả định chưa xác minh | Phạm vi ảnh hưởng | Trạng thái |
|---|---|---|---|---|---|---|---|
| ISS-018 | Nghi vấn BF-070 | BF-070 | Tên nghiệp vụ là "Chuyển khuyến nghị thành yêu cầu mua" và kiểm tra chặn `CONVERTED_TO_PR`, nhưng đường thực tế chỉ lưu `AgentPurchaseProposal` V1 (HTTP 202), chưa tạo PR và chưa đổi `AgentLog.result` sang `CONVERTED_TO_PR`. | `apps/agent/src/services/agent.service.ts:2258-2286`; `apps/api/src/modules/agent/purchase-proposal.service.ts:161-174` | Chưa xác định bước nào đặt `CONVERTED_TO_PR` trong chuỗi. | Dễ gây hiểu nhầm giữa đề xuất V1 và PR chính thức. | `DESIGN_LIMITATION` |
| ISS-019 | Traceability lượt 1 (SUPPORTING) | BF-002 | `validUser()` chấp nhận thêm giá trị vai trò `USER`, trong khi enum `UserRole` và `verifySignedToken()` chỉ có `CUSTOMER`, `STAFF`, `ADMIN`. | `docs/_work/phase3_traceability.md` (Phase 3.2 lượt 1) | Chưa có bằng chứng phát sinh `USER` thực tế trong DB. | Kiểm tra vai trò xác thực (mã phòng thủ/thừa). | `DESIGN_LIMITATION` |
| ISS-020 | Khác biệt ngưỡng & hạn dùng | BF-029, BF-061, BF-062 | Thông báo kho loại bằng ngưỡng (`<`), Dashboard và agent tính thiếu từ bằng ngưỡng (`<=`). API lô độc lập xét `expirationEligible`, còn dữ liệu nguyên liệu xét thêm chất lượng. | `apps/api/src/modules/inventory/inventory.service.ts:90-105`; `packages/database/src/inventory-alert.ts:237-238` | Chưa xác nhận chính sách ngưỡng chuẩn có cần thống nhất hoàn toàn không. | Số đếm cảnh báo lệch giữa màn hình khi tồn bằng ngưỡng. | `DESIGN_LIMITATION` |
| ISS-021 | Giới hạn BF-062 | BF-062 | Chuông và W43 khác thời điểm tải, giới hạn mẫu và khóa gộp nên tổng số không thể đối chiếu trực tiếp. Dấu đọc lưu `localStorage` theo ID kho ổn định có thể giữ dấu cũ khi thiếu hàng tái diễn hoặc mất dấu khi "đọc tất cả" lúc mục tạm vắng. | `apps/web/src/components/admin/NotificationPanel.tsx:281-542`; `apps/web/src/pages/admin/AdminNotificationsPage.tsx:44-143` | Không có yêu cầu đồng bộ lịch sử đọc liên thiết bị. | Trải nghiệm theo dõi thông báo quản trị. | `DESIGN_LIMITATION` |
| ISS-022 | Kho lượt 4 (BF-030) | BF-030 | Yêu cầu nhập từ trang chi tiết kho thiếu UUID và chi phí so với schema nhập kho chuẩn. | `docs/_work/phase3_traceability.md` (Kho cần đối chiếu Phase 4) | Chưa xác nhận phản hồi lỗi thực tế lúc chạy. | Đường nhập kho từ chi tiết kho. | `DESIGN_LIMITATION` |
| ISS-023 | Kho lượt 4 (BF-033) | BF-033 | Web hao hụt xét tồn khả dụng, API xét `Q - R` và lượng lô. Có trường hợp quy đổi về 0 và gửi lại sau mất phản hồi tạo UUID mới mỗi lần. | `docs/_work/phase3_traceability.md` (Kho đối chiếu lượt 4) | Chưa xác nhận phản hồi thực tế khi vượt khả dụng hoặc gửi lặp. | Ghi nhận hao hụt nguyên liệu. | `DESIGN_LIMITATION` |
| ISS-024 | Giới hạn BF-044 | BF-044 | Thiết lập yêu cầu hạn dùng chỉ lưu `DRAFT`, chưa có bước phê duyệt chính sách. | `apps/api/src/modules/purchase/purchase.route.ts:119-119` | Chưa có caller UI xác nhận (`ISS-037`). | Chuẩn hạn dùng khi nhận hàng mua. | `DESIGN_LIMITATION` |
| ISS-025 | Traceability lượt 5 (BF-045) | BF-045 | Xác nhận API xóa PR nhưng chưa xác minh nút xóa trên UI và ràng buộc xóa với mọi liên kết dữ liệu. | `apps/api/src/modules/purchase/purchase.service.ts:836-841` | Chưa kiểm tra toàn bộ khóa ngoại thực tế trong DB. | Quản lý vòng đời PR. | `DESIGN_LIMITATION` |
| ISS-026 | Traceability lượt 8 (BF-054) | BF-054 | `PATCH` nhận theo PR chấp nhận `purchaseOrderId` nhưng không thấy cùng bước xét hạn `DRAFT` như `POST` theo PO. Nhánh replay mã đã nhận trả `isStockSafe=true` cố định, không phản ánh tồn hiện tại. | `apps/api/src/modules/purchase/purchase.repository.ts:286-702` | Chưa xác minh tình huống gọi thực tế. | Tính nhất quán nhận hàng qua hai endpoint. | `DESIGN_LIMITATION` |
| ISS-027 | Traceability lượt 9 (BF-071) | BF-071 | API tổng hợp phương án mua giới hạn 100 mục. | `docs/_work/phase3_traceability.md` (Điểm đối chiếu lượt 9) | Chưa xác minh trường hợp dữ liệu vượt 100 mục. | Khả năng mở rộng phiên quét mua lớn. | `DESIGN_LIMITATION` |
| ISS-028 | Lịch nền & phạm vi hết hạn | BF-019, BF-064 | `BF-019` chỉ áp dụng hết hạn cho payment chưa gửi provider. `BF-064` có lịch worker và hành vi startup API khác nhau. | `apps/api/src/modules/cron/cron.service.ts:60-69`; `apps/agent/src/worker.ts:27-51` | Chưa xác minh cấu hình lịch hiệu lực khi triển khai. | Hành vi tự động khi khởi động và chạy nền. | `DESIGN_LIMITATION` |

---

## 4. `RUNTIME_UNVERIFIED` (10 vấn đề)

| Issue ID | Mã cũ | Flow ID | Mô tả hiện tượng | Bằng chứng hiện có | Giả định chưa xác minh | Phạm vi ảnh hưởng | Trạng thái |
|---|---|---|---|---|---|---|---|
| ISS-029 | BR-Q06 | BF-008, BF-009, BF-027 | Có API topping (`E056–058`) nhưng chưa xác nhận thao tác UI chọn topping và chuyển lựa chọn vào đơn. | `apps/api/src/modules/recipe/recipe.route.ts:53-56`; `apps/web/src/pages/ProductDetailPage.tsx:258-274` | Không có bằng chứng UI khách hiện dùng API topping. | Nghiệp vụ bán kèm topping. | `RUNTIME_UNVERIFIED` |
| ISS-030 | BR-Q07 | BF-009 | Đọc lỗi `localStorage` trả rỗng, chưa bắt lỗi ghi tại effect; cờ thêm thành công gán trong updater state. | `apps/web/src/contexts/CartProvider.tsx:18-69` | Chưa xác minh hành vi trình duyệt chặn ghi hoặc khi thêm vượt tồn. | Giỏ hàng phía khách. | `RUNTIME_UNVERIFIED` |
| ISS-031 | U01, BF-018 (PARTIAL) | BF-018 | Ghi nhận hoàn thủ công và sổ hoàn qua API có kiểm tra chính sách và cổng thực thi riêng. | `apps/api/src/modules/payment/payment-refund.repository.ts:13-86` | Chưa biết chính sách, hạn mức, quyền gọi cổng hiệu lực và đối soát thực tế. | Hoàn tiền thực tế cho khách. | `RUNTIME_UNVERIFIED` |
| ISS-032 | U02, BF-050 (PARTIAL) | BF-050 | Có kiểm tra cờ `PURCHASE_ORDER_SMTP_ENABLED=YES`, tài khoản hoạt động và kết quả `SMTP_ACCEPTED` / `UNKNOWN`. | `apps/api/src/modules/purchase/purchase-order.service.ts:607-687`; `apps/api/src/modules/email/email.route.ts:6-13` | Chưa biết cờ bật/tài khoản thực tế, kết quả chuyển phát và caller khác của router email rời. | Gửi đơn mua ra bên ngoài. | `RUNTIME_UNVERIFIED` |
| ISS-033 | U03, BF-055 (PARTIAL) | BF-055 | Đề nghị sửa đổi khi giao vượt lưu trạng thái `PENDING_POLICY`. | `apps/api/src/modules/purchase/purchase-order.service.ts:1157-1182` | Chưa thấy điểm ra quyết định cuối và quyền cho phép nhập vượt. | Xử lý giao hàng vượt số lượng PO. | `RUNTIME_UNVERIFIED` |
| ISS-034 | U04, BF-066/BF-073 (PARTIAL) | BF-066, BF-073 | Có cơ chế khôi phục cảnh báo chờ và tự tạo PR `PENDING` khi bật `AGENT_AUTO_PENDING_PR`. | `apps/agent/src/services/restricted-analysis.ts:502-542`; `apps/api/src/modules/agent/agent.route.ts:99-196` | Chưa biết cấu hình môi trường thực tế và tập cảnh báo đủ điều kiện. | Tự động hóa cảnh báo và tạo PR chờ duyệt. | `RUNTIME_UNVERIFIED` |
| ISS-035 | U05, BF-074/BF-075/BF-076 (PARTIAL) | BF-074, BF-075, BF-076 | Có quản lý phiên bản đề xuất, quyết định từng bước và vòng lặp tiếp tục mỗi 10s. | `apps/api/src/modules/agent/purchase-proposal.service.ts:284-338`; `apps/api/src/modules/agent/graph-purchasing-admin.ts:246-305` | Chưa ghép đủ caller nội bộ, mọi mode rủi ro và kết quả tiếp tục qua nhiều lần gián đoạn. | Liên kết phân tích → phê duyệt → thực thi PR. | `RUNTIME_UNVERIFIED` |
| ISS-036 | U06, BF-078 (PARTIAL) | BF-078 | Client `verifyWorkflow()` và API HTTP có đăng ký; nhánh agent có `MODE_UNAVAILABLE`. | `apps/web/src/api/agentWorkspace.api.ts:20-23`; `apps/agent/src/server.ts:136-158` | Chưa tìm thấy thao tác UI gọi client và chưa biết chế độ khả dụng. | Kiểm chứng lần chạy agent. | `RUNTIME_UNVERIFIED` |
| ISS-037 | U07 (API-only) | BF-017, BF-027, BF-044, BF-051, BF-069, BF-070, BF-074, BF-078 | Các endpoint `E105`, `E056–058`, `E116–117`, `E142`, `E028–030`, `E209–212`, `E207` đã đăng ký trong API. | `docs/_work/phase2_flow_catalog.md` (phần B & C) | Chưa chứng minh người gọi thực tế hay UI ngoài web đã kiểm kê. | Xác định mức sử dụng và phạm vi kiểm thử. | `RUNTIME_UNVERIFIED` |
| ISS-038 | U08 (Môi trường chung), BF-060 | Toàn hệ thống (ưu tiên BF-024, BF-025, BF-060, BF-064) | Xác minh mới dừng ở phân tích tĩnh và SQL migration; chưa kiểm chứng runtime, biến môi trường, SMTP/VNPay/Cloudinary/LLM, worker đang chạy và thời điểm worker nhận cờ `SystemSetting` mới. | `docs/_work/phase2_flow_catalog.md` (phần C, U08); `apps/api/src/modules/system-setting/system-setting.service.ts:100-145` | Toàn bộ hành vi runtime và tích hợp bên ngoài chưa được kiểm thử. | Độ tin cậy xác minh toàn hệ thống. | `RUNTIME_UNVERIFIED` |

---

## Phạm vi cần xác minh trong Phase 4.2

1. **Ưu tiên 1 — Xác minh 3 `FIX_CANDIDATE`** (`ISS-001` BF-006, `ISS-002` BF-040, `ISS-003` BF-062): đối chiếu yêu cầu thực tế và bằng chứng tĩnh/kiểm thử cô lập để quyết định nâng lên `CONFIRMED_BUG`, giữ `DESIGN_LIMITATION` hoặc lên kế hoạch sửa.
2. **Ưu tiên 2 — Chốt chính sách nghiệp vụ cho nhóm `OPEN_QUESTION` ảnh hưởng tiền/đơn/kho** (`ISS-004`–`ISS-009`, `ISS-012`–`ISS-015`): phí tại quán, chống trùng checkout, điều kiện `COMPLETED`, tiền về muộn sau hủy, điều kiện thanh toán lại, hủy PR sau duyệt, thu hồi JWT, PO gom & làm tròn, ma trận vai trò/loại hàng và thứ tự đối chiếu/thanh toán/đóng PR.
3. **Ưu tiên 3 — Thu thập bằng chứng còn thiếu của 9 `PARTIAL`** (`ISS-031`–`ISS-036`, gắn `U01`–`U06`): đọc bổ sung tệp đã liệt kê ở `phase3_preflight.md` phần C khi cần và kiểm tra cấu hình/môi trường (`ISS-038`).
4. **Ưu tiên 4 — Đánh giá `DESIGN_LIMITATION` và caller API-only** (`ISS-018`–`ISS-028`, `ISS-037`): đặc biệt làm rõ tên vs hành vi `BF-070`, khác biệt ngưỡng tồn `<` vs `<=` (`ISS-020`) và `PATCH` nhận theo PR (`ISS-026`).

---

## Kết quả quyết định Phase 4.2 (`FIX` / `KEEP` / `DEFER`)

Xem phân tích đủ 10 điểm tại [phase4_validation.md](phase4_validation.md) và danh sách triển khai tại [phase4_fix_candidates.md](phase4_fix_candidates.md). **Runtime: `NOT_RUN`.**

- **Tổng cộng**: **41 mục** (`ISS-001`–`ISS-038` + `NEW-01`–`NEW-03`).
- **`FIX` (6)**: `NEW-01` (P0, BF-018), `ISS-001` (P0, BF-006), `ISS-002` (P0, BF-040), `ISS-003` (P1, BF-062), `ISS-018` (P1, BF-070 tài liệu/thông điệp), `NEW-02` (P2, BF-016 tài liệu).
- **`KEEP` (4)**: `ISS-019` (P2, BF-002), `ISS-021` (P2, BF-062), `ISS-024` (P2, BF-044), `ISS-028` (P2, BF-019/BF-064).
- **`DEFER` (31)**: `ISS-004`–`ISS-008`, `ISS-012`, `ISS-014`, `ISS-015` (P0); `ISS-009`–`ISS-011`, `ISS-013`, `ISS-017`, `ISS-020`, `ISS-022`, `ISS-023` (P1); `ISS-016`, `ISS-025`–`ISS-027`, `NEW-03` (P2); `ISS-029`–`ISS-038` (P3).

| Issue ID | Ưu tiên | Quyết định Phase 4.2 | Lý do ngắn / Bằng chứng còn thiếu |
|---|---|---|---|
| `NEW-01` | P0 | **`FIX`** | `executePaymentRefund()` ném 409 trong `try/catch` transport → `markTransportUnknown` + HTTP 502 (`payment-refund.service.ts:25-43`). |
| `ISS-001` | P0 | **`FIX`** | So khác mật khẩu cũ chưa `trim`, băm `trimmedNew` (`auth.service.ts:127-140`). |
| `ISS-002` | P0 | **`FIX`** | `run()` sinh UUID mới mỗi lần, thiếu `requestId` chống trừ kho thật 2 lần (`simulate-sale.service.ts:44-63`). |
| `ISS-003` | P1 | **`FIX`** | Lọc `CONFIRMED` thay vì `PROCESSING` ở `NotificationPanel.tsx:86` và `AdminNotificationsPage.tsx:122`. |
| `ISS-004` | P0 | **`DEFER`** | Chờ chốt chính sách phí đơn tại quán (`BR-Q01`). |
| `ISS-005` | P0 | **`DEFER`** | Chờ chốt yêu cầu idempotency checkout khách (`BR-Q02`). |
| `ISS-006` | P0 | **`DEFER`** | Chờ chốt quy tắc `COMPLETED` vs `PAID` và sự kiện `ORDER_COMPLETED` (`BR-Q03`). |
| `ISS-007` | P0 | **`DEFER`** | Giữ `PAID_AFTER_CANCEL`; chờ chốt đóng payment mở khi duyệt hủy sau tiêu hao (`BR-Q04`). |
| `ISS-008` | P0 | **`DEFER`** | Chờ chốt điều kiện hiện nút thanh toán lại (`BR-Q05`). |
| `ISS-009` | P1 | **`DEFER`** | Chờ chốt quy tắc hủy PR sau duyệt. |
| `ISS-010` | P1 | **`DEFER`** | Chờ chốt cách tính `REMAKE` trên Dashboard. |
| `ISS-011` | P1 | **`DEFER`** | Chờ chuẩn hóa validation FE/BE và khóa lạc quan hồ sơ. |
| `ISS-012` | P0 | **`DEFER`** | Chờ chốt yêu cầu thu hồi JWT đa thiết bị (`tokenVersion`). |
| `ISS-013` | P1 | **`DEFER`** | Chờ chốt thiết kế quan hệ N–N cho PO gom. |
| `ISS-014` | P0 | **`DEFER`** | Chờ chốt ma trận quyền `STAFF`/`ADMIN` và hàng đóng gói. |
| `ISS-015` | P0 | **`DEFER`** | Chờ chốt chính sách thứ tự đối chiếu → thanh toán → đóng PR *(hiệu chỉnh: `markPaid`/`complete` ở `purchase.service.ts:816-834`)*. |
| `ISS-016` | P2 | **`DEFER`** | Chờ xác nhận có cần dùng lại PO sau điều phối thử. |
| `ISS-017` | P1 | **`DEFER`** | Chờ chốt bộ lọc mục tiêu ngắn hạn ≤7 ngày và thông báo `RECOMMENDED`. |
| `ISS-018` | P1 | **`FIX`** | Cập nhật tên/tài liệu và thông điệp `BF-070`: chỉ lưu đề xuất V1, không tạo PR trực tiếp. |
| `ISS-019` | P2 | **`KEEP`** | `'USER'` không gây leo thang quyền. |
| `ISS-020` | P1 | **`DEFER`** | Chờ chốt quy ước ngưỡng `<` vs `<=` toàn hệ thống. |
| `ISS-021` | P2 | **`KEEP`** | Giới hạn dấu đọc `localStorage` ngoài phạm vi sửa hiện tại. |
| `ISS-022` | P1 | **`DEFER`** | Chờ kiểm runtime màn hình nhập từ chi tiết kho. |
| `ISS-023` | P1 | **`DEFER`** | Chờ kiểm runtime và đồng bộ chuẩn `requestId` hao hụt. |
| `ISS-024` | P2 | **`KEEP`** | API ngưỡng hạn dùng `DRAFT` đúng phạm vi hiện tại. |
| `ISS-025` | P2 | **`DEFER`** | Chờ kiểm caller UI và ràng buộc FK xóa PR. |
| `ISS-026` | P2 | **`DEFER`** | Chờ xác nhận endpoint `PATCH` nhận theo PR còn dùng song song. |
| `ISS-027` | P2 | **`DEFER`** | Giới hạn 100 mục phù hợp quy mô hiện tại; mở rộng khi cần. |
| `ISS-028` | P2 | **`KEEP`** | Chỉ hết hạn payment chưa gửi provider là thiết kế an toàn. |
| `ISS-029` | P3 | **`DEFER`** | Chưa xác minh runtime UI topping (`BR-Q06`). |
| `ISS-030` | P3 | **`DEFER`** | Chưa xác minh trình duyệt chặn `localStorage` (`BR-Q07`). |
| `ISS-031` | P3 | **`DEFER`** | Chưa có chính sách/cấu hình cổng hoàn tiền (`U01`, `BF-018`). *(Lỗi code đã tách ở `NEW-01`)*. |
| `ISS-032` | P3 | **`DEFER`** | Chưa xác minh cờ SMTP và chuyển phát thật (`U02`, `BF-050`). |
| `ISS-033` | P3 | **`DEFER`** | Chưa có điểm quyết định chính sách giao vượt (`U03`, `BF-055`). |
| `ISS-034` | P3 | **`DEFER`** | Chưa xác minh `AGENT_AUTO_PENDING_PR` runtime (`U04`, `BF-066/073`). |
| `ISS-035` | P3 | **`DEFER`** | Chưa kiểm end-to-end graph/resume 10s (`U05`, `BF-074/075/076`). |
| `ISS-036` | P3 | **`DEFER`** | Chưa rõ caller UI `verifyWorkflow()` và mode agent (`U06`, `BF-078`). |
| `ISS-037` | P3 | **`DEFER`** | Chưa xác minh caller thực tế cho endpoint API-only (`U07`). |
| `ISS-038` | P3 | **`DEFER`** | Chưa kiểm runtime env, dịch vụ ngoài và worker (`U08`). |
| `NEW-02` | P2 | **`FIX`** | Sửa `phase4_business_rules.md:85` thành `GET /api/payments/webhook/vnpay-ipn` (`payment.route.ts:30`). |
| `NEW-03` | P2 | **`DEFER`** | Bổ sung khung 16 mục cho 29 tệp CRITICAL khi nghiệm thu tài liệu cuối. |
