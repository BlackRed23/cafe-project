# FIX-0 — Source Remediation Plan (Preflight)

- **Ngày lập**: `2026-12-20`
- **Workspace**: `D:/KLTN/source/cafe-project`
- **Trạng thái**: **Chưa sửa mã nguồn, DB, cấu hình hoặc dependency.** Runtime: **`NOT_RUN`**.
- **Phạm vi**: `NEW-01` (`BF-018`), `ISS-001` (`BF-006`), `ISS-002` (`BF-040`), `ISS-003` (`BF-062`), và xác minh trách nhiệm nghiệp vụ `ISS-018` (`BF-070`).
- **Loại trừ**: `NEW-02` (`BF-016` / `BR-PAY-03`) đã `RESOLVED_DOC` ở Phase 6.1, không xử lý lại. Không tự sửa `ISS-018`.

---

## Bảng tổng hợp kết luận

| Issue ID | Hiện trạng | Nguyên nhân gốc | Có cần sửa? | Hậu quả nếu không sửa | Phương án | Phạm vi file | Tiêu chí nghiệm thu | FIX/KEEP/DEFER |
|---|---|---|---|---|---|---|---|---|
| **`NEW-01`** (`BF-018`) | **CÒN TỒN TẠI (hạ mức từ lỗi trực tiếp → lỗi defense-in-depth)**. Kiểm tra 409 vẫn nằm trong `try` tại `payment-refund.service.ts:29-31`, nhưng `payment-refund.repository.ts:99-101` (`beginDispatch`) đã chặn 409 trước đó khi chạy thật. | Duplicate guard tiền điều kiện (`CASH` / thiếu `providerTxnId` / `merchantRef`) đặt sai trong `try/catch` transport mạng. | **Có (ưu tiên thấp hơn P0 thực tế, nên sửa tối thiểu)** | Đường gọi thật có `beginDispatch` đã được chặn 409. Nếu `beginDispatch` bị bypass/mock/đổi logic sau này, lỗi 409 bị `catch` biến thành `UNKNOWN` và trả `502`. | Chuyển khối `if (!payment.providerTxnId \|\| !payment.merchantRef \|\| payment.method === PaymentMethod.CASH)` ra trước `try` trong `executePaymentRefund`. | `apps/api/src/modules/payment/payment-refund.service.ts` | Khi `CASH` hoặc thiếu mã provider đi qua `executePaymentRefund`, kể cả khi stub `beginDispatch`, luôn trả HTTP `409` và không gọi `markTransportUnknown`. | **`FIX`** |
| **`ISS-001`** (`BF-006`) | **CÒN TỒN TẠI 100%**. `auth.service.ts:135` so `input.currentPassword === input.newPassword` chưa `trim`, nhưng dòng `139` băm `trimmedNew`. | Không đồng nhất biến đầu vào giữa bước kiểm khác mật khẩu cũ và bước `bcrypt.hash`. | **Có (P0, sửa ngay)** | Client gọi thẳng API với `" Password1! "` khi mật khẩu cũ là `"Password1!"` nhận HTTP `200`, ghi lại DB dù mật khẩu hiệu lực không đổi. | Đổi dòng `135` thành `if (input.currentPassword === trimmedNew)`. | `apps/api/src/modules/auth/auth.service.ts` | `currentPassword = "Password1!"`, `newPassword = " Password1! "` trả HTTP `400`, DB không đổi. | **`FIX`** |
| **`ISS-002`** (`BF-040`/`BF-041`) | **CÒN TỒN TẠI 100%**. `simulate-sale.service.ts:47` sinh `randomUUID()` mới mỗi lần gọi `run()`, validator không nhận `requestId`. | Thiếu khóa chống trùng (`requestId` / idempotency key) cho thao tác trừ tồn kho thật `SIMULATE_SALE`. | **Có (P0, toàn vẹn tồn kho)** | Mất phản hồi mạng sau commit rồi gửi lại sẽ trừ tồn kho thật hai lần với 2 `scenarioId` khác nhau. | Bổ sung `requestId` tùy chọn tương thích ngược trong validator/service/repository; dùng khóa determinstic hoặc kiểm bản ghi đã tồn tại (cùng payload trả kết quả cũ, khác payload trả `409`). | `apps/api/src/modules/simulate-sale/simulate-sale.validator.ts`, `simulate-sale.service.ts`, `simulate-sale.repository.ts` | Gửi lặp cùng `requestId` và payload chỉ trừ kho 1 lần; cùng `requestId` khác payload trả `409`; không gửi `requestId` vẫn chạy bình thường. | **`FIX`** |
| **`ISS-003`** (`BF-062`) | **CÒN TỒN TẠI 100%**. `NotificationPanel.tsx:86` và `AdminNotificationsPage.tsx:122` vẫn lọc `"CONFIRMED"` trong khi enum DB là `PROCESSING`. | UI lọc theo nhãn hiển thị `displayStatus` thay vì giá trị enum DB/API `PROCESSING`. | **Có (P1, sai lệch hiển thị)** | Đơn ở trạng thái `PROCESSING` (đã xác nhận/thanh toán chờ pha chế) không bao giờ xuất hiện trong chuông và trang thông báo. | Đổi `"CONFIRMED"` → `"PROCESSING"` tại cả hai file UI. | `apps/web/src/components/admin/NotificationPanel.tsx`, `apps/web/src/pages/admin/AdminNotificationsPage.tsx` | Đơn `status = 'PROCESSING'` hiển thị ở cả `NotificationPanel` và `AdminNotificationsPage`. | **`FIX`** |
| **`ISS-018`** (`BF-070`) | **CÒN LỆCH TÊN VS HÀNH VI (chỉ xác minh, không tự sửa)**. Backend controller (`agent.controller.ts:58-59`) đã cố ý trả HTTP `202` `'Proposal saved. Review version/hash and approve through Backend.'`. `agent.service.ts:2258-2286` gọi `proposeFromRecommendation()` (chỉ lưu V1), không tạo PR và không gán `CONVERTED_TO_PR`. | Chuyển đổi kiến trúc từ tạo PR trực tiếp sang duyệt `AgentPurchaseProposal` V1 có phiên bản, nhưng tên URL/hàm/guard `CONVERTED_TO_PR` và thông báo lỗi fallback vẫn giữ tên cũ. | **Chờ người dùng quyết định** | Gây hiểu nhầm khi đọc tên hàm/route/lỗi fallback (`'Failed to create purchase request.'`), không gây lỗi tạo PR trái phép. | Trình 3 phương án cho người dùng chọn (xem §5); **không tự sửa**. | Không khóa phạm vi sửa trong FIX-0. | Người dùng chốt phương án giữ hành vi V1 (đồng bộ tên/thông báo) hay yêu cầu thay đổi nghiệp vụ tạo PR. | **`DEFER`** *(chờ quyết định người dùng)* |

