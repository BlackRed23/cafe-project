# Remediation Log — Đồng bộ `requestId` và chống nhập kho trùng lặp (`AdminInventoryDetailPage.tsx`)

## 1. Thời điểm & Phạm vi

- **Thời điểm**: `2026-12-20T21:25+07:00`
- **File mã nguồn được phép sửa & đã sửa (1)**:
  - `apps/web/src/pages/admin/AdminInventoryDetailPage.tsx` (`L1-5`, `L37-106`, `L139-424`, `L454-460`, `L703-1050`)
- **File chỉ đọc để đối chiếu**:
  - `apps/web/src/pages/admin/AdminInventoryPage.tsx`
  - `apps/web/src/api/inventory.api.ts`
  - `apps/api/src/modules/inventory/inventory.validator.ts`
  - `apps/api/src/modules/inventory/inventory.service.ts`
  - `apps/api/src/modules/inventory/inventory.repository.ts`
  - `apps/api/src/modules/inventory/inventory.controller.ts`, `apps/api/src/modules/inventory/inventory.route.ts`
  - `packages/database/prisma/schema/inventory.prisma`
- **File tài liệu tạo/cập nhật (2)**:
  - Tạo mới: `docs/_work/remediation/INVENTORY_REQUEST_ID.md`
  - Cập nhật: `docs/_work/checkpoint.md`
- **File ngoài phạm vi**: Không sửa bất kỳ file source/test/config/schema nào ngoài danh sách trên. Toàn bộ thay đổi chưa commit sẵn có trong workspace được bảo toàn nguyên trạng.

---

## 2. Nguyên nhân gốc & Kết quả xác minh GATE 01 (`file:line`)

### 2.1. Nguyên nhân gốc
1. **Thiếu `requestId` (TS2345) và thiếu dữ liệu giá vốn theo contract backend**:
   - Trước khi sửa, `AdminInventoryDetailPage.tsx` (dòng cũ `234`) gọi `inventoryApi.importInventory({ productId, quantity, note, batchCode, expirationDate })` mà không truyền `requestId` và không truyền `unitCost` hoặc `totalCost`.
   - Trong khi đó, `apps/web/src/api/inventory.api.ts:193-207` yêu cầu `requestId: string` bắt buộc, và `apps/api/src/modules/inventory/inventory.validator.ts:14,23-26` + `inventory.service.ts:482` bắt buộc `requestId` là UUID hợp lệ **đồng thời** phải truyền đúng một trong hai trường `unitCost` hoặc `totalCost` (XOR). Nếu chỉ thêm `requestId` mà thiếu chi phí nhập, mọi request từ trang chi tiết sẽ bị backend từ chối `HTTP 400`.
2. **Chưa đồng bộ cơ chế chống giao dịch trùng lặp giữa hai màn hình nhập kho**:
   - `AdminInventoryPage.tsx:66-68,354-466` đã dùng `importIntent` + `importLock` + `crypto.randomUUID()`, nhưng `AdminInventoryDetailPage.tsx` vẫn dùng form cũ chỉ khóa bằng React state `modalLoading` và chưa tách lỗi tải lại giao diện sau commit khỏi lỗi nhập kho.

### 2.2. Xác minh 8 điểm GATE 01

