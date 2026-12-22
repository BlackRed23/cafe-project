# Nhận hàng và đánh giá nhu cầu
## Khóa phạm vi trước sửa
Dòng theo bản làm việc đầu vào. Backend trong apps/api/src/modules/purchase, UI trong apps/web/src.

|ID|File|Hàm hoặc vùng|Dòng|Nguyên nhân và hậu quả|Phương án|Loại|
|---|---|---|---|---|---|---|
|01|purchase.service.ts, api/purchaseRequests.api.ts|receive|727,761–777,143|quantity gồm cả hàng giữ chỗ, replay luôn an toàn|readVerifiedStockState cho cả hai, thiếu dữ liệu cảnh báo|FIX|
|02|purchase.validator.ts, purchase-order.validator.ts, purchase.repository.ts|receive, batches|47,68,427–519,593|bắt ngày trước khi biết loại, chặn lô hợp lệ|cho thiếu ở schema, kiểm tra theo hàng trong transaction|FIX|
|02|purchase-order.service.ts, purchase-receipt-context.service.ts, purchase.service.ts, purchase.controller.ts|include, get, toDto, receive|35,20–67,297,33,1351|thiếu phân loại trên DTO, DRAFT đọc ngày vắng|truyền chính sách cho ADMIN và STAFF, giữ ngưỡng khi có ngày|FIX|
|02|types/purchasing.types.ts, types/purchaseRequest.types.ts, api/purchaseRequests.api.ts|item, batches|13,52,69,58,137|kiểu bắt buộc ngày|đồng bộ DTO|FIX|
|02,03|pages/admin/AdminPurchaseRequestDetailPage.tsx, pages/admin/AdminPurchasingWorkspace.tsx|receive, openAction, submit, poAction|336–356,487,654,1065,1292–1463,268–383|hai form bỏ qua phân loại và khóa xác nhận trước SMTP|dùng lotImportExpiryError, một ghi chú, giữ xác nhận và khóa gửi lặp|FIX|
|03|purchase-order.service.ts, purchase.service.ts, purchase.repository.ts|confirm, emailStatusForRequest, receive|986–1012,196,755,360|đòi SMTP và đồng nhất SENT với email|cho CREATED dùng ADMIN_ATTESTATION, giữ kiểm tra SMTP khi gửi thật|FIX|
|03|apps/api/tests/unified-purchase-workflow.cafedb.cjs|mixed|279–282|test cũ đòi từ chối|kiểm tra quyền, ghi chú, replay riêng với SMTP|FIX|
|02|ingredient.service.ts, inventory.repository.ts, simulate-sale.repository.ts|import, FEFO|371–466,147–204,844–846|đã kiểm ngày, nguyên liệu cho null, sản phẩm yêu cầu ngày|giữ FEFO, giá vốn, schema|KEEP|
|V01|agent.client.ts, restricted-analysis.ts, read-only-graph.ts, pending-purchase-graph.ts, automatic-purchase-draft.service.ts, purchase-reconciliation.ts|scanCommittedBusinessEvent, executeScoped, readAutomaticPurchasePlan|850,187–222,26–192,620,100,420–460,427|đã xét PR mở, tuần tự, có kiểm tra cũ|xác minh, không đổi model|KEEP|
|V01 bổ sung đã duyệt|packages/database/src/inventory-alert.ts|transition|136,203–216|PostgreSQL nhận lại A sau B do chỉ giữ eventKey cuối, có thể làm mất quyền xử lý B|tra bản ghi đã tiếp nhận theo nguồn và mặt hàng dưới khóa hiện tại, không đổi schema|FIX|

