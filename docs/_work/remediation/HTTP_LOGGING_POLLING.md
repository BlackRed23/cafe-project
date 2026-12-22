# Remediation Log — HTTP Logging & Notification Polling (`LOG-01`–`LOG-05`)

## 1. Thời điểm & Phạm vi
- **Thời điểm**: `2026-12-20T21:03+07:00`
- **File mã nguồn đã sửa (2)**:
  - `apps/api/src/common/http-observability.ts:1-104`
  - `apps/web/src/components/admin/NotificationPanel.tsx:195-210`, `227-492`, `511-520`
- **File ngoài phạm vi**: Không chỉnh sửa. Bảo toàn toàn bộ thay đổi chưa commit sẵn có trong workspace (bao gồm `ISS-003` tại `NotificationPanel.tsx:86`).

## 2. Nguyên nhân gốc & Quyết định `FIX/KEEP/DEFER`

| Mã | Nguyên nhân gốc | Quyết định | Lý do cần sửa & Hậu quả nếu không sửa |
|---|---|---|---|
| `LOG-01` | `NotificationPanel.tsx` đặt `setInterval(..., 5000)` gọi 4 API cho `ADMIN` (`getLowStock`, `getPurchaseRequests`, `getAgentLogs`, `getOrders`) và 2 API cho `STAFF` mỗi 5 giây | `FIX` | Gây tải nền 48 req/phút/tab (`ADMIN`) và 24 req/phút/tab (`STAFF`), làm ngập log và tài nguyên DB khi mở nhiều tab. Đổi sang `30_000` ms (`NOTIFICATION_POLL_INTERVAL_MS`), giữ nguyên tải lần đầu và phân quyền `ADMIN`/`STAFF`. |
| `LOG-02` | `observeHttp` (`http-observability.ts`) gọi `console.log` trên mọi sự kiện `res.once('finish')`, kể cả `OPTIONS 204`, `GET 200/304` và mutation `2xx` | `FIX` | Làm nhiễu stdout bởi hàng chục log thành công mỗi phút, che khuất lỗi thật. Chuyển sang **Exception-only HTTP Logging**: chỉ ghi `4xx` (`WARN`), `5xx` (`ERROR`), request chậm `>= 2000ms` (cấu hình qua `HTTP_SLOW_THRESHOLD_MS`, mặc định `2000ms` phù hợp API/Prisma nội bộ mà không báo động giả; `WARN`) và request ngắt sớm trước `writableEnded` (`res.once('close')`, `WARN`), chốt cờ `finalized` chống ghi trùng. |
| `LOG-03` | `observeHttp` chỉ đọc `req.route?.path` nên chỉ thấy path tương đối trong sub-router (ví dụ `/:id` hoặc `/`) hoặc `undefined` với `OPTIONS`/404 | `FIX` | Không xác định được module/endpoint gây lỗi trong log. Chuẩn hóa bằng `joinRouteSegments(req.baseUrl, req.route.path)` (ưu tiên route template), fallback `stripQueryAndSanitizePath(req.originalUrl \|\| req.url)` cắt bỏ hoàn toàn `?query` và `#hash` để không lộ token/tham số nhạy cảm. |
| `LOG-04` | Timer polling chạy liên tục không kiểm tra `document.hidden` và không lắng nghe `visibilitychange` hay thao tác mở chuông | `FIX` | Các tab chạy nền vẫn gọi API liên tục; ngược lại khi người dùng quay lại tab hoặc bấm mở chuông phải đợi chu kỳ tiếp theo. Tạm dừng polling khi `document.hidden === true`, refresh tức thì (`silent`) khi `visibilitychange` về hiển thị hoặc khi mở bảng thông báo (`nextOpen === true`). |
| `LOG-05` | `if (fetching) return;` làm rơi hoàn toàn sự kiện refresh nghiệp vụ (`refresh-notifications`, `agent-logs-updated`, `admin:notifications-refresh`) đến trong lúc request trước chưa xong; đồng thời `NotificationPanel` tự phát `agent-logs-updated` khi có PR mới dễ gây tự kích hoạt lại | `FIX` | Có thể hiển thị dữ liệu cũ sau thao tác mô phỏng bán hàng, nhập kho hoặc duyệt PR, hoặc tạo chuỗi gọi lặp. Bổ sung gộp sự kiện liên tiếp trong cùng tick (`setTimeout(..., 0)`), cờ `pendingRefresh`/`pendingInteractive` chạy đúng 1 lần sau khi request hiện tại kết thúc, gắn `detail.source = "notification-panel"` để bỏ qua sự kiện tự phát, và dọn sạch timer/listener + chặn `setState` sau unmount (`cancelled`). |
| Pre-existing `AdminInventoryDetailPage.tsx:234` | Lỗi TS2345 thiếu `requestId` có sẵn trong workspace ngoài phạm vi | `DEFER` | Ngoài phạm vi file được phép sửa. Không can thiệp. |
| `AdminNotificationsPage.tsx` | Trang `/admin/notifications` chỉ fetch khi mount/event, không có polling nền 5s | `KEEP` | Ngoài phạm vi `NotificationPanel.tsx` và không gây tải polling định kỳ. |