| # | Hạng mục xác minh | Bằng chứng `file:line` | Kết luận |
|---|---|---|---|
| 1 | Vòng đời `importIntent` tại `AdminInventoryPage` | `AdminInventoryPage.tsx:68,313,394,447,454-457` | Giữ payload + `requestId` trong `useRef`; tuy nhiên `fetchInventories()` nằm chung khối `try` với `importInventory` (`L446`) nên nếu `fetchInventories()` lỗi mạng sau khi POST thành công thì rơi vào `catch` và bật nhầm `importUncertain = true`. **Đã khắc phục điểm yếu này khi triển khai ở `AdminInventoryDetailPage.tsx`.** |
| 2 | Cơ chế khóa submit và xử lý retry | `AdminInventoryPage.tsx:67,354-356,464,1007` | Dùng `importLock = useRef(false)` chặn đồng bộ ngay trước khi React kịp re-render `modalLoading`; `fieldset disabled={modalLoading \|\| importUncertain}` khóa chỉnh sửa khi chờ retry. |
| 3 | Điều kiện tạo, giữ và giải phóng `requestId` | `AdminInventoryPage.tsx:394,447,456`; `lotFeedback.ts:42-45`; `LotOperations.tsx:62-68,80` | Sinh `crypto.randomUUID()` đúng 1 lần cho mỗi ý định mới; giữ nguyên khi lỗi mạng/timeout/`408`/`409`/`429`/`5xx`; xóa khi lỗi validation `4xx` chắc chắn chưa ghi DB hoặc sau khi API xác nhận thành công. Ngoài ra tại `AdminInventoryPage`, khi `importUncertain = true` người dùng không có nút xác nhận đã đối soát để mở phiên mới (phải reload trang); ở `AdminInventoryDetailPage.tsx` đã bổ sung luồng **Tải lại tồn kho để đối chiếu** + **Đã đối soát — sửa dữ liệu & tạo mã mới** (theo chuẩn `LotOperations.tsx:80`). |
| 4 | Backend xử lý cùng `requestId`, cùng payload | `inventory.service.ts:435,486`; `inventory.repository.ts:169-181`; `inventory.prisma:122` | `InventoryTransaction.idempotencyKey` là `@unique` với khóa `'inventory-import:' + eventId`. Nếu trùng `performedBy`, `inventoryId`, `quantity`, `unitCost`, `totalCost`, `reason`, `expirationDate` và `batchCode`, repository trả `{ inventory: current, replayed: true }` HTTP `200`, không ghi trùng. |
| 5 | Backend xử lý cùng `requestId`, khác payload hoặc khác người thực hiện | `inventory.repository.ts:174-180` | Nếu khác `performedBy` (`userId`) hoặc bất kỳ trường nghiệp vụ nào (`inventoryId`, `quantity`, `unitCost`, `totalCost`, `reason`, `expirationDate`, `batchCode`), ném `HttpError(409, 'Mã yêu cầu đã dùng cho lần nhập khác.')`. |
| 6 | Tính nguyên tử của tồn kho, lô hàng, giá vốn và lịch sử | `inventory.repository.ts:153-232` | Toàn bộ chạy trong một `prisma.$transaction` duy nhất có khóa bi quan `SELECT "id" FROM "Inventory" WHERE "id" = ... FOR UPDATE` (`L160`): kiểm tra `idempotencyKey` → tính `calculateMovingAverageCost` → kiểm tra trùng `batchCode` → `inventory.update` (`increment`) → `product.update` (`costPrice`) → `inventoryBatch.create` → `inventoryTransaction.create`. Replay return sớm ở `L181` trước mọi lệnh ghi. |
| 7 | Giao dịch replay có kích hoạt lại AI Agent không | `inventory.service.ts:492-514` | Cả `createAgentLogViaAgentService` (`L492`) và `scanCommittedBusinessEvent('INVENTORY_IMPORTED', eventId, userId)` (`L512`) đều có guard `if (!replayed)` → replay **không** ghi log Agent trùng và **không** kích hoạt quét Agent lần hai. |
| 8 | Contract nhập kho có yêu cầu dữ liệu giá vốn mà trang chi tiết chưa đáp ứng không | `inventory.validator.ts:3-6,15-16,23-26`; `inventory.service.ts:482-485` | **Có.** Backend bắt buộc truyền đúng 1 trong 2 trường `unitCost` (tối đa `14,4`) hoặc `totalCost` (tối đa `12,2`). Trang chi tiết cũ chưa có input chi phí; đã bổ sung `costMode` (`totalCost` / `unitCost`), `receiptCost` và hỗ trợ quy cách NCC (`importMode`) trong phạm vi `AdminInventoryDetailPage.tsx`. |

---

## 3. Phản biện & Bảng quyết định `FIX / KEEP / DEFER`