## Phản biện
1. Tồn vật lý không suy ra tồn dùng được. Dùng lại kiểm tra lô, giữ chỗ và tính hợp lệ của Backend. Không cộng hàng đang về vào kho. Ngưỡng không hợp lệ cần đối soát. Lỗi đọc sau commit không được ngăn phát sự kiện.
2. Chỉ bỏ bắt buộc ở UI sẽ vẫn lỗi API. Chỉ bỏ ở schema có thể lọt hàng dễ hỏng. Repository phải quyết định từ dữ liệu hiện hành, giữ chặn chưa phân loại bắt buộc, không tạo ngày giả. PostgreSQL ASC xếp null cuối. Lô sản phẩm có cột ngày bắt buộc. Không cho client tự đặt trạng thái chất lượng lô.
3. Trạng thái SENT dùng để tiếp tục nhận, emailSentAt là bằng chứng riêng. Dùng lại event, actor, confirmedAt, fingerprint và hash. Không nới DISPATCH_UNKNOWN hoặc SANDBOX_SENT do rủi ro xác nhận nhầm. Không mở markSent.
4. Tồn phục hồi vẫn truy vấn PR mở. Thêm lần gọi thứ hai có thể gây xử lý lặp. Không suy từ mã tĩnh rằng LLM đã chạy hoặc đã phục hồi sau mất kết nối.

## Kết luận PARTIAL

Kiểm thử ngày 21/12/2026 bằng dữ liệu QA riêng trên PostgreSQL 16. Không đổi model, schema dự án, FEFO, giá vốn hay dependency. Không dùng Playwright.

### Khác biệt trước và sau
- `purchase.service.ts:196–212,745,777–810` thay so sánh quantity và giá trị true cố định bằng receiptStockSafe. Đọc lại từng mặt hàng của PR qua readVerifiedStockState. Lô nguyên liệu AVAILABLE còn hạn hoặc không có hạn, trừ reserved. Hàng đóng gói dùng packagedStockBalance trừ reservedStock. Chỉ báo an toàn nếu dữ liệu hợp lệ và available > threshold. Ngưỡng không dương hoặc đang kiểm kê khiến kết quả cần đối soát. Không tính hàng đang về. Phát sự kiện sau repository và trước truy vấn phụ để lỗi đọc/log không chặn sự kiện.
- `purchase.validator.ts:47`, `purchase-order.validator.ts:68` chuyển ngày bắt buộc thành optional/nullable. Form gửi thiếu trường nếu trống. `purchase.repository.ts:427–435,492–525,598–606` kiểm ngày và loại hàng trong transaction, lưu null cho nguyên liệu được phép. Dữ liệu lô PR/PO không nhận trường chất lượng tùy ý. PO vẫn kiểm tra ngưỡng DRAFT khi có ngày. Không tự suy ra sản phẩm đóng gói được miễn HSD. STAFF dùng receipt-context với hai trường phân loại, ADMIN dùng requestItem.ingredient. PR cũ nhận phân loại qua DTO.
- `purchase-order.service.ts:385–391,990–1018` thay khóa SMTP tuyệt đối bằng nhánh CREATED + ADMIN_ATTESTATION. Hash bằng chứng thủ công gắn với PO để hai đơn dùng cùng lời ghi chú không xung đột. API giữ reason và evidenceReference, UI chỉ yêu cầu một ghi chú, lưu actor, confirmedAt và sự kiện MANUAL_CONFIRM. PR chuyển SENT, PO chuyển CONFIRMED. Không tạo dispatch SMTP. ADMIN nhận được PO hỗn hợp trên trang chi tiết. STAFF giữ giới hạn theo receipt-context. Hai màn hình vẫn kiểm tra số lượng, mã lô, trạng thái và xác nhận trước khi nhận.
- `packages/database/src/inventory-alert.ts:136–149,229` trước đây chỉ so eventKey gần nhất. Trước sửa prepare(A), prepare(B), prepare(A) có thể nhận lại A. Sau sửa kiểm tra bản ghi BACKEND_INVENTORY_EVENT_QUALIFIED theo loại, ID mặt hàng và input chuẩn hóa trong khóa PostgreSQL. Áp dụng riêng cho ba loại nhập. Phụ thuộc thời gian lưu nhật ký và định dạng input. Không đảm bảo chống lặp vĩnh viễn sau khi xóa log. Chưa đo chi phí truy vấn khi nhật ký lớn.

### Đường đi dữ liệu và ranh giới quyết định
ADMIN duyệt PR → lập PO → gửi email và xác nhận hoặc Nhập thủ công → kiểm hàng và xác nhận nhận từng phần/đủ → transaction ghi GoodsReceipt, lô, InventoryTransaction, cập nhật số lượng PR/PO → commit → scanCommittedBusinessEvent. Không cho nhận qua PR nếu đã có PO. Idempotency đối chiếu mã, người nhận, đơn và hash nội dung.

