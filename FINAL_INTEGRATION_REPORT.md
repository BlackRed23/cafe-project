# Tích hợp Agent và mua hàng • PARTIAL

Ngày 17/12/2026, giờ Việt Nam. Bằng chứng dưới đây thuộc checkout đang sửa và cơ sở dữ liệu thử nghiệm tách biệt. PR là phiếu đề nghị mua, PO là đơn đặt hàng.

## 1. Baseline và GATE 01

Nhánh main tại `1432f026cab05c2993aa5c6974fbc5063c5f753c`, sau origin/main 4 commit. Trong 10 worktree đã kiểm tra có bản detached ở 34fc990 và review/final-thesis-audit ở 377c903. Không tìm thấy patch riêng cần nhập trong phạm vi khảo sát. Ba phần LangGraph, mua hàng và quan sát runtime đều hiện diện dưới dạng thay đổi cục bộ. SHA riêng lẻ không tái tạo được bản này. Giữ nguyên công việc có sẵn, không stage, commit, push hay triển khai.

## 2. Lỗi tích hợp và GATE 02

Đường tự động còn chọn điều khoản và ghi từng phiếu riêng. Lượt chạy thật đầu tiên báo GRAPH_EVIDENCE_UNVERIFIED. Khi khôi phục, trạng thái AGGREGATING hết lease có thể bỏ sót phần còn lại. Manifest ban đầu chỉ có 109 trong 115 suite. Build ban đầu thành công, không tái hiện TS2345.

## 3. Nguyên nhân

Luồng tự động và dịch vụ mua theo lô dùng hai cách lập kế hoạch. Bằng chứng của graph con bị tra theo checkpoint cha. Khóa replay chưa phân biệt đủ phạm vi mặt hàng. Trạng thái ghi thành công ở API và trạng thái đã nhận phản hồi ở Agent có thể khác nhau. Một số fixture, mock và kiểm tra phân quyền dùng hợp đồng cũ.

## 4. Kiến trúc sau tích hợp

Agent quan sát tồn kho, gọi công cụ theo quyền từng đối tượng rồi tập hợp mục READY. Graph điều phối gửi nhóm đã kiểm chứng đến API. API tính lại trên dữ liệu hiện hành, so sánh kế hoạch, kiểm tra trùng và ghi nhóm trong giao dịch. Agent đối soát từng dòng với PR và audit trước khi đánh dấu hoàn thành. ADMIN duyệt riêng trước khi tạo PO.

## 5. Nhu cầu và GATE 03

`packages/database/src/demand-history.ts` lấy biến động âm đã ghi nhận của đơn hoàn tất. Sản phẩm đóng gói không công thức dùng ORDER. Nguyên liệu công thức dùng CONSUME cho SALE và REMAKE. Không cộng thêm thành phẩm pha chế vào nhu cầu nguyên liệu.

- Tốc độ ngày lấy mức lớn nhất từ trung bình các cửa sổ 7, 14 và 30 ngày. Thiếu lịch sử dùng 0 và gắn cờ. Đợt tăng ngắn có thể làm dự báo cao.
- Tồn khả dụng bằng lượng lô dùng được trừ phần giữ chỗ. Lô cận hạn còn dùng được được tính vào tồn và đánh giá rủi ro riêng.
- Hàng về chỉ tính CONFIRMED và PARTIALLY_RECEIVED, mỗi dòng lấy max(0, đặt − đã nhận) nhân hệ số quy đổi.
- Khi khả dụng ≤ ngưỡng, nhu cầu bằng max(0, ngưỡng + tốc độ × (ngày kế hoạch + thời gian giao) − khả dụng − hàng về). Làm tròn lên tới ba chữ số thập phân rồi áp dụng quy cách mua. Bỏ qua lượng bằng 0. PR mở chặn mua trùng qua ACTIVE_PR_EXISTS, không cộng như hàng đã xác nhận.

## 6. Nhà cung cấp và GATE 04