---

## 1. `NEW-01` — `BF-018` (`BR-PAY-05`)

### Nhiệm vụ 1 — Xác minh hiện trạng
- **Trạng thái hiện tại**: **CÒN TỒN TẠI (ở mức defense-in-depth)**.
- **File, function, caller**:
  - Định nghĩa: `apps/api/src/modules/payment/payment-refund.service.ts:25-43` — `executePaymentRefund(paymentId, refundId, user)`.
  - Caller: `apps/api/src/modules/payment/payment.controller.ts:91`.
  - Dependency trực tiếp đã kiểm tra: `apps/api/src/modules/payment/payment-refund.repository.ts:81-118` — `beginDispatch()`.
- **Phát hiện quan trọng từ kiểm tra dependency**:
  - `beginDispatch()` dòng `99-101` **đã có kiểm tra**:
    ```ts
    if (payment.method === PaymentMethod.CASH || !payment.providerTxnId || !payment.merchantRef) {
        throw new HttpError(409, 'CASH chỉ xác nhận bằng biên nhận riêng; online cần mã giao dịch provider.');
    }
    ```
    trong transaction trước khi cập nhật `PaymentRefund.status = PROCESSING`.
  - Vì vậy, trong luồng chạy đầy đủ với DB thật, `executePaymentRefund()` nhận lỗi `409` từ `beginDispatch()` trước khi vào khối `try/catch` dòng `28-42`.
  - Tuy nhiên, dòng `29-31` trong `payment-refund.service.ts` **vẫn nằm trong khối `try/catch`**; nếu bị kích hoạt (do thay đổi `beginDispatch`, mock/stub trong unit test, hoặc gọi lại), khối `catch` dòng `38-42` sẽ gọi `markTransportUnknown(refund.id, error)` và ném `502 REFUND_OUTCOME_UNKNOWN`.