Nhập nguyên liệu qua POST /api/ingredients/:id/import → ingredientService.importStock → transaction tạo IngredientBatch và ledger. Hàng đóng gói qua POST /api/inventories/import → importInventory → inventoryRepository.importStock. PO qua POST /api/purchase-orders/:id/receipts → purchaseOrderService.receive → purchaseService.receive → purchaseRepository.receive. Giao dịch thành công mới phát sự kiện. Có khoảng trống nếu tiến trình chết sau commit trước khi lưu PENDING, chưa có thử nghiệm giết tiến trình tại điểm này.

Backend kiểm tra actor và nguồn đã commit, đọc lô, tồn giữ chỗ, ngưỡng, PR mở và trạng thái cảnh báo. Ví dụ GoodsReceipt.findFirst theo id, CONFIRMED, receivedBy → InventoryTransaction.findMany theo GoodsReceipt và referenceId. Ingredient.findUnique và Inventory.findUnique kèm batches, PurchaseRequestItem.findFirst theo phạm vi. Nếu tồn đã phục hồi nhưng PR còn mở, vẫn đánh giá. SystemSetting lưu PENDING/RUNNING và attempt. POST /internal/agent/business-event → server.handleRequest → restricted-analysis.executeScoped → runLiveReadOnlyGraph hoặc runLiveProductReadOnlyGraph → agent-langgraph.ts:468 → generateConfiguredLlmPlan. Agent chỉ chọn công cụ đọc trong danh sách cho phép. Không có bằng chứng LLM tự tính số lượng hay hủy PR.

Backend readAutomaticPurchasePlan trong automatic-purchase-draft.service.ts:336–502 xác định READY, REVIEW hoặc đối soát PR. Tăng, giảm, giữ theo chênh lệch. Chỉ đề xuất CANCEL khi đủ điều kiện, kiểm tra các dòng khác và PO. purchase-reconciliation.ts kiểm phiên bản khi đọc, purchase.service.ts kiểm lại trước xác nhận. Graph pending-purchase không chạy tới bước tạo PR trong các lần provider lỗi. Không coi reconcilePurchaseDemand của giao diện đọc đơn lẻ là tool đã được gọi trong phiên hệ thống.

### AC01–AC20
PASS_RUNTIME chỉ áp dụng phần đã nêu. VERIFIED_STATIC là kiểm tra mã. NOT_RUN là chưa chạy thành công bước tương ứng.