### 3.1. Trả lời phản biện
- **Nguyên nhân gốc là gì?** `AdminInventoryDetailPage.tsx` chưa được nâng cấp theo contract idempotency + moving-average cost của `/api/inventories/import` (thiếu `requestId` UUID, thiếu `unitCost`/`totalCost`, thiếu khóa đồng bộ `importLock` và quản lý vòng đời `importIntent`).
- **Có thực sự cần sửa không?** Bắt buộc sửa: lỗi biên dịch `TS2345` đang làm gãy `tsc -b` của `apps/web`, đồng thời thao tác nhập kho từ trang chi tiết chắc chắn thất bại `400` ở runtime và không có cơ chế chống cộng kho hai lần khi mạng chập chờn/double-click.
- **Nếu không sửa thì hậu quả là gì?** Build/typecheck `apps/web` luôn fail; chức năng nhập kho tại trang chi tiết không hoạt động; hoặc nếu chỉ vá tạm `requestId: crypto.randomUUID()` mỗi lần gọi API thì khi timeout/retry sẽ sinh UUID mới gây cộng trùng tồn kho, tạo lô trùng và sai lệch giá vốn bình quân.
- **Tại sao phương án được chọn phù hợp hơn các phương án khác?**
  - *So với sinh UUID trong `inventory.api.ts` hoặc làm `requestId` optional*: Vi phạm nguyên tắc idempotency vì mỗi lần retry lại sinh UUID mới, vô hiệu hóa `idempotencyKey` của backend.
  - *So với sao chép nguyên xi `AdminInventoryPage.tsx`*: Tránh được 2 lỗ hổng của bản cũ: (1) lỗi `fetchData()` sau commit không làm giữ lại/bật nhầm `importUncertain`; (2) có luồng đối soát tường minh để người dùng giải phóng intent cũ khi cần sửa payload sau lỗi chưa rõ kết quả mà không bị kẹt cứng trong modal.
- **Giả định nào đã được xác minh?** Backend đã có `@unique` trên `InventoryTransaction.idempotencyKey`, khóa hàng `FOR UPDATE`, kiểm tra khớp toàn bộ payload + `userId` (trả `409` nếu lệch), bọc atomic trong `$transaction`, và chặn Agent bằng `if (!replayed)`.
- **Nếu giả định không đúng, phương án còn an toàn không?** Có. Kể cả khi mạng đứt hoặc server trả lỗi bất định, frontend vẫn khóa đồng bộ bằng `importLock.current`, đóng băng payload trong `importIntent.current`, khóa toàn bộ trường nhập (`fieldset disabled`), chặn đóng modal vô tình và không bao giờ tự sinh `requestId` mới cho giao dịch chưa rõ kết quả.

### 3.2. Bảng phân loại `FIX / KEEP / DEFER`

| Hạng mục | File / Phạm vi | Phân loại | Lý do |
|---|---|---|---|
| Đồng bộ `requestId`, `importIntent`, `importLock`, input chi phí (`totalCost`/`unitCost`), quy cách NCC, tách lỗi refresh sau commit và luồng đối soát mở khóa | `apps/web/src/pages/admin/AdminInventoryDetailPage.tsx` | `FIX` | Thuộc phạm vi được phép sửa; giải quyết triệt để `TS2345`, đáp ứng contract backend và toàn bộ `RID-01`–`RID-05`, `AC01`–`AC15`. |
| Contract API client & Backend idempotency (`inventory.api.ts`, `inventory.validator.ts`, `inventory.service.ts`, `inventory.repository.ts`, `inventory.prisma`) | `apps/web/src/api/inventory.api.ts`, `apps/api/src/modules/inventory/*`, `packages/database/*` | `KEEP` | Đã xác minh an toàn, atomic (`FOR UPDATE` + `$transaction`), kiểm tra payload/user `409` và chặn replay Agent (`!replayed`). Không cần sửa. |
| Tách lỗi `fetchInventories()` sau commit & nút mở khóa sau đối soát trên `AdminInventoryPage.tsx`; chống trùng xuyên F5/reload trình duyệt (`sessionStorage`/draft persistence) | `apps/web/src/pages/admin/AdminInventoryPage.tsx` | `DEFER` | Ngoài phạm vi file được phép sửa (`AdminInventoryPage.tsx` là file chỉ đọc trong task này); tuân thủ `RID-04` không tuyên bố chống trùng xuyên reload khi chưa có cơ chế lưu trữ bền vững. |
| Test cũ `apps/web/tests/lot-admin.test.cjs:113` dùng ngày cố định `'2024-02-29'` nên fail theo thời gian hệ thống `2026-12-20`, và `apps/api` `tsc --noEmit` thiếu `dist/` của workspace packages | `apps/web/tests/lot-admin.test.cjs`, `packages/*/dist` | `DEFER` | Pre-existing ngoài phạm vi khóa của task; không tự ý sửa test hoặc chạy build ghi ra ngoài phạm vi. |

---

## 4. Chi tiết File & Symbol đã sửa

**File duy nhất đã sửa:** `apps/web/src/pages/admin/AdminInventoryDetailPage.tsx`

