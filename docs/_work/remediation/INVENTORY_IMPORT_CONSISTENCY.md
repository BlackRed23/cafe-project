# Đồng bộ & an toàn giao dịch nhập kho — `AdminInventoryPage.tsx`

- Thời điểm: `2026-12-20T21:55+07:00`
- Source sửa (1): `apps/web/src/pages/admin/AdminInventoryPage.tsx` (+531/−80)
- Chỉ đọc: `AdminInventoryDetailPage.tsx`, `inventory.api.ts`, `inventory.validator.ts`, `inventory.service.ts`, `inventory.repository.ts`, `inventory.route.ts`, `inventory.prisma`, `AuthProvider.tsx`, `session.ts`, `agent.client.ts`, `packages/database/src/inventory-alert.ts`, `apps/agent/src/{server.ts,services/restricted-analysis.ts,jobs/inventory-scan.job.ts}`
- Kết luận chung: **PARTIAL** — frontend FIX đầy đủ; 2 giới hạn backend/Agent ghi nhận (H06, H08), không sửa vì ngoài phạm vi.

## 1. Nguyên nhân gốc (source trước khi sửa)

| Mã | Nguyên nhân | Bằng chứng (dòng cũ) |
|---|---|---|
| RID-06 | `await fetchInventories()` nằm chung `try` với commit; `fetchInventories` tự nuốt lỗi nên refresh lỗi không làm sai kết quả, nhưng modal chỉ đóng **sau** refresh và refresh bật full-page spinner (unmount bảng) | cũ L80-90, L447-449 |
| RID-07 | Không có cơ chế đối soát; khi `importUncertain` chỉ có nút retry, không hiển thị requestId | cũ L1162 |
| RID-08 | `importIntent` là `useRef` → mất khi F5/unmount | cũ L68 |
| RID-09 | Mọi `status < 500` trừ 408/429 xóa intent, gồm **409** và 4xx sau lần UNKNOWN | cũ L456 |
| RID-10 | `importLock` đúng, giải phóng trong `finally` | cũ L67, L354-356, L464 → KEEP |
| RID-11 | Retry dùng `??=` giữ payload, nhưng vẫn tính lại `finalQuantity`/validate chi phí từ form và quy cách mới trước khi gửi | cũ L363-394 |
| — | `handleCloseModal` luôn xóa intent; nút “Hủy” bị chặn nhưng modal mở lại từ nút khác thì mất intent | cũ L257-273 |

## 2. Giả định H01–H10

| ID | Phân loại | Bằng chứng / hệ quả |
|---|---|---|
| H01 | INVALID | Commit trong `$transaction` (`repository.ts:154-232`) rồi mới trả HTTP; mất phản hồi là khả thi. Xử lý: UNKNOWN + replay cùng requestId. |
| H02 | VERIFIED (static + runtime mock) | `idempotencyKey @unique` (`inventory.prisma:122`), `FOR UPDATE` (`repository.ts:161`), replay return trước mọi lệnh ghi (`:170-181`). |
| H03 | INVALID | F5 mất `useRef`. Xử lý: `sessionStorage` theo userId. |
| H04 | UNVERIFIED → giới hạn | `sessionStorage` riêng mỗi tab; 2 tab = 2 requestId độc lập, backend coi là 2 giao dịch hợp lệ. **Không** tuyên bố chống trùng nhiều tab. |
| H05 | INVALID (cho đối soát bằng tồn) | Bán hàng/nhập khác thay đổi tồn đồng thời. Đối soát dùng `referenceType='InventoryImport' && referenceId===requestId` từ `GET /inventory-transactions` (`service.ts:420-423`, `repository.ts:220-222`). |
| H06 | INVALID (PARTIAL backend) | Frontend: payload đóng băng. Backend: `service.ts:446-475` tra quy cách NCC và tính `importQuantity` **trước** kiểm tra replay ở repository → nếu quy cách đổi trong DB, replay `purchaseQuantity` có thể nhận 400/409 dù lần đầu đã commit. Frontend giữ intent (H09) và đối soát ledger xử lý được. Tương tự `ensureInventoryExists` (`service.ts:206-213`, scope active) trả 404 nếu sản phẩm ngừng bán. |
| H07 | VERIFIED | Key `cafe.inventory.import-intent.v1:<userId>`; `AuthProvider` remount theo `role:id` (`AuthProvider.tsx:166`) + `AdminInventoryPage` key theo `user.id`; backend 409 khác actor (`repository.ts:174`). Không lưu token. `clearTransient` (`session.ts:36-40`) **không** xóa key này → intent còn trong tab sau logout nhưng chỉ nạp lại cho đúng userId. |
| H08 | PARTIAL | Agent gọi fire-and-forget sau commit, chặn khi replay (`service.ts:492,512`). Nếu Agent lỗi sau `prepareInventoryAlert`: trạng thái PENDING bền vững, `recoverPendingInventoryAlerts` 5 phút (`server.ts:361-375`). Nếu API chết **giữa commit và `prepareInventoryAlert`**: không có PENDING, chỉ cron quét theo lịch (`inventory-scan.job.ts`, mặc định `5 0 * * *`, cần graph mode) bắt lại. |
| H09 | INVALID | 400/401/403/409 ở retry không chứng minh lần đầu chưa commit (H06). Xử lý: chỉ xóa intent khi 4xx ở **lần đầu** và không có UNKNOWN trước đó. |
| H10 | INVALID | Refresh có thể lỗi. Tách khối riêng, `throwOnError`, toast cảnh báo. |