|AC|Mức|Minh chứng|
|---|---|---|
|01|PASS_RUNTIME|Edge InPrivate, trang chi tiết PO hỗn hợp, Nhập thủ công → nhập ghi chú → xác nhận. PostgreSQL ghi CONFIRMED, PR SENT, confirmedAt 10:15:34.501 UTC, emailSentAt null.|
|02|PASS_RUNTIME|Nút khóa khi trống, POST confirm với khoảng trắng trả 400.|
|03|PASS_RUNTIME|Service từ chối STAFF 403. Route adminOnly đã đọc.|
|04|PASS_RUNTIME|SMTP loopback hai lần cùng requestId, nhận đúng một thư, sau đó xác nhận và nhận một phần. Không gửi thư thật.|
|05|PASS_RUNTIME|PO PERISHABLE không ngày trả 400. Ngày đã hết hạn cũng 400.|
|06|PASS_RUNTIME|Cùng request sau rollback, NON_PERISHABLE nhận 201, đúng một lô có ngày null.|
|07|PASS_RUNTIME|Tồn vật lý 1.100 g, giữ 100 g, ngưỡng 1.000 g trả false. Giải phóng giữ chỗ rồi replay trả true.|
|08|PASS_RUNTIME đến graph|HTTP 200 và graph đọc 1.502 g sau nhập. LLM NOT_RUN.|
|09|PASS_RUNTIME đến graph|HTTP 200 và graph sản phẩm bắt đầu. Không có kết quả tool tồn từ LLM.|
|10|PASS_RUNTIME đến graph|Nhận 1/2, PO PARTIALLY_RECEIVED, graph đọc lô và checkpoint. LLM NOT_RUN.|
|11|PASS_RUNTIME Backend|TC03 DECREASE với nhu cầu 10 so với PR 50.|
|12|PASS_RUNTIME Backend|TC đối soát trả CANCEL và xác nhận PR đủ điều kiện.|
|13|PASS_RUNTIME Backend|TC07 còn dòng thiếu, canCancelEntirePr false.|
|14|PASS_RUNTIME Backend|TC06 và truy vấn lại 3 mặt hàng có PO đều REVIEW.|
|15|PASS_RUNTIME|Replay thủ công và SMTP không cộng trùng.|
|16|PASS_RUNTIME Backend|Replay cùng source trả NO_NEW_SHORTAGE. A → B → A bị chặn, không cấp lượt tạo PR thứ hai. Tạo PR qua LLM NOT_RUN.|
|17|PASS_RUNTIME khóa xử lý|Hai nhập liên tiếp, claim A hết hiệu lực, B còn hiệu lực sau replay A. Ghi đè cuối luồng LLM NOT_RUN.|
|18|PARTIAL|Agent ngắt kết nối vẫn commit và lưu sự kiện. STARTUP thử 4 mục, recovered 0 vì provider lỗi. Phục hồi thành công NOT_RUN.|
|19|PASS_RUNTIME|Hai lần nhận lỗi, không GoodsReceipt, tồn vẫn 1.500, số AgentLog giữ 65.|
|20|PASS_RUNTIME Backend|TC10 chặn xác nhận cũ, PR vẫn PENDING, có PR_RECONCILIATION_STALE.|

### Bằng chứng phiên QA
Hai nhóm PR đều SENT, PO PARTIALLY_RECEIVED, không email. Mỗi PO ba dòng, đặt 2 mỗi dòng, chỉ dòng nguyên liệu đã nhận 1. Dữ liệu được tạo từ fixture unified-purchase-workflow. Tồn tính theo đơn vị cơ sở.

|Sự kiện và sourceId|Tồn trước → sau|PR / PO|Graph ID|
|---|---|---|---|
|INGREDIENT_IMPORTED cmxx47gss000173icyqd97qis|1.501 → 1.502 g|cmxx42d4x001i73645lyocxdg / cmxx42dzj00267364tti721qb|94ab1e7777c19d20a00a1c68a71b00c894538d4103a481e5714ed3505fd8b71c|
|INVENTORY_IMPORTED 8b90384b-4cc7-4344-9f15-cc17c1a90212|3 → 4 chai|cùng PR và PO trên|425e9a78baa3c461e6087dc71c66605d433068c54b3ae04a3b3a982205dec0cf|
|PURCHASE_RECEIVED cmxx4eq4p000173jo3zrpaus3|500 → 1.500 g|cmxx4a45q001i73ysa9qtm3k2 / cmxx4a4pf002673ystzdoskz8|11494fb1ec25c1df84b3f3154a2fa5f4062e19dc92770184e3b817b2fdbf6987|

Trong phiên HTTP riêng với Agent mất kết nối, nguồn PO cmxx42oc9000773pcqdbkzpol đưa tồn từ 500 lên 1.500 g, nguyên liệu cmxx42olt000d73pca7b5auxc lên 1.501 g, sản phẩm 19fa4ee9-a130-455b-a6c8-b607a651a2ab từ 2 lên 3. Cả ba qualified true. Recovery run e6cd6b35-b9f1-47f4-beb5-d5f00721ed01 ghi FAILED. Phiên thử thứ tự sau sửa dùng A cmxx4fpa4000173wsp5er2n0q và B cmxx4fpdw000573wsbounvoa0.

Thứ tự node nguyên liệu và PO là intake → data_collector → perception_collection → inventory_observation HELD → audit CHECKPOINTED. Sản phẩm đi từ intake → inventory_observation HELD → audit CHECKPOINTED. AgentLLM ghi model deepseek-v4.1-flash-1017, PROVIDER_UNAVAILABLE 503 ở nguyên liệu và PO. Sản phẩm trong thời gian chờ, httpStatus null. Không xác nhận được model thực thi phía nhà cung cấp. Không có tool call trả về, tham số dưới đây chỉ là ứng viên. Truy vấn riêng readAutomaticPurchasePlan trả EXISTING, REVIEW, canCancelEntirePr=false cho cả ba.