- **`LegacyAdminInventoryDetailPage` — State & Refs (`L37-48`)**:
  - Thêm `receiptCost`, `costMode` (`"unitCost" | "totalCost"`), `importMode` (`"internal" | "supplier"`), `importUncertain`, `activeImportRequestId` (lưu state UUID để render an toàn tuân thủ React rule `react-hooks/refs`), `pendingReconcileId`.
  - Thêm `importLock = useRef(false)`, `importIntent = useRef<Parameters<typeof inventoryApi.importInventory>[0] | null>(null)`, `toastTimerRef`.
- **`showToast` & `fetchData` (`L54-97`)**:
  - Dọn timer toast khi unmount; nâng cấp `fetchData(options?: { silent?: boolean; throwOnError?: boolean })` để khi reload sau commit không bật full-page spinner làm unmount modal/state và cho phép bắt riêng lỗi refresh.
- **`handleOpenModal`, `resetImportForm`, `handleCloseModal`, `handleConfirmReconciledAndReset`, `handleRefreshForReconcile` (`L139-227`)**:
  - Chặn mở/đóng modal khi `importLock.current === true` hoặc khi đang có `importUncertain` / `importIntent.current` chưa xác định kết quả (`AC12`).
  - Nếu còn `importIntent.current` chưa rõ kết quả, mở lại đúng modal `"import"` ở trạng thái khóa để đối soát/retry.
  - Cung cấp hành động **Tải lại tồn kho để đối chiếu** và **Đã đối soát — sửa dữ liệu & tạo mã mới** (ghi nhận mã cũ vào banner `pendingReconcileId` để nhắc kiểm tra lô/lịch sử trước khi gửi phiếu mới — `RID-03`).
- **`handleModalSubmit` (`L245-388`)**:
  - Nhánh `"import"` (`L299-413`): khóa đồng bộ ngay đầu nhánh bằng `if (importLock.current) return; importLock.current = true;` (`RID-02`, `AC04`).
  - Chỉ validate form và khởi tạo `importIntent.current` (kèm `requestId: crypto.randomUUID()`, chi phí `unitCost`/`totalCost`, ngày hết hạn chuẩn ISO `+07:00` qua `receiptExpiry`) khi `importIntent.current === null` (`RID-01`, `AC02`, `AC08`).
  - Khi retry (`importIntent.current !== null`), gửi lại nguyên vẹn object đã đóng băng trong `importIntent.current` (`RID-03`, `AC05`).
  - Ngay khi `inventoryApi.importInventory` trả kết quả thành công: xóa `importIntent.current`, tắt `importUncertain`, đóng modal, cập nhật state `inventory` trực tiếp từ response, phát sự kiện `refresh-notifications` & `inventory-updated`, rồi mới gọi `fetchData({ silent: true, throwOnError: true })` trong `try/catch` riêng — nếu lỗi chỉ báo toast cảnh báo tải lại trang, tuyệt đối không giữ intent cũ hay khiến người dùng bấm nhập lại (`RID-04`, `AC11`).
  - Khi `importInventory` ném lỗi: chỉ xóa `importIntent.current` nếu HTTP status thuộc `4xx` xác định lỗi dữ liệu/quyền (ngoại trừ `408`, `409`, `429`); ngược lại (timeout, mất mạng, `408`, `409`, `429`, `5xx`) giữ nguyên `importIntent.current` và bật `importUncertain = true`. Giải phóng `importLock.current = false` trong `finally`.
  - Các nhánh `"create_pr"`, `"adjust"`, `"threshold"` giữ nguyên toàn bộ logic nghiệp vụ (`RID-05`, `AC13`).
- **JSX Modal Nhập kho (`L699-1037`)**:
  - Bọc các trường nhập kho trong `<fieldset disabled={modalLoading || importUncertain}>` để cấm sửa payload khi đang gửi hoặc đang chờ retry/đối soát.
  - Bổ sung chọn cách tính chi phí (`Tổng chi phí` / `Đơn giá nhập`), ô chi phí, quy cách nhà cung cấp (nếu sản phẩm có cấu hình quy đổi hợp lệ), kiểm tra hạn sử dụng (`minReceiptDay`, `lotImportExpiryError`) và khối cảnh báo đối soát khi `importUncertain === true`.

---

## 5. Kết quả nghiệm thu `AC01`–`AC15`

