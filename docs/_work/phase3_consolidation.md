# Phase 3.6 • Hợp nhất truy vết nghiệp vụ (Traceability Consolidation)

[Kiểm kê Phase 1](phase1_inventory.md) · [Danh mục Phase 2](phase2_flow_catalog.md) · [Preflight Phase 3.0](phase3_preflight.md) · [Bảng truy vết](phase3_traceability.md) · [Checkpoint](checkpoint.md)

- **Trạng thái Phase 3.6:** PASS (đối chiếu tài liệu tĩnh và kiểm tra liên kết/bằng chứng tự động).
- **Runtime:** `NOT_RUN`. Không sửa mã nguồn, database, cấu hình hoặc dependency.
- **Không tự nâng trạng thái xác minh.** Mọi lịch sử phát hiện vấn đề được bảo lưu nguyên trạng.

## 1. Kiểm tra danh mục (Baseline vs Thực tế)

Đối chiếu trực tiếp bằng script kiểm tra tự động trên `docs/_work/phase2_flow_catalog.md`, `docs/_work/phase3_traceability.md` và `docs/business-flow/flows/`:

| Chỉ tiêu | Baseline dự kiến | Thực tế kiểm chứng | Sai lệch |
|---|---:|---:|---|
| CORE | 27/27 | 27/27 (24 VERIFIED_STATIC, 3 PARTIAL) | 0 |
| SUPPORTING | 14/14 | 14/14 (13 VERIFIED_STATIC, 1 PARTIAL) | 0 |
| ADMINISTRATIVE | 13/13 | 13/13 (13 VERIFIED_STATIC, 0 PARTIAL) | 0 |
| AUTOMATED | 11/11 | 11/11 (9 VERIFIED_STATIC, 2 PARTIAL) | 0 |
| RECOVERY | 18/18 | 18/18 (15 VERIFIED_STATIC, 3 PARTIAL) | 0 |
| **Tổng Flow ID** | **83/83** | **83/83** (`BF-001`..`BF-083`) | 0 |
| Trùng / thiếu Flow ID trong catalog | 0 / 0 | 0 / 0 | 0 |
| Mức độ CRITICAL / IMPORTANT / MINOR | 56 / 24 / 3 | 56 / 24 / 3 | 0 |
| **Tệp nghiệp vụ** | **81** | **81** | 0 |
| **VERIFIED_STATIC** | **74** | **74** | 0 |
| **PARTIAL** | **9** | **9** (`BF-018, BF-050, BF-055, BF-066, BF-073, BF-074, BF-075, BF-076, BF-078`) | 0 |

### Giải thích 81 tệp cho 83 Flow ID

Hai Flow ID được quyết định `MERGE` ở [Phase 3.0](phase3_preflight.md) nhưng giữ nguyên ID gốc và mục truy vết riêng trong tài liệu cha:

- **`BF-080`** (RECOVERY, CRITICAL) → mục riêng [`#bf-080`](../business-flow/flows/BF-079-lap-don-tai-quan.md#bf-080) trong `BF-079-lap-don-tai-quan.md`. Có dòng truy vết 8 cột riêng trong `phase3_traceability.md` (Phase 3.1 lượt 1).
- **`BF-083`** (AUTOMATED, CRITICAL) → mục riêng [`#bf-083`](../business-flow/flows/BF-012-xu-ly-don.md#bf-083) trong `BF-012-xu-ly-don.md`. Có dòng truy vết 8 cột riêng trong `phase3_traceability.md` (Phase 3.1 lượt 1).

81 Flow ID còn lại có 81 tệp độc lập trong `docs/business-flow/flows/`.

### Sai lệch ghi nhận trong bảng truy vết lịch sử

1. **Dòng tham chiếu lặp cho `BF-083`:** *(Lịch sử)* Trong `phase3_traceability.md` trước Phase 6.1, `BF-083` xuất hiện 2 lần trong bảng — lần đầu đầy đủ 8 cột ở Phase 3.1 lượt 1, lần sau dạng bảng tóm tắt 3 cột ở Phase 3.4 lượt 3 (nguồn gây nhầm cộng đôi trước khi Phase 3.5 preflight đính chính). **Ở Phase 6.1**, dòng lặp 3 cột đã được loại bỏ khỏi bảng `phase3_traceability.md`, bảo lưu ghi nhận lịch sử tại đây. Catalog vẫn đúng 83 ID duy nhất.
2. **Không đồng nhất số cột bảng giữa các lượt:**
   - 40 dòng đầy đủ 8 cột (Phase 3.1 + Phase 3.2 lượt 1–5).
   - 3 dòng 4 cột (`BF-069, BF-077, BF-078`, Phase 3.2 lượt 6).
   - 41 dòng 3 cột (Phase 3.3–3.5, gồm cả dòng lặp `BF-083`).
   - Dữ liệu truy vết chi tiết cho 83/83 ID đều tồn tại đầy đủ trong 81 tệp nghiệp vụ; bảng tóm tắt theo lượt chỉ khác độ chi tiết trình bày.

## 2. Kiểm tra độ bao phủ so với System Inventory

Đối chiếu `docs/_work/phase1_inventory.md` và Phụ lục B của `docs/_work/phase2_flow_catalog.md`:

| Nhóm kiểm kê | Số lượng Phase 1 | Sử dụng trực tiếp cho nghiệp vụ | Cơ chế dùng chung / hạ tầng | Không có nghiệp vụ độc lập / ghi chú |
|---|---:|---|---|---|
| API module | 18 (+1 `apps/agent`) | Toàn bộ 18 module (`auth`, `category`, `product`, `recipe`, `ingredient`, `inventory`, `order`, `payment`, `purchase`, `supplier`, `user`, `dashboard`, `simulate-sale`, `system-setting`, `email-account`, `email`, `agent`, `cron`) và dịch vụ `apps/agent` đều gắn với ít nhất 1 Flow ID | `cron` (lập lịch), `email` (transport SMTP dùng chung cho mua hàng), `apps/agent` (worker/HTTP nội bộ) | `apps/api/src/modules/email/email.route.ts` có 3 khai báo tương đối chưa gắn tại `index.ts` (giữ trong U02/Phase 1, không cộng vào 220 endpoint) |
| Web route (`W01`–`W44`) | 44 | 42 route gắn trực tiếp với `BF-xxx` trong Phụ lục B | `W01` (`/`, `CustomerLayout`) và `W15` (`/admin`, `AdminLayout`) là khung layout và xác thực phiên dùng chung | 0 route bị bỏ sót |
| Express endpoint (`E001`–`E220`) | 220 (219 đăng ký + `GET /health`) | 219 endpoint gắn với `BF-xxx` trong Phụ lục B | Một số endpoint dùng chung giữa nhiều flow (vd. `POST /api/orders` cho `BF-010`/`BF-079`/`BF-081`) | `E220` (`GET /health`) chỉ kiểm tra sức khỏe dịch vụ API |
| Agent endpoint (`G01`–`G20`) | 20 | 19 endpoint gắn với `BF-xxx` trong Phụ lục B | `POST /internal/agent/logs`, `business-event` phục vụ nhiều flow | `G01` (`GET /health`) chỉ kiểm tra sức khỏe dịch vụ Agent |
| Database model | 59 (59 duy nhất) | Toàn bộ miền dữ liệu (User, Catalog/Recipe, Ingredient/Inventory/Lot/Stocktake, Order/Payment/Refund, Purchase/Supplier, EmailAccount/SystemSetting, Agent) đã được truy vết qua các Flow ID tương ứng | `Order`, `Payment`, `Ingredient`, `Inventory`, `InventoryTransaction`, `PurchaseRequest`, `PurchaseOrder`, `AgentLog`, `SystemSetting` được nhiều flow dùng chung | Không mặc định mỗi model bảng phụ/audit (`*Audit`, `*Event`, `*History`, `*Member`) phải tương ứng 1 Flow ID riêng |
| Enum | 20 (20 duy nhất) | Định nghĩa trạng thái, loại giao dịch, vai trò và phương thức trong schema (đã phản ánh ở các flow và bảng trạng thái đơn/thanh toán/kho) | Dùng chung giữa API, web và agent | Không có Flow ID riêng cho enum |
| Background job | 8 | (1) `runProductPurge` → `BF-024`; (2) `runPaymentExpiration` + hủy đơn quá hạn → `BF-019`; (3) dọn ảnh mỗi 5 phút → `BF-025`; (4) quét kho lúc API start khi bật `RUN_CRON_ON_START` → `BF-064`; (5) `startGraphPurchasingContinuations` 10s → `BF-076`; (6) `apps/agent` cron/worker quét kho → `BF-064`; (7) `purchase-scan-session` worker → `BF-071`/`BF-072`; (8) `inventory-analysis-session` worker + `recoverAlerts` → `BF-066`/`BF-067`/`BF-068` | Vòng `setInterval` và `cron.schedule` là cơ chế lập lịch chung | Runtime lịch/cờ môi trường chưa xác minh (`NOT_RUN`) |
| Nhóm tích hợp | 6 | (1) Google OAuth → `BF-002`; (2) SMTP xác thực mật khẩu → `BF-004`; (3) SMTP đặt hàng mua → `BF-050`, `BF-059`; (4) VNPay IPN & query/refund provider → `BF-015`–`BF-018`; (5) Agent ↔ Backend HTTP client → `BF-070`, `BF-074`, `BF-075`, `BF-076`; (6) LLM (Anthropic / chat completions) → `BF-069`, `BF-071` | Transport HTTP/SMTP dùng chung; phụ thuộc env/runtime | Chưa xác minh tích hợp live (`U08`, `NOT_RUN`); tải/dọn ảnh Cloudinary (`product-image.service.ts`) được ghi riêng ở `BF-021`/`BF-025` |

Tổng Phụ lục B: **284/284 mục** (`W`: 44, `E`: 220, `G`: 20) — **280 mục ánh xạ trực tiếp** tới `BF-001`..`BF-083` (đủ 83/83 ID, không thiếu ID nào), **4 mục hạ tầng/layout** (`W01`, `W15`, `E220`, `G01`).

## 3. Kiểm tra truy vết (8 yếu tố bắt buộc & liên kết)

- **Sự tồn tại của tệp và liên kết Markdown:** Kiểm tra toàn bộ liên kết tương đối trong `phase2_flow_catalog.md`, `phase3_traceability.md`, `checkpoint.md` và 81 tệp `docs/business-flow/flows/*.md` → **0 liên kết hỏng**, anchor `#bf-080` trong `BF-079` và `#bf-083` trong `BF-012` đều hợp lệ.
- **Bằng chứng mã nguồn (`file:line`):** Kiểm tra **1.195 tham chiếu** dạng `apps/...:line` và `packages/...:line` trong 81 tệp nghiệp vụ → **0 tham chiếu sai** (100% tệp tồn tại, số dòng nằm trong giới hạn tệp).
- **8 yếu tố truy vết:**
  - Trigger/entry point, actor & quyền hạn, chuỗi xử lý, dữ liệu đọc/ghi, kết quả nghiệp vụ, bằng chứng mã nguồn, trạng thái xác minh, liên kết tài liệu liên quan đều hiện diện trên 81/81 tệp nghiệp vụ (kể cả `BF-080` trong `BF-079` và `BF-083` trong `BF-012`).
  - Ghi chú kiểm tra tự động: 18 tệp dùng tiêu đề/từ ngữ tiếng Việt tự nhiên (vd. `BF-005`: "Mở trang W14", "Gửi và xác định chủ hồ sơ"; `BF-020`/`BF-069`/`BF-078`: "Các bước xử lý", "Dữ liệu và kết quả") nên không khớp regex tiếng Anh cứng — kiểm tra thủ công xác nhận đủ nội dung truy vết.
  - **Không tệp nào** thiếu liên kết tới Flow ID hoặc tài liệu liên quan.
  - **0 sai lệch trạng thái xác minh** giữa catalog (`phase2_flow_catalog.md`), bảng truy vết (`phase3_traceability.md`) và nội dung 81 tệp nghiệp vụ.

## 4. Kiểm tra tính nhất quán nghiệp vụ

| Nguyên tắc đối chiếu | Kết quả | Bằng chứng / Ghi chú |
|---|---|---|
| Không nhầm trạng thái frontend với backend | ĐẠT | `phase3_traceability.md` tách rõ `Order.status`, `Order.paymentStatus`, `Payment.status`. Phát hiện lệch nhãn `displayStatus = CONFIRMED` (web) vs `status = PROCESSING` (API) đã bảo lưu tại `FIX_CANDIDATE` **`BF-062`**. |
| Không nhầm khuyến nghị với thực thi | ĐẠT | `BF-069` chỉ tạo khuyến nghị, `BF-070` chỉ lưu đề xuất V1 (HTTP 202), `BF-071` lập phương án, `BF-073`/`BF-074` mới tạo PR chờ duyệt/đã duyệt theo cổng bật. |
| Không nhầm kết quả SMTP với chuyển phát thành công | ĐẠT | `BF-050` (PARTIAL, U02/U08) tách rõ `SUBMISSION_RESERVED` / SMTP tiếp nhận với việc người nhận đã nhận thư. `BF-051` là điều phối thử không gửi SMTP. `BF-059` tách xác minh hộp thư khỏi gửi PO thành công. |
| Không nhầm tồn thực tế với tồn khả dụng | ĐẠT | Mục "Đối chiếu kho" trong `phase3_traceability.md` tách rõ tồn sổ $Q$, phần giữ $R$, lượng giao dịch $q$, hạn dùng và trạng thái chất lượng lô (`BF-029`, `BF-030`, `BF-032`, `BF-033`, `BF-081`). |
| Không nhầm rollback kỹ thuật với hoàn tác/bù trừ nghiệp vụ | ĐẠT | Preflight mục B và các tệp `RECOVERY` tách rõ bù trừ sau commit (`BF-018` hoàn tiền, `BF-038` nhận lại nguyên liệu, `BF-041` hoàn tác mô phỏng, `BF-056` trả hàng NCC) khỏi rollback giao dịch DB; `BF-083` chỉ đánh dấu `REFUND_REQUIRED`. |
| Bảo lưu nghi vấn phạm vi xác minh `BF-070` | ĐẠT | Tên nghiệp vụ "Chuyển khuyến nghị thành yêu cầu mua" có thể gợi ý tạo PR ngay, nhưng bằng chứng tĩnh dừng ở lưu đề xuất phiên bản 1 (`AgentPurchaseProposal`, `AgentPurchaseProposalVersion`); chưa xác minh bước đặt `AgentLog` sang `CONVERTED_TO_PR`. Giữ nguyên tên và trạng thái theo Phase 2, chuyển Phase 4 đối chiếu. |

## 5. Tổng hợp vấn đề còn mở (Chuyển Phase 4)

Toàn bộ lịch sử được bảo lưu, không xóa hoặc hạ mức vấn đề. Các điểm trùng nguyên nhân được liên kết thay vì đếm lặp.

### 5.1. 9 PARTIAL gốc và U01–U08

| Flow ID | Nhóm | Mã U mở | Nội dung chưa xác minh chính |
|---|---|---|---|
| `BF-018` | RECOVERY | U01, U07, U08 | Chính sách hoàn, hạn mức, quyền gọi cổng hiệu lực và bằng chứng chuyển tiền thực |
| `BF-050` | CORE | U02, U08 | Cờ bật SMTP, tài khoản gửi thực tế, chuyển phát thực và caller của `email.route.ts` chưa gắn |
| `BF-055` | RECOVERY | U03, U07, U08 | Điểm quyết định cuối cho đề nghị sửa đổi giao vượt (`PENDING_POLICY`) và quyền nhận vượt |
| `BF-066` | RECOVERY | U04, U08 | Cờ thực tế và cảnh báo chờ thực tế trong runtime |
| `BF-073` | AUTOMATED | U04, U08 | Cấu hình bật tự tạo PR chờ duyệt, dữ liệu đầu vào và phạm vi kích hoạt theo kiểu quét |
| `BF-074` | CORE | U05, U07, U08 | Ghép đủ caller của chuỗi sửa/duyệt/thực thi đề xuất mua |
| `BF-075` | CORE | U05, U08 | Mọi mode đánh giá rủi ro và quan hệ giữa quyết định với kết quả thực thi cuối |
| `BF-076` | AUTOMATED | U05, U08 | Kết quả qua nhiều lần gián đoạn và khi dịch vụ bên kia không phản hồi |
| `BF-078` | SUPPORTING | U06, U07, U08 | Chưa thấy thao tác UI gọi `verifyWorkflow()` và chế độ khả dụng theo cấu hình |

`U07` cũng áp dụng cho các đường API-only khác (như `BF-017`, `BF-027`, `BF-044`, `BF-051`, `BF-069`, `BF-070`). `U08` là giới hạn chung về runtime, env, dịch vụ ngoài và SQL thực tế.

### 5.2. Danh sách FIX_CANDIDATE (chưa sửa)

| Flow ID | Mô tả | Ghi chú trùng / liên kết |
|---|---|---|
| `BF-006` | API so sánh mật khẩu mới với mật khẩu hiện tại trước khi `trim()`, nhưng băm sau `trim()` → có thể báo đổi thành công dù mật khẩu không đổi nếu gọi API trực tiếp | Tách khỏi điểm thu hồi JWT chung (`BF-003`) |
| `BF-040` | Nguy cơ trừ kho lặp nếu mất phản hồi sau commit rồi gửi lại mô phỏng bán hàng | Liên kết `BF-041` (hoàn tác mô phỏng dùng cùng lịch sử) — **không đếm trùng** |
| `BF-062` | Hai danh sách thông báo lọc `CONFIRMED` trên `status` trong khi API trả `PROCESSING` (`displayStatus` chỉ là nhãn hiển thị) | Cùng 1 nguyên nhân ở 2 nơi hiển thị — **gộp 1 vấn đề** |

### 5.3. Danh sách BR-Q01–BR-Q07

| Mã | Chủ đề | Flow liên quan | Trạng thái |
|---|---|---|---|
| `BR-Q01` | Phí giao đơn tại quán (chuỗi rỗng tính vùng tỉnh 50.000đ nếu < 500.000đ) | `BF-079`, `BF-014`, `BF-015`, `BF-011` | Chưa kết luận lỗi |
| `BR-Q02` | Checkout khách không có `requestId` để chống trùng khi mất phản hồi | `BF-010`, `BF-080`, `BF-015` | Chưa kết luận lỗi |
| `BR-Q03` | Điều kiện hoàn tất phục vụ vs thanh toán và sự kiện `ORDER_COMPLETED` | `BF-012`, `BF-014`, `BF-081` | Chưa kết luận lỗi |
| `BR-Q04` | Hủy sau tiêu hao và IPN thành công đến muộn (`CANCELLED` + `PAID` + `REFUND_REQUIRED`) | `BF-083`, `BF-013`, `BF-016`, `BF-018` | Chưa kết luận lỗi |
| `BR-Q05` | Điều kiện hiển thị nút thanh toán lại VNPay giữa web và API | `BF-011`, `BF-015` | Chưa kết luận lỗi |
| `BR-Q06` | UI chọn topping và chuyển lựa chọn vào đơn | `BF-008`, `BF-009`, `BF-027` | Chưa xác minh |
| `BR-Q07` | Hành vi giỏ khi bị chặn lưu `localStorage` hoặc vượt tồn | `BF-009` | Chưa xác minh |

### 5.4. Nhóm vấn đề trùng nguyên nhân đã liên kết

- **Hiệu lực JWT sau đăng xuất / đổi mật khẩu / khóa hoặc đổi quyền / reset mật khẩu:** Quy về cùng một điểm mở gốc tại **`BF-003`**, liên kết với `BF-002`, `BF-004`, `BF-006`, `BF-007`, `BF-082` (không đếm 6 lỗi riêng).
- **PO gom nhiều PR (truy nguồn PR phụ, lượng tăng sau làm tròn, phản hồi & nhận hàng):** Quy về cùng một điểm mở liên xuyên `BF-048` → `BF-049` → `BF-050` → `BF-052` → `BF-054`.
- **Phạm vi hàng đóng gói vs nguyên liệu giữa UI/API/vai trò:** Liên kết `BF-046`, `BF-052`, `BF-054` (đối chiếu quyền `STAFF` và bộ lọc màn hình).
- **Validation tên & số điện thoại khi đăng ký và sửa hồ sơ:** Liên kết `BF-001` và `BF-005`.
- **Cảnh báo tồn và đề xuất mua giữa các luồng Agent:** Liên kết `BF-029`, `BF-062`, `BF-063`, `BF-067` (khác ngưỡng, phạm vi phiên và hiển thị `RECOMMENDED`).
- **Điểm mở riêng cần giữ cho Phase 4:** `BF-030` (nhập từ chi tiết kho), `BF-033` (phạm vi lô hao hụt & gửi lại), `BF-045` (nút xóa & ràng buộc liên kết), `BF-051` (mục đích PO thử vs gửi thật), `BF-057`/`BF-058` (đối chiếu hóa đơn, ghi trả lặp, đóng phiếu khi chưa trả), `BF-060` (thời điểm worker nhận cờ mới), `BF-061` (phạm vi giá vốn `REMAKE` và lọc danh mục), `BF-064` (khác lịch worker vs startup API), `BF-070` (phạm vi dừng ở đề xuất V1 vs `CONVERTED_TO_PR`), `BF-071` (giới hạn 100 mục).

## 6. Kết luận bàn giao sang Phase 4

- Đủ **83/83 Flow ID**, **81/81 tệp nghiệp vụ**, **74 `VERIFIED_STATIC`**, **9 `PARTIAL`**.
- **284/284** mục W/E/G trong Phụ lục B đã được đối chiếu (280 ánh xạ nghiệp vụ + 4 mục hạ tầng/layout).
- **0** liên kết Markdown hỏng, **0/1.195** tham chiếu mã nguồn sai.
- Dừng tại đây sau khi hoàn tất Phase 3.6; chờ xác nhận trước khi bước sang Phase 4.