Lọc nhà cung cấp đang hoạt động, ánh xạ, giá, quy đổi, MOQ, quy cách và thời gian giao hợp lệ. Ưu tiên mức cần xác minh, rủi ro hạn dùng, chi phí ước tính gồm giao hàng, nhà cung cấp ưu tiên, thời gian giao và ID. Phí và ngưỡng miễn phí xét theo ứng viên. Tổng hàng trên PR không cộng lặp phí từng dòng. Chưa tối ưu phí vận chuyển cho toàn nhóm.

## 7. Gom nhóm

Lượt ADMIN trên PostgreSQL tạo `cmxqdmaz9001i73fwfxxbm24t` gồm A+B+C và `cmxqdmb01001n73fwjrj4o982` gồm D. Lượt theo lịch tạo 3 PR cho 5 dòng, gồm hai nhóm nhà cung cấp và một phiếu chờ xác minh. Không tự tạo PO. Cả PRODUCT và INGREDIENT đều qua kiểm tra bằng chứng khi thiếu nhà cung cấp.

## 8. Hợp đồng thống nhất và GATE 05

`POST /api/agent/internal/unified-purchase-plan` lập kế hoạch. `POST /api/agent/internal/unified-purchase-requests` nhận tham chiếu theo thứ tự, bằng chứng đọc, khóa nguồn và thông tin graph. Kiểm tra chủ thể ADMIN hoặc SYSTEM, phạm vi token, graph cha và hành động, hash điều khoản dưới khóa. Đường cũ purchase-draft-plan và pending-purchase-requests giữ tương thích qua cùng nghiệp vụ.

## 9. Idempotency và GATE 06

Khóa lô dùng tiền tố agent-batch theo hash chủ thể và phiên quét, hậu tố theo nhóm và phạm vi dòng. Phiếu thiếu nhà cung cấp có khóa audit riêng. Replay cùng ý định trả kết quả đã lưu. Nhu cầu mới sau từ chối cần khóa mới. Kiểm thử PostgreSQL với cùng khóa và khác khóa đồng thời xác nhận không nhân đôi PR. Có kiểm tra phiếu đang mở, từ chối rồi phát sinh lại, phục hồi tồn dẫn đến CANCEL và không thiếu hàng.

## 10. Checkpoint, GATE 07 và GATE 08

Repository tra theo graphId với khóa `.run.<graphId>` và hỗ trợ checkpoint cũ. resume_checkpoint về policy hoặc audit. D4 lập lại kế hoạch một lần, giới hạn graph 35. Phiên AGGREGATING còn lease được giữ, hết lease đưa lại hàng đợi, giữ dòng CREATION đã xác nhận. Đối soát UNCONFIRMED có giới hạn 5 lần.

Thử nghiệm ngắt phản hồi HTTP ngay sau commit thật ghi nhận “Post-commit response dropped once; both supplier PRs reconciled.” Đây là mất phản hồi, chưa chứng minh kill tiến trình tại mọi ranh giới LLM, công cụ, ghi và audit.

Lịch `5 0 * * *` theo Asia/Ho_Chi_Minh. Kiểm tra phục hồi mỗi 300000 ms, worker 2000 ms, lease 90000 ms. STARTUP và PERIODIC phân biệt theo nguồn. Lượt rỗng quan sát 0 claim và 0 lần gọi LLM. Chưa chạy soak test nhiều chu kỳ để loại trừ mọi trường hợp chồng lịch và lặp log.

## 11. LLM thật và GATE 09

Mô hình `deepseek-v4.1-flash-1017`. Trích dữ liệu đã lọc từ hai lượt riêng biệt.