- **Nguyên nhân gốc**: Guard tiền điều kiện nghiệp vụ (`CASH`/thiếu định danh provider) đặt bên trong `try/catch` chỉ dành cho transport mạng (`submitProviderRefund`).
- **Điều kiện phát sinh**: `beginDispatch()` trả về payment `CASH` hoặc thiếu `providerTxnId`/`merchantRef` (chỉ xảy ra nếu `beginDispatch` bị bypass/sửa/mock).
- **Hậu quả thực tế**: Biến lỗi tiền điều kiện HTTP `409` thành `UNKNOWN` trong DB và HTTP `502`.
- **Đối chiếu Phase 4.2 & Review 5.1**: Cả hai đều đánh giá `FIX` (P0). Phân tích sâu dependency ở FIX-0 cho thấy rủi ro thực tế thấp hơn đánh giá ban đầu vì `beginDispatch()` đã chặn sớm, nhưng sửa vẫn hoàn toàn hợp lý (di chuyển 3 dòng ra trước `try`, rủi ro gần như bằng 0).

### Nhiệm vụ 2 — Phản biện phương án (10 câu hỏi bắt buộc)
1. **Có thực sự cần sửa không?** Có — sửa defense-in-depth, tránh bẫy phân loại sai 409→502 nếu `beginDispatch()` thay đổi hoặc được mock.
2. **Nếu không sửa thì hậu quả là gì?** Không lỗi trên đường thật hiện tại nhờ `beginDispatch:99`, nhưng dễ gây lỗi hồi quy nghiêm trọng (`UNKNOWN` + `502`) khi refactor hoặc test cô lập service.
3. **Giả định nào đang được sử dụng?** Giả định `beginDispatch()` luôn chạy trước và không bao giờ trả payment thiếu mã/CASH.
4. **Nếu giả định sai thì phương án có còn đúng không?** Có — chuyển kiểm tra ra trước `try` đảm bảo đúng kể cả khi `beginDispatch()` không chặn.
5. **Có cơ chế hiện tại đã giải quyết vấn đề không?** **Có một phần**: `payment-refund.repository.ts:99-101` đã chặn 409 trước khi vào `try`.
6. **Có phương án đơn giản hơn không?** Chuyển `if (...) throw new HttpError(409, ...)` ra ngay trước `try` (không thêm nhánh `instanceof` trong `catch`).
7. **Vì sao chọn phương án này?** Giữ phạm vi `try/catch` thuần túy cho transport mạng, diff chỉ ~3 dòng, dễ đọc và không nuốt lỗi nội bộ.
8. **Có ảnh hưởng nghiệp vụ hợp lệ khác không?** Không. Các giao dịch online hợp lệ có đủ `providerTxnId`, `merchantRef` vẫn đi vào `submitProviderRefund`.
9. **Có làm thay đổi API contract không?** Không.
10. **Có phát sinh file hoặc dependency không cần thiết không?** Không.

### Nhiệm vụ 3 — Scope Lock
- **Tệp bắt buộc sửa**: `apps/api/src/modules/payment/payment-refund.service.ts`.
- **Tệp chỉ cần đọc**: `apps/api/src/modules/payment/payment-refund.repository.ts`, `apps/api/src/modules/payment/payment.controller.ts`.
- **Tệp kiểm thử liên quan**: `apps/api/tests/payment-http.cafedb.cjs`, `apps/api/tests/payment-http-regression.cafedb.cjs`, `apps/api/tests/payment-recovery.cafedb.cjs` (hoặc unit test cô lập `executePaymentRefund`).
- **Tệp không được sửa**: `payment-refund.repository.ts`, `payment-provider.ts`, schema DB, routes, web UI.
- **API contract cần bảo toàn**: `POST /api/payments/:id/refunds/:refundId/execute`, mã lỗi `409` cho tiền điều kiện, `502 REFUND_OUTCOME_UNKNOWN` cho lỗi transport.
- **Quy tắc nghiệp vụ cần bảo toàn**: Chỉ `ADMIN` được gọi; lỗi mạng/timeout/response hỏng từ `submitProviderRefund` vẫn phải gọi `markTransportUnknown`.
- **Rủi ro hồi quy**: Thấp (không chạm nhánh transport).
- **Tiêu chí nghiệm thu**: `CASH` / thiếu `providerTxnId` / thiếu `merchantRef` trả `409`, không gọi `markTransportUnknown`. Lỗi ném từ `submitProviderRefund` vẫn gọi `markTransportUnknown` và trả `502`.