## 3. Chi tiết thay đổi (`file:line`)

1. `apps/api/src/common/http-observability.ts:5-40`:
   - Khai báo ngưỡng `DEFAULT_SLOW_HTTP_THRESHOLD_MS = 2000` (hỗ trợ override qua `process.env.HTTP_SLOW_THRESHOLD_MS`).
   - Thêm `joinRouteSegments`, `stripQueryAndSanitizePath`, `resolveFullRoute` để ghép `req.baseUrl + req.route.path` hoặc fallback path sạch không chứa query/hash.
2. `apps/api/src/common/http-observability.ts:42-104`:
   - Giữ `requestId`, `res.locals.requestId`, header `X-Request-Id`.
   - Chỉ xuất log JSON (`console.error` cho `5xx`, `console.warn` cho `4xx` / slow / aborted) với đầy đủ `level`, `event`, `timestamp`, `requestId`, `method`, `route`, `workflowId`, `status`, `durationMs`; dùng `finalized` ngăn ghi trùng giữa `finish` và `close`.
3. `apps/web/src/components/admin/NotificationPanel.tsx:195-210`, `227-492`, `511-520`:
   - Đổi chu kỳ polling sang `30_000` ms; bỏ qua tick polling khi `document.hidden`.
   - Gộp các yêu cầu refresh liên tiếp (`scheduleCoalescedRefresh`), hàng đợi đơn `pendingRefresh` khi `fetching = true`.
   - Gắn `detail: { source: "notification-panel" }` cho 3 `CustomEvent` phát ra khi có PR mới và bỏ qua sự kiện tự phát trong `handleRefresh`.
   - Refresh ngay khi tab hiển thị lại (`visibilitychange`) hoặc khi người dùng mở chuông (`onClick` khi `!open`).
   - Dọn dẹp `coalesceTimer`, `interval`, 3 listener `window`, listener `document` và chặn mọi cập nhật state khi `cancelled = true`.

## 4. Kết quả Acceptance Criteria (`AC01`–`AC12`)