## 3. Phương án & quyết định

| Mã | Quyết định | Lựa chọn / lý do |
|---|---|---|
| RID-06 | FIX | Đóng modal + xóa intent ngay khi API trả thành công, cập nhật dòng từ response, phát `refresh-notifications` + `inventory-updated`, rồi `fetchInventories({silent, throwOnError})` riêng. Không retry ghi. |
| RID-07 | FIX | Banner hiển thị requestId; nút “Đối soát lịch sử giao dịch kho” đọc ledger + tồn/lô. Có tx khớp → CONFIRMED_SUCCESS, đóng intent. Không khớp nhưng tải ledger thành công → cho phép nút “Xác nhận chưa ghi nhận — sửa dữ liệu & tạo mã mới” (chỉ bật khi `verifiedNotCommittedRequestId === activeRequestId`). Lỗi tải → giữ intent. Không có nút bỏ qua hình thức. |
| RID-08 | FIX | So sánh: useRef (mất khi F5) / **sessionStorage (chọn: cùng tab, không backend)** / localStorage (lan sang tab khác, rủi ro dùng chéo) / server (cần endpoint+migration, chưa duyệt). Lưu trước khi gửi; khôi phục ở trạng thái UNKNOWN/CONFLICT, không tự gửi; storage lỗi → banner cảnh báo không bảo vệ qua F5. Không xóa theo timeout. |
| RID-09 | FIX | 3 trạng thái: CONFIRMED_SUCCESS / CONFIRMED_NOT_COMMITTED (4xx≠408/409/429 ở lần đầu, hoặc ledger xác minh) / UNKNOWN. 409 → `CONFLICT`: giữ intent, khóa nút submit, bắt buộc đối soát. |
| RID-10 | KEEP | `importLock` useRef, nhánh import riêng, `finally` giải phóng khóa không động vào intent; đối soát cũng dùng khóa. |
| RID-11 | FIX | Khi có intent: bỏ toàn bộ tính toán/validate form, gửi `currentRecord.payload`. Thông điệp quy đổi dùng `supplierSummary` đã đóng băng. Thêm validate regex chi phí như validator backend cho giao dịch mới. |
| RID-12 | DEFER | Logic hai trang đã khác biệt đáng kể (persistence, CONFLICT, ledger). Đề xuất hook `useImportIntent` dùng chung — cần phê duyệt. `AdminInventoryDetailPage.tsx` vẫn dùng useRef, xóa intent ở 4xx sau UNKNOWN và còn nút đối soát không xác minh ledger. |

## 4. File & symbol đã sửa (`AdminInventoryPage.tsx`)

- `ImportIntentRecord` (L31), `getImportStorageKey`, `loadPersistedImportIntent` (L58): đọc/validate/chuẩn hóa intent theo userId; nạp qua `useState` initializer (tránh setState trong effect).
- `AdminInventoryPage` (L109): `key={user.id}` để cô lập state khi đổi tài khoản.
- State mới: `activeImportRequestId`, `importStatus`, `importPersistenceDegraded`, `reconcileHint`, `verifiedNotCommittedRequestId`.
- `persistImportIntent` (L190), `clearPersistedImportIntent`, `clearActiveImportIntent` (L209).
- `fetchInventories` (L219): tùy chọn `silent/throwOnError`, đồng bộ `selectedInventory`.
- `handleOpenModal` (L376): đang có intent → mở lại modal import đã khóa.
- `forceCloseAndResetModal` (L442), `handleCloseModal` (L459): chặn đóng khi khóa/intent.
- `handleReconcilePendingImport` (L465), `handleReleaseVerifiedNotCommitted` (L545).
- `handleModalSubmit` nhánh import (L631-L800): state machine; phân loại lỗi tại L781.
- JSX banner đối soát (≈L1560-1600), submit disabled khi CONFLICT, `Modal.onClose` chặn theo intent.
- Nhánh adjust/threshold/create_pr: giữ logic; chuyển refresh sau đóng modal và bỏ `setModalLoading` thừa.

## 5. AC01–AC20