### Nhiệm vụ 4 — Kịch bản kiểm chứng (trước và sau sửa)
- **Hợp lệ**: Payment `VNPAY` đủ `providerTxnId` và `merchantRef` → gọi `submitProviderRefund`, ghi nhận kết quả qua `recordProviderResult`.
- **Lỗi tiền điều kiện**: Payment `CASH` hoặc thiếu `providerTxnId`/`merchantRef` (cả qua `beginDispatch` thật và stub `beginDispatch` trả payment lỗi) → HTTP `409`, `markTransportUnknown` không được gọi.
- **Lỗi transport**: `submitProviderRefund` ném timeout/Error → `markTransportUnknown` được gọi, trả `502 REFUND_OUTCOME_UNKNOWN`.
- **Không đủ quyền**: User khác `ADMIN` → HTTP `403`.
- **Toàn vẹn dữ liệu**: Trạng thái `PaymentRefund` không bị ghi sai sang `UNKNOWN` khi bị từ chối `409`.

---

## 2. `ISS-001` — `BF-006` (`BR-AUTH-05`)

### Nhiệm vụ 1 — Xác minh hiện trạng
- **Trạng thái hiện tại**: **CÒN TỒN TẠI 100%**.
- **File, function, caller**:
  - Định nghĩa: `apps/api/src/modules/auth/auth.service.ts:111-141` — `changeUserPassword(userId, input)`.
  - Caller: `apps/api/src/modules/auth/auth.controller.ts:75`.
- **Nguyên nhân gốc**: Dòng `127` tạo `const trimmedNew = input.newPassword.trim()`, nhưng dòng `135` so sánh `if (input.currentPassword === input.newPassword)` (chưa `trim`), sau đó dòng `139` lại băm `trimmedNew`.
- **Điều kiện phát sinh**: Client gửi `newPassword` bằng `currentPassword` kèm khoảng trắng đầu hoặc cuối (ví dụ `" Password1! "` khi mật khẩu hiện tại là `"Password1!"`).
- **Hậu quả thực tế**: API trả HTTP `200`, băm và cập nhật lại đúng mật khẩu hiệu lực cũ vào DB.
- **Đối chiếu Phase 4.2 & Review 5.1**: **Đồng thuận 100% (`FIX`, P0)**.

### Nhiệm vụ 2 — Phản biện phương án (10 câu hỏi bắt buộc)
1. **Có thực sự cần sửa không?** Có — lỗi logic tĩnh chắc chắn 100%.
2. **Nếu không sửa thì hậu quả là gì?** Vi phạm quy tắc nghiệp vụ `BR-AUTH-05` khi client gọi API trực tiếp không qua form web.
3. **Giả định nào đang được sử dụng?** Giả định mật khẩu hiện tại đã được chuẩn hóa (không chứa khoảng trắng hai đầu do `register`/`reset` cũng `trim`).
4. **Nếu giả định sai thì phương án có còn đúng không?** Có — nếu `currentPassword` thực sự có khoảng trắng hai đầu thì `input.currentPassword === trimmedNew` vẫn đúng vì chuỗi hiệu lực sau khi lưu sẽ khác chuỗi cũ.
5. **Có cơ chế hiện tại đã giải quyết vấn đề không?** Chỉ phía UI web (`trim` trước khi gửi); API chưa giải quyết.
6. **Có phương án đơn giản hơn không?** Đổi `input.newPassword` thành `trimmedNew` ở dòng `135` là tối thiểu nhất (không tốn thêm 1 lần `bcrypt.compare`).
7. **Vì sao chọn phương án này?** Sửa đúng 1 token, không đổi hiệu năng hay hành vi hợp lệ nào.
8. **Có ảnh hưởng nghiệp vụ hợp lệ khác không?** Không.
9. **Có làm thay đổi API contract không?** Không.
10. **Có phát sinh file hoặc dependency không cần thiết không?** Không.