| ID | Điều kiện | Kết quả | Bằng chứng xác minh |
|---|---|---|---|
| `AC01` | `OPTIONS 204` không xuất log | `PASS` | `http-observability.ts:60-62` + runtime harness Express (`OPTIONS /api/test/items` → 204, 0 log, vẫn có `X-Request-Id`) |
| `AC02` | `GET 200/304` thông thường không xuất log | `PASS` | `http-observability.ts:60-62` + runtime harness (`GET 200`, `GET 304` nhanh → 0 log) |
| `AC03` | `POST/PUT/PATCH/DELETE` thành công thông thường không xuất log | `PASS` | `http-observability.ts:60-62` + runtime harness (`POST 201`, `PUT/PATCH 200`, `DELETE 204` → 0 log) |
| `AC04` | HTTP `4xx/5xx` và request chậm vẫn có log | `PASS` | `http-observability.ts:56-90` + runtime harness (`400` → `warn`, `500` → `error`, `200` chậm → `warn` với `slow: true`, ngắt kết nối → `warn` với `aborted: true`) |
| `AC05` | Log ngoại lệ có route đầy đủ và `requestId` | `PASS` | `resolveFullRoute` trả `/api/test/bad/:id` (template) hoặc `/api/unknown/path` (đã cắt `?access_token=...`), kèm `requestId` khớp `X-Request-Id` |
| `AC06` | Polling 30 giây, giữ phân quyền | `PASS` | `NOTIFICATION_POLL_INTERVAL_MS = 30_000` (`NotificationPanel.tsx:195,461`); harness xác nhận `ADMIN` gọi 4 API, `STAFF` gọi 2 API |
| `AC07` | Không polling định kỳ khi ẩn tab | `PASS` | `NotificationPanel.tsx:247-249,459` + harness mô phỏng `document.hidden = true` (0 API phát sinh khi tick interval) |
| `AC08` | Refresh ngay khi quay lại tab hoặc mở thông báo | `PASS` | `NotificationPanel.tsx:473-477,513-519` + harness xác nhận cả `visibilitychange` (`hidden=false`) và mở chuông đều gọi refresh ngay (đóng chuông không gọi thừa) |
| `AC09` | Không chồng request, không mất refresh nghiệp vụ | `PASS` | `NotificationPanel.tsx:250-258,415-421,425-445` + harness bắn 3 sự kiện khi đang `fetching` → không chồng request và chạy bù đúng 1 lần sau khi xong |
| `AC10` | Không rò rỉ timer/listener hoặc tạo vòng lặp refresh | `PASS` | `NotificationPanel.tsx:379-383,463-471,483-491` + harness xác nhận `agent-logs-updated` tự phát không gây self-refresh, unmount xóa hết timer/listener và 0 `setState` sau unmount |
| `AC11` | Không ảnh hưởng toast, Agent, tồn kho, đơn hàng, PR | `PASS` | Giữ nguyên toàn bộ `buildNotifications` và phân nhánh toast; `agent-pr-notification.test.cjs` `7/7 PASS`, `simulate-sale-restore.test.cjs` `7/7 PASS` |
| `AC12` | Không thay đổi ngoài phạm vi | `PASS` | `git status --short` & `git diff --stat` xác nhận chỉ 2 file mã nguồn trong phạm vi được chỉnh sửa |

## 5. Lệnh kiểm thử, Exit Code & Lỗi tồn tại

1. `node --test apps/web/tests/agent-pr-notification.test.cjs` → **Exit code `0`** (`7/7 PASS`).
2. `node --test apps/web/tests/simulate-sale-restore.test.cjs` → **Exit code `0`** (`7/7 PASS`).
3. Harness runtime Express in-process kiểm chứng `observeHttp` (`AC01`–`AC05`) → **Exit code `0`** (`VERIFY_HTTP_OBSERVABILITY_PASS`).
4. Harness runtime hook kiểm chứng `NotificationPanel` (`AC06`–`AC11`) → **Exit code `0`** (`VERIFY_NOTIFICATION_PANEL_PASS`).
5. `node node_modules/typescript/bin/tsc --noEmit --strict --esModuleInterop --skipLibCheck apps/api/src/common/http-observability.ts` → **Exit code `0`** (0 lỗi ở `http-observability.ts`).
   - *Lưu ý pre-existing*: `node node_modules/typescript/bin/tsc --noEmit --pretty false -p apps/api/tsconfig.json` trả exit code `1` do workspace packages (`@cafe-project/database`, `@cafe-project/agent`, `@cafe-project/types`) chưa build `dist/` trong môi trường hiện tại; **0 lỗi tại `http-observability.ts`**.
6. `node apps/web/node_modules/typescript/bin/tsc -b --pretty false apps/web/tsconfig.json` → **Exit code `1`** do 1 lỗi pre-existing ngoài phạm vi tại `apps/web/src/pages/admin/AdminInventoryDetailPage.tsx(234,44): error TS2345` (thiếu `requestId`); **0 lỗi tại `NotificationPanel.tsx`**.
7. `git diff --check` → **Exit code `0`** (0 lỗi whitespace/conflict).