- ADMIN, graph `21960a667b3115ff5877581c7ec14029de0f21da7362e5b5f557284edf18cfcb`. intake → inventory_observation → tool_registry → product_analysis → purchase_planning → audit. Có sự kiện chọn và xác minh ở bước lập kế hoạch. 12 HTTP request, 8873 token vào và 2184 ra, tổng 11057.
- Request `8a9d8557-48cd-4180-8381-a136fa3d06b8` HTTP 200 trong 4229 ms, phản hồi provider 4239 ms, 568 + 76 token. Đầu vào “Target productId cmxqdliyc000473fweoaah2o1. Inspect current packaged-product stock, reservations and expiry lots.”
- Tool call gốc `call_e34084cc2a5035bed6b97303` chọn `getProductInventoryEvidence({"productId":"cmxqdliyc000473fweoaah2o1"})`. Registry `2170365f-9530-4c50-bce3-b4c292bc7f64` trả trích đoạn `{"physical":2,"reserved":0,"minThreshold":10}`. Có 14 kết quả registry hợp lệ gồm 4 getPurchaseDraftPlan, 4 createDraftPurchaseRequest và 2 mỗi loại getProductInventoryEvidence, getIngredientAvailability, getIngredientBatches. Việc chọn công cụ không đồng nghĩa ghi DB. Mã nghiệp vụ kiểm tra quyền, tính lượng và ghi theo nhóm.
- Theo lịch, run `c1a744c7-f421-4ccb-b105-11ea89ebe7b8` lúc 2026-12-16T17:12:26.182Z, VERIFIED, nhận 5 và phân tích 5, 14 lần gọi, 10060 + 2371 = 12431 token, 32497 ms. Ba PR `cmxqe1sfg001i73e0239k4pij`, `cmxqe1sg9001n73e0mz4qf1u9`, `cmxqe1sla001q73e0llno7y83`.

## 12. Thông báo ADMIN và GATE 10

Kiểm tra lưu, đánh dấu gửi, lọc nội dung và dựng thông báo web cho completed, partial và failed. Đọc log qua HTTP cho ADMIN trả 200, STAFF và CUSTOMER trả 403. Đối soát dùng upsert để tránh lặp. Chưa xác minh trực quan từng trường lý do gián đoạn, dòng còn lại, PR cũ và mới cùng hướng dẫn ADMIN trên giao diện.

## 13. Tệp liên quan và GATE 12

Phân loại theo vai trò, bao gồm tệp đã có thay đổi trước lượt tích hợp.

| Quyết định | Tệp | Trách nhiệm |
|---|---|---|
| KEEP | packages/database/src/demand-history.ts, packages/database/src/purchase-reconciliation.ts | Lịch sử và đối soát |
| MERGE | apps/api/src/modules/purchase/purchase-intelligence.service.ts, automatic-purchase-draft.service.ts | Chính sách, kiểm tra và ghi PR |
| REFACTOR | apps/api/src/modules/agent/agent.route.ts, agent-read-attestation.ts | Hợp đồng và bằng chứng |
| REFACTOR | apps/agent/src/workflows/orchestration/pending-purchase-graph.ts, apps/agent/src/services/restricted-analysis.ts | Phạm vi công cụ, gom và xác minh |
| REFACTOR | apps/agent/src/services/agent.service.ts, purchase-scan-session.ts, scan-recovery.ts | Lưu tiến độ và phục hồi |
| REFACTOR | apps/agent/src/integrations/llm/demo-trace.ts, apps/api/src/modules/simulate-sale/simulate-sale.repository.ts | Lint và khoảng trắng |
| REFACTOR | scripts/ci/run-regression.cjs, testing/manifests/regression.json | Chỉ cấp URL thử nghiệm cho suite PostgreSQL |
| REFACTOR | apps/agent/tests/{runtime-recovery.pg,internal-auth.test,ingredient-agent-scan.test}.cjs | Lease, quyền và quét |
| REFACTOR | apps/api/tests/{unified-purchase-workflow.cafedb,order-remake-direct.test,simulation-restore-batch.test,inventory-consistency.test,p1-tool-registry.test,security-round2.test}.cjs | Vòng đời, quyền sở hữu, số lượng, fixture và mock |
| REFACTOR | apps/web/fixtures/src/main.tsx, apps/web/tests/{design-system,sales-admin}.test.cjs | Email, ToastProvider và quyền làm lại |

## 14. DELETE và bằng chứng

Năm tệp đã ở trạng thái xóa khi bắt đầu. Không xóa thêm trong lượt này.

- `apps/agent/src/workflows/orchestration/optimized-purchase-batch.ts`
- `apps/agent/src/workflows/planning/procurement-milp-graph.ts`
- `apps/agent/src/workflows/planning/procurement-milp.ts`
- `apps/api/src/modules/purchase/snapshot-digest.ts`
- `packages/database/src/procurement-milp.ts`