### Nhiệm vụ 3 — Scope Lock
- **Tệp bắt buộc sửa**: `apps/api/src/modules/auth/auth.service.ts`.
- **Tệp chỉ cần đọc**: `apps/api/src/modules/auth/auth.controller.ts`.
- **Tệp kiểm thử liên quan**: `apps/api/tests/auth-security-rc1.test.cjs`, `apps/api/tests/auth-registration.test.cjs`.
- **Tệp không được sửa**: `auth.routes.ts` (giữ `ISS-011` ở trạng thái `DEFER`), `auth.validation.ts`, `apps/web/*`, schema DB.
- **API contract cần bảo toàn**: Endpoint đổi mật khẩu, mã lỗi `400` khi trùng mật khẩu cũ.
- **Quy tắc nghiệp vụ cần bảo toàn**: Kiểm tra mật khẩu hiện tại qua `bcrypt.compare`, kiểm tra độ dài 8–64 và độ phức tạp trên `trimmedNew`, hash `trimmedNew`.
- **Rủi ro hồi quy**: Gần như bằng 0.
- **Tiêu chí nghiệm thu**: `newPassword` trùng `currentPassword` sau `trim` trả HTTP `400`, DB không gọi `updatePassword`.

### Nhiệm vụ 4 — Kịch bản kiểm chứng (trước và sau sửa)
- **Hợp lệ**: `currentPassword = "Password1!"`, `newPassword = "Password2@"` → HTTP `200`, DB cập nhật hash mới.
- **Biên (tái hiện lỗi)**: `currentPassword = "Password1!"`, `newPassword = " Password1! "` → trước sửa trả `200`, sau sửa trả `400` và không cập nhật DB.
- **Trùng trực tiếp**: `currentPassword = "Password1!"`, `newPassword = "Password1!"` → HTTP `400`.
- **Sai mật khẩu hiện tại**: `currentPassword` không khớp hash → HTTP `400`.
- **Mật khẩu mới yếu / quá ngắn**: `trimmedNew` không đạt regex hoặc < 8 ký tự → HTTP `400`.

---

## 3. `ISS-002` — `BF-040`, `BF-041` (`BR-EX-03`)

### Nhiệm vụ 1 — Xác minh hiện trạng
- **Trạng thái hiện tại**: **CÒN TỒN TẠI 100%**.
- **File, function, caller**:
  - Validator: `apps/api/src/modules/simulate-sale/simulate-sale.validator.ts:32-60` (`simulateSaleSchema`).
  - Service: `apps/api/src/modules/simulate-sale/simulate-sale.service.ts:44-63` (`simulateSaleService.run`).
  - Repository: `apps/api/src/modules/simulate-sale/simulate-sale.repository.ts:307-341` (`applyScenario`).
  - Caller: `apps/api/src/modules/simulate-sale/simulate-sale.controller.ts:20`.
- **Nguyên nhân gốc**: `simulateSaleSchema` không nhận trường `requestId`, và `simulateSaleService.run()` luôn tạo `const scenarioId = randomUUID()` mới mà không kiểm tra yêu cầu đã commit trước đó.
- **Điều kiện phát sinh**: Client gửi lại cùng một yêu cầu mô phỏng sau khi mất phản hồi mạng, timeout proxy, hoặc retry API trực tiếp.
- **Hậu quả thực tế**: `applyScenario()` trừ tồn kho thật hai lần (tạo 2 `scenarioId` khác nhau).
- **Đối chiếu Phase 4.2 & Review 5.1**: **Đồng thuận 100% (`FIX`, P0)**.