| ID | Điều kiện nghiệm thu | Trạng thái | Bằng chứng xác minh |
|---|---|---|---|
| `AC01` | Không còn TS2345 do thiếu `requestId` | `PASS_RUNTIME` | `node apps/web/node_modules/typescript/bin/tsc -b --pretty false apps/web/tsconfig.json` → exit code `0` (0 lỗi). |
| `AC02` | `requestId` là UUID hợp lệ | `PASS_RUNTIME` | Sinh bằng `crypto.randomUUID()` tại `AdminInventoryDetailPage.tsx:361`; harness xác nhận khớp regex UUID v4 và pass `importInventorySchema` (`z.string().uuid()`). |
| `AC03` | Nhập kho bình thường thành công | `PASS_RUNTIME` | Harness thực thi `AdminInventoryDetailPage` → `importInventorySchema` → `inventory.service.importInventory` → `inventory.repository.importStock`: tồn tăng từ `10` lên `15`, tạo lô và giao dịch thành công. |
| `AC04` | Submit liên tiếp không tạo giao dịch trùng | `PASS_RUNTIME` | `importLock.current` (`L300-301`); harness bắn 3 lần `onSubmit` đồng bộ liên tiếp khi request đầu chưa resolve → chỉ có đúng `1` lệnh gọi API. |
| `AC05` | Retry cùng giao dịch giữ nguyên `requestId` và payload | `PASS_RUNTIME` | Harness mô phỏng lỗi mạng lần 1 rồi submit lại lần 2 → `assert.deepEqual(calls[0], calls[1])` khớp tuyệt đối cả `requestId` và payload; `fieldset` bị `disabled` chặn sửa dữ liệu. |
| `AC06` | Mất phản hồi sau commit không cộng kho lần hai | `PASS_RUNTIME` | Harness cho backend commit thành công lần 1 nhưng ném lỗi mất kết nối trước khi trả về UI; khi UI retry cùng `requestId`, backend trả `{ replayed: true }`, tồn kho giữ nguyên `20` (không cộng lần hai). |
| `AC07` | Cùng `requestId` nhưng khác payload bị từ chối | `PASS_RUNTIME` | `inventory.repository.ts:174-180`; harness gửi lại cùng `requestId` với `quantity` khác (`99`) hoặc `userId` khác (`other-admin`) → bị từ chối `HttpError 409`. |
| `AC08` | Hai giao dịch mới hợp lệ có `requestId` khác nhau | `PASS_RUNTIME` | Sau commit thành công, `resetImportForm()` đặt `importIntent.current = null`; harness thực hiện lần nhập mới kế tiếp với cùng số lượng/chi phí → sinh UUID v4 mới hoàn toàn khác lần 1, tồn tăng từ `15` lên `20`. |
| `AC09` | Không cộng trùng tồn kho, lô hàng, giá vốn và lịch sử | `PASS_RUNTIME` | Harness kiểm chứng sau replay: `inventory.quantity === 20`, `batches.length === 2`, `product.costPrice === 15000` (bình quân gia quyền không tính lại lần 2), `transactions.length === 1`. |
| `AC10` | Replay không kích hoạt Agent trùng | `PASS_RUNTIME` | `inventory.service.ts:492,512` (`if (!replayed)`); harness xác nhận `agentCalls.length === 2` (1 log + 1 scan ở lần commit đầu) và giữ nguyên `2` sau khi replay. |
| `AC11` | Lỗi refresh sau commit không gây nhập kho lại | `PASS_RUNTIME` | `AdminInventoryDetailPage.tsx:375-404`; harness ép `getInventories` ném lỗi ở bước refresh sau commit → modal vẫn đóng, `importIntent` đã giải phóng, hiển thị toast cảnh báo tải lại trang thay vì báo nhập kho thất bại. |
| `AC12` | Không mất intent chưa xác định kết quả khi đóng modal | `PASS_RUNTIME` | `handleCloseModal` (`L198`) và `Modal.onClose` (`L703`) chặn đóng khi `importUncertain \|\| importIntent.current`; harness gọi `modal.props.onClose()` khi đang `importUncertain` xác nhận modal vẫn mở và lần retry sau vẫn giữ nguyên `requestId`. |
| `AC13` | Không ảnh hưởng nghiệp vụ khác trên trang chi tiết | `PASS_RUNTIME` | Harness thực thi cả 3 luồng `Điều chỉnh số lượng` (`adjustInventory`), `Cập nhật ngưỡng` (`updateInventory`) và `Tạo YC nhập` (`createPurchaseRequest` + điều hướng) trên `AdminInventoryDetailPage` đều pass; `inventory-ui-contract.test.cjs` pass `9/9`. |
| `AC14` | Không phát sinh lỗi TypeScript mới | `PASS_RUNTIME` | Web `tsc -b --pretty false` exit code `0`; ESLint trên `AdminInventoryDetailPage.tsx` exit code `0` (0 error, 0 warning). |
| `AC15` | Không thay đổi source ngoài phạm vi | `PASS_STATIC` | `git status --short` & `git diff -- apps/web/src/pages/admin/AdminInventoryDetailPage.tsx` xác nhận chỉ duy nhất 1 file mã nguồn trong phạm vi được sửa. |