Prompt đầu vào planner đã quan sát, không phải bản chụp toàn bộ HTTP gửi provider. Dòng PO dựng lại theo mẫu cùng ID và tồn từ bản ghi vì đầu ra quan sát bị cắt.

```text
Target ingredientId cmxx42cbf000n7364nz08g3ix. Choose the first inventory read to verify current ingredient stock and expiry lots. Current verified stock: 1502 g; available: 1502; threshold: 2000. Select exactly ONE available READ or CALCULATION tool. Use only the verified input for the chosen tool; never invent IDs or extra fields. This is analysis only: no purchase, approval, or writes. Verified tool inputs: [{"tool":"getIngredientAvailability","input":{"ingredientId":"cmxx42cbf000n7364nz08g3ix"}},{"tool":"getIngredientBatches","input":{"ingredientId":"cmxx42cbf000n7364nz08g3ix"}}]

Target productId cmxx42c730004736435blax0m. Inspect current packaged-product stock, reservations and expiry lots. Select exactly ONE available READ or CALCULATION tool. Use only the verified input for the chosen tool; never invent IDs or extra fields. This is analysis only: no purchase, approval, or writes. Verified tool inputs: [{"tool":"getProductInventoryEvidence","input":{"productId":"cmxx42c730004736435blax0m"}}]

Target ingredientId cmxx4a3mu000n73ys6s8q6n60. Choose the first inventory read to verify current ingredient stock and expiry lots. Current verified stock: 1500 g; available: 1500; threshold: 2000. Select exactly ONE available READ or CALCULATION tool. Use only the verified input for the chosen tool; never invent IDs or extra fields. This is analysis only: no purchase, approval, or writes. Verified tool inputs: [{"tool":"getIngredientAvailability","input":{"ingredientId":"cmxx4a3mu000n73ys6s8q6n60"}},{"tool":"getIngredientBatches","input":{"ingredientId":"cmxx4a3mu000n73ys6s8q6n60"}}]
```

### Kiểm chứng và phần còn lại
- PASS_RUNTIME cho tsc database, API và Web, Vite build bằng WSL vào thư mục tạm. Do liên kết workspace Linux trên Windows, tsc API dùng cấu hình tạm ánh xạ package nội bộ và declaration tạo từ packages/types. Kiểm thử dùng Prisma engine Windows sẵn có và ánh xạ module tạm. Không xác nhận build nguyên monorepo. Phiên Agent dùng dist hiện có kèm quan sát planner trong tiến trình thử, chưa xác nhận dist trùng mọi sửa đổi chưa commit ở source Agent.
- PASS_RUNTIME cho apps/api/tests/unified-purchase-workflow.cafedb.cjs và apps/api/tests/pr-reconciliation-restore.test.cjs trong cả hai chế độ, 2/2 mỗi lượt, 0 bỏ qua. Đã dọn khóa store.email do fixture SMTP tạo ở lần chạy trước và bổ sung cleanup. Dữ liệu QA tạo bằng db push vào cụm riêng, không kiểm toàn bộ trigger từ migrations.
- BLOCKED cho npm test do manifest phát hiện checksum apps/web/tests/agent-workspace.test.cjs lệch trước sửa. Không thay manifest. Một số test trình duyệt dùng Playwright nằm ngoài cách kiểm thử được phép.
- Edge thật đã kiểm xác nhận thủ công trên PR. Form nhận qua UI, UI nhập trực tiếp, PR legacy không PO, thao tác STAFF thực tế, FEFO runtime, INCREASE và KEEP runtime chưa chạy. HTTP và Agent được kiểm theo từng đoạn, không có phiên hoàn chỉnh UI → LLM → tool. Cần chạy lại khi provider hoạt động và manifest được đối chiếu. Chưa xác nhận phục hồi hoàn tất hay tạo đề xuất sau lỗi provider.