Không tìm thấy import hoạt động hay phụ thuộc runtime MILP/GLPK trong phạm vi kiểm tra mã và manifest. Build thành công khi thiếu cả năm tệp. Chưa chứng minh toàn bộ export và đường nạp động ngoài phạm vi này đều được sử dụng.

## 15. Phần trùng đã bỏ

Bỏ resolveDraftTerms và hai đường ghi riêng cho phiếu chuẩn và sơ bộ. Dùng chung đánh giá ứng viên, kiểm tra điều khoản và ghi theo lô. Giữ kiểm tra quyền, chứng thực graph và adapter tương thích. Không coi toàn bộ diff có sẵn là thay đổi của lượt này.

## 16. Kiểm chứng và GATE 11

Chạy từ gốc repo trên Windows. Mã thoát 0 là thành công. Các log tạm có tiền tố `%TEMP%\a04-`.

| Lệnh | Kết quả |
|---|---|
| `npm.cmd ls --depth=0` | 0 |
| `npm.cmd run build -- --concurrency=2` | 0, 6/6 tác vụ gồm database, API, Agent và web |
| `npm.cmd run lint -- --concurrency=2` | 0, 6/6, còn cảnh báo biến môi trường Turbo. Ban đầu lỗi escape dư và createHash không dùng |
| `npm.cmd run check-types -- --concurrency=2` | Lượt đầu 0, 9/9. Lượt chạy đồng thời 1 do prisma generate gặp EPERM khi đổi tên query_engine-windows.dll.node |
| `npm.cmd test` | Baseline 1 do manifest lệch. Sau sửa fixture và hợp đồng, full-12444.jsonl trả 0, 1000/1000 trong 448,837 giây. Sau sửa phục hồi, full-18476.jsonl trả 1, 999 đạt, 1 bị hủy ở mock-recovery.test.cjs dòng 118 vì vượt 60000 ms |
| `git diff --check`, `git diff --stat`, `git diff -- <đường dẫn>` | Kiểm tra thay đổi tracked. Dùng `git diff --no-index -- NUL <đường dẫn>` cho tệp mới, mã 1 biểu thị có diff |

Bằng chứng hồi quy tại `D:\KLTN\cafe-project-artifacts\testing\reports\tier-runs`. Để chạy lại cần cấp CAFE_REGRESSION_PG_URL trỏ tới PostgreSQL thử nghiệm riêng có schema, ADMIN và danh mục thử. Suite thông thường dùng địa chỉ không thể ghi.

Kết quả cuối cùng

- `npm.cmd run check-types -- --concurrency=2` trả 0, 9/9 gồm sinh Prisma Client, 295,769 giây.
- full-15192.jsonl trả 1 do hook đóng trình duyệt vượt 60 giây sau khi 1000 bài đạt. Tách design-system.test.cjs thành lượt riêng trong runner, giữ nguyên timeout và assertion. `node --check scripts/ci/run-regression.cjs` trả 0.
- **`npm.cmd test` trả 0, 115 suite, 1000/1000 đạt, 0 lỗi, 0 hủy, 0 bỏ qua, 694,313 giây**. Bằng chứng `full-19492.jsonl`. Build và lint chạy trước lần đổi thứ tự test cuối cùng.
- Git diff tracked trả 0, không lỗi khoảng trắng. Tệp mới được xem riêng bằng no-index.

## 17. PostgreSQL thật và GATE 13

PostgreSQL 16 cục bộ, cluster tạm, dữ liệu fixture. Dùng `.\node_modules\.bin\prisma.cmd db push --schema packages/database/prisma/schema --skip-generate` trả 0 trước tích hợp. Tách kiểm thử DB khỏi kiểm thử provider thật.