### Nhiệm vụ 2 — Phản biện phương án (10 câu hỏi bắt buộc)
1. **Có thực sự cần sửa không?** Có — `SIMULATE_SALE` trừ tồn kho thật, rủi ro trừ kép là rủi ro toàn vẹn dữ liệu P0.
2. **Nếu không sửa thì hậu quả là gì?** Retry sau mất phản hồi làm sai lệch tồn kho thật và lịch sử giao dịch.
3. **Giả định nào đang được sử dụng?** Giả định có thể lưu/tra cứu `requestId` (hoặc suy ra `scenarioId` duy nhất từ `(userId, requestId)` + hash payload) mà không cần thay đổi schema Prisma nếu dùng convention hiện có trong `InventoryTransaction.notes` / advisory lock.
4. **Nếu giả định sai thì phương án có còn đúng không?** Trước khi code FIX-2 cần xác nhận cách lưu dấu `requestId` (bảng/cột hiện có vs marker trong `notes` + `pg_advisory_xact_lock`). Không thêm migration DB nếu chưa được duyệt.
5. **Có cơ chế hiện tại đã giải quyết vấn đề không?** Chỉ khóa UI phía web, không bảo vệ tầng API.
6. **Có phương án đơn giản hơn không?** Bổ sung `requestId?: string` tùy chọn (tương thích ngược) vào `simulateSaleSchema`, dùng `pg_advisory_xact_lock` theo `requestId` trong `applyScenario`, kiểm tra giao dịch đã tồn tại có cùng hash/dấu `scenarioId` hay không; nếu trùng payload trả kết quả cũ, nếu khác payload trả `409`.
7. **Vì sao chọn phương án này?** Bảo vệ ở tầng DB transaction nguyên tử, tương thích ngược hoàn toàn với caller cũ không gửi `requestId`.
8. **Có ảnh hưởng nghiệp vụ hợp lệ khác không?** Không, vì `requestId` là tùy chọn; không gửi vẫn chạy như cũ.
9. **Có làm thay đổi API contract không?** Mở rộng tương thích ngược (thêm trường tùy chọn `requestId?: string` vào request body; không đổi cấu trúc response).
10. **Có phát sinh file hoặc dependency không cần thiết không?** Không.

### Nhiệm vụ 3 — Scope Lock
- **Tệp bắt buộc sửa**:
  - `apps/api/src/modules/simulate-sale/simulate-sale.validator.ts`
  - `apps/api/src/modules/simulate-sale/simulate-sale.service.ts`
  - `apps/api/src/modules/simulate-sale/simulate-sale.repository.ts`
- **Tệp chỉ cần đọc**: `apps/api/src/modules/simulate-sale/simulate-sale.controller.ts`, `apps/api/src/modules/simulate-sale/simulate-sale.route.ts`.
- **Tệp kiểm thử liên quan**: `apps/web/tests/simulate-sale-restore.test.cjs` (và bổ sung unit/integration test API cho `requestId`).
- **Tệp không được sửa**: Schema Prisma (không tự tạo migration), các luồng `restore`/`restoreBatch`/`preview`, `apps/web` (trừ khi được duyệt mở rộng ở đợt sau).
- **API contract cần bảo toàn**: `POST /api/simulate-sale` giữ nguyên response shape và hành vi khi không có `requestId`.
- **Quy tắc nghiệp vụ cần bảo toàn**: Tất cả ngày áp dụng nguyên tử trong transaction 60s; không ghi đè marker `[sim-scenario:...]` / `[sim-date:...]`; `isPreview` vẫn bị chặn `400`.
- **Rủi ro hồi quy**: Trung bình (chạm transaction trừ tồn kho).
- **Tiêu chí nghiệm thu**: Hai lần gọi cùng `requestId` + cùng payload chỉ trừ tồn kho một lần; cùng `requestId` + khác payload trả `409`; hai request đồng thời cùng `requestId` không tạo 2 lần trừ.

### Nhiệm vụ 4 — Kịch bản kiểm chứng (trước và sau sửa)
- **Hợp lệ không có `requestId`**: Chạy bình thường, sinh `scenarioId` mới như cũ.
- **Hợp lệ có `requestId`**: Trừ tồn kho 1 lần, trả `scenarioId`.
- **Retry cùng `requestId` + cùng payload**: Không trừ thêm kho, trả kết quả đã commit.
- **Retry cùng `requestId` + khác payload**: Trả HTTP `409`, không trừ kho.
- **Đồng thời (concurrency)**: 2 request cùng `requestId` gửi song song → advisory lock tuần tự hóa, chỉ 1 transaction trừ kho.
- **Lỗi validation / thiếu tồn kho**: Transaction rollback, không giữ dấu `requestId` thành công giả.

---

## 4. `ISS-003` — `BF-062` (`BR-NTF-02`)