| ID | Trạng thái | Bằng chứng |
|---|---|---|
| AC01 | PASS_RUNTIME | Harness T1: tồn 10→15, real validator/service/repository + mock transaction. |
| AC02 | PASS_RUNTIME | T1: 3 submit đồng bộ → 1 lệnh gọi API. |
| AC03 | PASS_RUNTIME | T2: `deepEqual(call0, call1)`. |
| AC04 | PASS_RUNTIME | T2: commit rồi mất phản hồi, retry → replay, tồn giữ 34. |
| AC05 | PASS_RUNTIME | T3: 409 → `CONFLICT`, intent còn, nút submit disabled. |
| AC06 | PASS_RUNTIME | T3: 400 sau UNKNOWN → intent và requestId giữ nguyên. |
| AC07 | PASS_RUNTIME | T1: refresh ném lỗi → modal đóng, intent xóa, toast warning. |
| AC08 | PASS_RUNTIME | T3 (chưa commit → mở khóa có điều kiện), T4 (đã commit → đóng intent qua `referenceId`). |
| AC09 | PASS_RUNTIME | T2/T3: không đóng modal, không có nút giải phóng trước khi xác minh ledger. |
| AC10 | PASS_RUNTIME | T1: giao dịch thứ 2 UUID khác. |
| AC11 | PASS_RUNTIME | T2: đổi `conversionQuantity` 12→24 trước retry, payload không đổi. |
| AC12 | PASS_RUNTIME | T4: khôi phục từ sessionStorage, hiển thị requestId, 0 lệnh POST tự động. |
| AC13 | PASS_RUNTIME | T4: admin-2 không thấy intent admin-1; đổi user trong cùng cây → ẩn intent. |
| AC14 | PASS_STATIC | Không tuyên bố hỗ trợ nhiều tab (mục H04, §7). |
| AC15 | PASS_RUNTIME (mock) | T2: batches=2, transactions=1, costPrice không đổi sau replay. Chưa chạy PostgreSQL thật. |
| AC16 | PASS_RUNTIME (mock) | T2: agentCalls giữ 2 sau replay. |
| AC17 | PARTIAL | Đã xác định giới hạn H08; chưa kiểm runtime Agent. |
| AC18 | PASS_RUNTIME | T5: adjust (delta=2), threshold (15), create_pr (điều hướng) + `inventory-ui-contract` pass. |
| AC19 | PASS_RUNTIME | Web `tsc -b` exit 0. |
| AC20 | PASS_STATIC | Chỉ 1 source sửa; harness ở thư mục scratch, không thuộc repo. |

## 6. Lệnh kiểm thử

1. `node apps/web/node_modules/typescript/bin/tsc -b --pretty false apps/web/tsconfig.json` → exit 0
2. `node node_modules/eslint/bin/eslint.js --config apps/web/eslint.config.js apps/web/src/pages/admin/AdminInventoryPage.tsx` → exit 0 (lần 1 lỗi `react-hooks/set-state-in-effect`, đã sửa bằng initializer)
3. `node --test apps/api/tests/inventory-ui-contract.test.cjs apps/web/tests/inventory-verification.test.cjs apps/web/tests/ingredient-admin.test.cjs apps/api/tests/inventory-core.test.cjs` → exit 0, 30/30
4. `node --test <brain>/scratch/verify-inventory-import-consistency.cjs` → exit 0, 5/5 (hook runtime tự viết, không Playwright, không DB)
5. `git diff --check -- apps/web/src/pages/admin/AdminInventoryPage.tsx` → exit 0

Không chạy: full monorepo suite, PostgreSQL concurrency thật, Agent runtime.

## 7. Giới hạn còn tồn tại

1. Nhiều tab/nhiều người: chỉ chống trùng cùng requestId; 2 tab nhập cùng phiếu sẽ tạo 2 giao dịch.
2. `GET /inventory-transactions` không phân trang (`repository.ts:122-128`) — đối soát tải toàn bộ ledger; chậm khi dữ liệu lớn.
3. H06 backend: replay chưa được kiểm trước tra cứu quy cách NCC/scope active.
4. H08: crash giữa commit và `prepareInventoryAlert` chỉ được cron theo lịch bắt lại.
5. sessionStorage bị chặn → chỉ bảo vệ trong phiên hiện tại (có banner cảnh báo).
6. Ngoài phạm vi: `apps/web/tests/lot-admin.test.cjs:113` ngày cố định (pre-existing).

## 8. Phạm vi cần phê duyệt

- Backend: chuyển kiểm tra replay `idempotencyKey` lên trước tra cứu NCC/`ensureInventoryExists` trong `importInventory` (H06).
- API: `GET /inventory-transactions?referenceId=` hoặc `GET /inventories/import/:requestId` để đối soát nhẹ.
- Outbox/PENDING ghi trong cùng transaction nhập kho (H08).
- RID-12: hook `useImportIntent` dùng chung và áp cho `AdminInventoryDetailPage.tsx`.