- `node --test apps/api/tests/unified-purchase-workflow.cafedb.cjs` trả 0 ở các lượt unified2, live2, scheduled, mixed3 và drop. Lượt mất phản hồi bật CAFE_SCHEDULED_GRAPH và CAFE_DROP_COMMIT_RESPONSE. Thời lượng suite drop 50614 ms.
- ADMIN duyệt phiếu nhiều dòng, tạo PO có previewHash. Từ chối xác nhận trước khi gửi thư. Gửi lại cùng định danh chỉ tạo một thư tới SMTP loopback. Xác nhận rồi nhận một phần, replay giữ quantityReceived = 1, không nhân đôi PO. Mã đối chiếu `cmxqe08z6002673xotvc7b1pz`. Callback Agent sau nhập hàng báo không khả dụng, chưa xác nhận được chuỗi callback.
- `node apps/agent/tests/runtime-recovery.pg.cjs` trả 0 ở lượt runtime. Lượt runtime2 sau khi thêm fixture nhóm dở dang lỗi mở Prisma Client khi đang sinh mã. Không dùng lần lỗi làm bằng chứng đạt.

Lượt runtime3 bị guard từ chối do cổng 56990. Chạy lại runtime4 đúng cổng thử 56983 trả 0. Phiên hết lease quay về QUEUED, giữ đúng một dòng CREATED và một dòng chưa mua. COMPLETED 1/1, PARTIAL 1/2 và FAILED 0/1 đều có đúng một thông báo, số PR không tăng. ADMIN 200, STAFF và CUSTOMER 403. Cluster đã dừng.

## 18. Nghiệm thu thủ công và GATE 14

Chưa thao tác được UI. Hệ thống xét duyệt tự động từ chối hai lệnh khởi chạy kết hợp Vite, API, Agent và PostgreSQL, không cung cấp lý do chi tiết ngoài chặn theo chính sách. Không dùng Playwright hoặc mock thay nghiệm thu. Bảng chỉ thể hiện mức bằng chứng kỹ thuật.

| E2E | Bằng chứng và phần thiếu |
|---|---|
| 01 | Có tồn thiếu sản phẩm → PR. Chưa nối trực tiếp thao tác bán sản phẩm với lần chạy LLM |
| 02 | Có tồn thiếu nguyên liệu → PR. Chưa nối trực tiếp bán món pha chế với lần chạy LLM |
| 03 | Nhóm hỗn hợp cùng nhà cung cấp tạo PR ba dòng |
| 04 | Tách hai nhóm nhà cung cấp |
| 05 | Mục thiếu nhà cung cấp chờ ADMIN xác minh |
| 06 | PR mở chặn trùng. Kiểm tra lượng PO còn về trong tính nhu cầu, chưa đủ mọi biến thể nhập một phần |
| 07 | Tranh chấp cùng khóa và khác khóa trên PostgreSQL |
| 08 | Kiểm tra lease, chưa kill Agent thật trước ghi |
| 09 | Mất phản hồi sau commit đối soát được hai PR. Chưa kill tiến trình ở đúng điểm đó |
| 10 | Có fixture nhóm hoàn tất một phần. Chưa quan sát worker đi hết phần còn lại sau restart |
| 11 | Khôi phục tồn dẫn tới đối soát hủy đề nghị |
| 12 | Duyệt, tạo PO, gửi SMTP nội bộ, nhận một phần và replay |
| 13 | Không thiếu không tạo PR. Kiểm tra phục hồi rỗng không gọi LLM |
| 14 | Có provider, tool call gốc, kết quả, graph và PR thực tế ở mục 11 |
| 15 | Có kiểm tra quyền HTTP và thông báo ở mục 12, thiếu xem trực tiếp bằng ADMIN |

## 19. Rủi ro còn lại

Ưu tiên nghiệm thu trên bộ dịch vụ phát triển được phép chạy, sau đó thử dừng và khởi động lại Agent tại từng ranh giới trước và sau ghi, kiểm tra audit, callback, tiến độ từng dòng và thông báo. Tránh chạy Prisma generate khi tiến trình khác đang dùng DLL. Cluster thử đã dừng có thể còn dữ liệu trong thư mục tạm do thao tác dọn đệ quy bị chặn.

## 20. Kết luận

**PARTIAL**. Có bằng chứng tích hợp thật từ provider tới PR trên PostgreSQL. Thiếu nghiệm thu UI, chuỗi bán hàng tới PR và phục hồi toàn trình tại mọi điểm gián đoạn. Không đủ điều kiện PASS.