### Nhiệm vụ 1 — Xác minh hiện trạng
- **Trạng thái hiện tại**: **CÒN TỒN TẠI 100%**.
- **File, function, caller**:
  - `apps/web/src/components/admin/NotificationPanel.tsx:86` — `buildNotifications()`.
  - `apps/web/src/pages/admin/AdminNotificationsPage.tsx:122` — `AdminNotificationsPage()`.
- **Nguyên nhân gốc**: Cả hai lọc `status === "PENDING" || status === "CONFIRMED"` trong khi enum DB (`OrderStatus`) là `PENDING`, `PROCESSING`, `PREPARING`, `COMPLETED`, `CANCELLED`.
- **Điều kiện phát sinh**: Có đơn hàng ở trạng thái `PROCESSING` (đã thanh toán/xác nhận chờ pha chế).
- **Hậu quả thực tế**: Nhánh `CONFIRMED` vĩnh viễn không khớp dữ liệu thật, làm mất thông báo đơn `PROCESSING` trên cả chuông thông báo và trang W43.
- **Đối chiếu Phase 4.2 & Review 5.1**: **Đồng thuận 100% (`FIX`, P1)**.

### Nhiệm vụ 2 — Phản biện phương án (10 câu hỏi bắt buộc)
1. **Có thực sự cần sửa không?** Có — nhánh điều kiện sai enum khiến tính năng thông báo đơn đã xác nhận bị chết hoàn toàn.
2. **Nếu không sửa thì hậu quả là gì?** `STAFF`/`ADMIN` không thấy thông báo đơn `PROCESSING` trên chuông và trang thông báo.
3. **Giả định nào đang được sử dụng?** Giả định API trả `order.status` theo enum DB (`PROCESSING`) chứ không ghi đè thành `CONFIRMED`.
4. **Nếu giả định sai thì phương án có còn đúng không?** Nếu API nào trả `CONFIRMED` thì cần kiểm tra trước; thực tế Phase 4.2 đã đối chiếu `order.prisma` chỉ có `PROCESSING` (`displayStatus` mới là `CONFIRMED`).
5. **Có cơ chế hiện tại đã giải quyết vấn đề không?** Không.
6. **Có phương án đơn giản hơn không?** Đổi trực tiếp `"CONFIRMED"` → `"PROCESSING"` tại 2 dòng.
7. **Vì sao chọn phương án này?** Sửa tối thiểu 2 chuỗi hằng, giữ nguyên cấu trúc hiển thị (dòng 91 của `NotificationPanel.tsx` đã có sẵn tiêu đề `"Đơn hàng đang chờ xử lý"` cho nhánh khác `PENDING`).
8. **Có ảnh hưởng nghiệp vụ hợp lệ khác không?** Không. Đơn `PENDING` và thông báo `REMAKE` không đổi.
9. **Có làm thay đổi API contract không?** Không.
10. **Có phát sinh file hoặc dependency không cần thiết không?** Không.

### Nhiệm vụ 3 — Scope Lock
- **Tệp bắt buộc sửa**:
  - `apps/web/src/components/admin/NotificationPanel.tsx`
  - `apps/web/src/pages/admin/AdminNotificationsPage.tsx`
- **Tệp chỉ cần đọc**: `packages/database/prisma/schema/order.prisma`.
- **Tệp kiểm thử liên quan**: `apps/web/tests/agent-pr-notification.test.cjs` (hoặc thêm test kiểm tra `buildNotifications` với đơn `PROCESSING`).
- **Tệp không được sửa**: API orders, enum Prisma, logic `localStorage` dấu đọc (`ISS-021` là `KEEP`).
- **API contract cần bảo toàn**: Không đổi.
- **Quy tắc nghiệp vụ cần bảo toàn**: Giới hạn mẫu hiển thị và khóa gộp hiện tại (`ISS-021` giữ nguyên).
- **Rủi ro hồi quy**: Thấp (chỉ đổi giá trị so sánh trạng thái).
- **Tiêu chí nghiệm thu**: Đơn `PROCESSING` hiển thị ở cả chuông và trang W43; đơn `COMPLETED`/`CANCELLED`/`PREPARING` không hiển thị.