> *Ghi chú phân loại kiểm chứng*: Các tiêu chí `AC01`–`AC14` đạt `PASS_RUNTIME` thông qua trình biên dịch TypeScript thực tế, ESLint thực tế và Node test runner thực thi trực tiếp code transpile của `AdminInventoryDetailPage.tsx` kết hợp `inventory.validator.ts` + `inventory.service.ts` + `inventory.repository.ts` với in-memory transactional mock (không can thiệp hoặc reset cơ sở dữ liệu PostgreSQL kinh doanh thật theo đúng mục 8).

---

## 6. Lệnh kiểm thử & Exit Code

1. `node apps/web/node_modules/typescript/bin/tsc -b --pretty false apps/web/tsconfig.json` → **Exit code `0`** (0 lỗi TypeScript trên toàn bộ `apps/web`).
2. `node node_modules/eslint/bin/eslint.js --config apps/web/eslint.config.js apps/web/src/pages/admin/AdminInventoryDetailPage.tsx` → **Exit code `0`** (0 lỗi/cảnh báo lint).
3. `node --test apps/api/tests/inventory-ui-contract.test.cjs apps/web/tests/inventory-verification.test.cjs apps/web/tests/ingredient-admin.test.cjs apps/api/tests/inventory-core.test.cjs` → **Exit code `0`** (`30/30 PASS`).
4. `node --test C:\Users\ACERDUY\.gemini\antigravity\brain\6326b3f7-3f52-46af-aed3-c613b2e3c07a\scratch\verify-inventory-request-id.cjs` → **Exit code `0`** (`6/6 PASS` bao phủ `AC02`–`AC13` và luồng mở khóa đối soát `RID-03`).
5. `git diff --check` → **Exit code `0`** (0 lỗi whitespace/conflict).

*(Ghi nhận pre-existing ngoài phạm vi: `apps/web/tests/lot-admin.test.cjs` có `20/21 PASS` và `1 FAIL` ở dòng `113` do test hardcode ngày `'2024-02-29'` đã nhỏ hơn thời gian hệ thống `2026-12-20`; không sửa file test ngoài phạm vi).*

---

## 7. Rủi ro & Giới hạn còn tồn tại

1. **Phạm vi phiên trình duyệt (Không chống trùng xuyên F5 / đóng tab)**: `importIntent` và `importLock` được giữ trong `useRef` của component theo đúng kiến trúc hiện hành (`RID-04`). Nếu người dùng nhấn F5 reload toàn bộ trình duyệt hoặc đóng hẳn tab trong lúc kết nối mạng bị treo chưa rõ kết quả, bộ nhớ `useRef` sẽ mất; người dùng cần kiểm tra bảng **Danh sách lô hàng** hoặc **Lịch sử kho** trước khi nhập lại.
2. **Chưa kiểm thử concurrency thực tế trên PostgreSQL thật**: Tính nguyên tử `SELECT ... FOR UPDATE` + `@unique idempotencyKey` đã được xác minh tĩnh trên mã nguồn `inventory.repository.ts:153-232` và `inventory.prisma:122`, kết hợp kiểm thử runtime logic trên transactional harness để bảo đảm an toàn tuyệt đối cho dữ liệu kinh doanh thật.
3. **Đồng bộ ngược sang `AdminInventoryPage.tsx` (`DEFER`)**: `AdminInventoryPage.tsx` (file chỉ đọc trong task này) vẫn để `fetchInventories()` chung khối `try` với `importInventory` và chưa có nút xác nhận đã đối soát để reset intent; có thể đồng bộ cải tiến này ở task tiếp theo nếu được mở phạm vi.