### Nhiệm vụ 4 — Kịch bản kiểm chứng (trước và sau sửa)
- **Đơn `PENDING`**: Hiển thị `"Đơn hàng mới chờ duyệt"` như cũ.
- **Đơn `PROCESSING` (biên lỗi)**: Trước sửa bị bỏ qua; sau sửa hiển thị ở cả `NotificationPanel` (`"Đơn hàng đang chờ xử lý"`) và `AdminNotificationsPage`.
- **Đơn `PREPARING`/`COMPLETED`/`CANCELLED`**: Không xuất hiện trong nhóm đơn chờ xử lý.
- **Thông báo `REMAKE` trên W43**: Vẫn hiển thị bình thường.

---

## 5. `ISS-018` — `BF-070` (`BR-AGT-04`) — Xác minh trách nhiệm nghiệp vụ (KHÔNG TỰ SỬA)

### Phát hiện từ mã nguồn hiện tại
- `apps/api/src/modules/agent/agent.controller.ts:54-63`:
  ```ts
  // Legacy URL now prepares a proposal only. It grants no approval/create authority.
  sendSuccess(res, 202, 'Proposal saved. Review version/hash and approve through Backend.', { proposal: result });
  ```
  - Catch fallback vẫn ghi `'Failed to create purchase request.'`.
- `apps/api/src/modules/agent/agent.route.ts:395`:
  - Route vẫn giữ đường dẫn cũ `POST /recommendations/:id/create-purchase-request`.
- `apps/agent/src/services/agent.service.ts:2258-2286`:
  - Hàm vẫn tên `createPurchaseRequestFromRecommendation()`, vẫn kiểm `if (log.result === 'CONVERTED_TO_PR')`, nhưng thực tế gọi `agentRepository.proposeFromRecommendation()` → chỉ gọi `submitPurchaseProposal()` (lưu `AgentPurchaseProposal` V1).
- `apps/agent/src/repositories/agent.repository.ts:260-285`:
  - Không tạo `PurchaseRequest`, không đổi `AgentLog.result` sang `CONVERTED_TO_PR`.

### Kết luận trách nhiệm nghiệp vụ
Đây **không phải bug thiếu code tạo PR vô tình**, mà là **chuyển đổi kiến trúc có chủ đích** (xác nhận bởi comment rõ ràng trong `agent.controller.ts:58` và HTTP `202` `'Proposal saved...'`). Phần lệch duy nhất là **tên lịch sử** (`BF-070`, URL, tên hàm, thông báo lỗi fallback, guard `CONVERTED_TO_PR`).

### Phương án trình người dùng quyết định
- **Phương án A (Khuyến nghị)**: Giữ nguyên hành vi lưu đề xuất V1 an toàn; chỉ đồng bộ tài liệu `BF-070` và (tùy chọn) sửa thông báo lỗi fallback `'Failed to create purchase request.'` → `'Failed to save purchase proposal.'`. **Không đổi URL/tên hàm** để tránh breaking change.
- **Phương án B**: Giữ nguyên cả code và tài liệu hiện tại (chấp nhận `KEEP` vì `agent.controller.ts:59` và `BF-070` đã nêu rõ hành vi V1).
- **Phương án C**: Đổi hành vi để tạo thẳng PR (không khuyến nghị vì phá vỡ kiểm soát duyệt theo version/hash của `BF-074`).

> **Chờ người dùng chốt Phương án A / B / C trước khi đụng vào bất kỳ tệp nào liên quan đến `ISS-018`.**

---

## 6. Thứ tự sửa đề xuất

1. **`ISS-001` (`BF-006`)**: Lỗi logic P0 chắc chắn 100%, sửa đúng 1 dòng trong `auth.service.ts`, rủi ro gần như bằng 0.
2. **`ISS-003` (`BF-062`)**: Lỗi sai enum P1 chắc chắn 100%, sửa 2 chuỗi hằng trong FE, không đụng DB/API.
3. **`NEW-01` (`BF-018`)**: Cải thiện defense-in-depth (chuyển guard 409 ra trước `try`), rủi ro rất thấp; lưu ý `beginDispatch` đã chặn sớm ở đường thật.
4. **`ISS-002` (`BF-040`)**: Phức tạp nhất trong 4 mục vì liên quan idempotency & transaction trừ tồn kho thật (3 file API + thiết kế cách lưu dấu `requestId` không cần migration DB). Làm cuối để kiểm chứng kỹ concurrency/retry.
5. **`ISS-018` (`BF-070`)**: Chờ người dùng chốt Phương án A/B/C trước khi thực hiện.
