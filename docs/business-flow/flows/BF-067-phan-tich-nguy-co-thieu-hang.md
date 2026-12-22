# BF-067 · Phân tích nguy cơ thiếu hàng

SUPPORTING · IMPORTANT · VERIFIED_STATIC · Runtime NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Quản trị viên xem hàng đóng gói nào sắp hết, nguyên liệu nào làm hạn chế số phần có thể pha và số liệu nào chưa đáng tin. Trang trả nhận định và việc nên kiểm tra. Kết thúc phân tích không làm thay đổi tồn hoặc đặt mua hàng. [A–F]

## 1. Mục đích, actor và trigger

W27 có hai bảng trên trang kho cho ADMIN. Bảng đóng gói dùng PACKAGED_INVENTORY_ANALYSIS, bảng pha chế dùng PREPARED_INVENTORY_ANALYSIS. Mục đích là hỗ trợ kế hoạch mua. Khi đang gửi hoặc có phiên chạy, UI không khởi tạo thêm. [A]

## 2. Điều kiện thực hiện

POST /api/agent/inventory-analysis/packaged hoặc /prepared yêu cầu ADMIN. W27 gửi theo mục đích, API còn cho danh sách tối đa 200 mã mỗi loại, mỗi mã 1–120 ký tự theo mẫu. Backend bỏ trường ngoài schema, chỉ chuyển productIds hoặc ingredientIds tương ứng. Agent kiểm token, ADMIN và schema nội bộ. GET status cần purpose hoặc sessionId hợp lệ. Đường đọc snapshot yêu cầu token dịch vụ, actorId là ADMIN còn hoạt động, kiểm chuỗi ids tối đa 4.000 ký tự. [A–C]

## 3. Các bước xử lý

1. Express → startInventoryAnalysisViaAgentService → G09 enqueueInventoryAnalysis. Khóa giao dịch theo mục đích. Nếu đã có phiên QUEUED hoặc RUNNING cùng mục đích thì trả phiên đó, nếu không tạo ID, AgentLog, siêu dữ liệu và con trỏ trong SystemSetting. HTTP 202 xác nhận tiếp nhận. Theo ID thì tra đúng phiên, theo mục đích lấy phiên mới nhất, chưa thấy lọc theo người tạo. [B,D]

2. Worker nhận quyền xử lý có hạn, chuyển RUNNING và gia hạn. runInventoryAnalysisSession kiểm công cụ cho phép getProductInventoryEvidence hoặc getIngredientAvailability, gọi một snapshot backend E016 hoặc E017. Nhãn công cụ khác trong danh sách cho phép không chứng minh có lần gọi riêng. [C–E]

3. Ghi SKIPPED_SAFE nếu không trúng điều kiện. Với mục cần xét, dùng lại kết quả thành công đã lưu trong phiên hoặc kiểm cache theo mục đích, loại, ID, sourceVersion, cấu hình và thời hạn. Nếu không dùng lại, dựng bản nháp theo dữ liệu thực. Sản phẩm lỗi công thức có vòng xử lý riêng. [E–G]

4. Graph theo mục đích đi từ intake tới inventory_analysis_purpose → evidence_verification → audit → kết thúc. Callback trả dữ liệu và nhận định đã lập theo quy tắc. Chế độ PLAN, budget 0, các cổng plan, resume, execute, inspect ném lỗi nếu bị gọi. Không thấy lời gọi mô hình quyết định lượng mua dù cờ lọc mang tên needsLlmAnalysis. Thiếu mục đích hay bản nháp có nhánh HELD_POLICY. [E,H]

5. Tổng hợp và kiểm chứng lần nữa. W27 lưu ID theo mục đích trong sessionStorage, hỏi trạng thái mỗi 2,5 giây khi chạy kể cả đóng hộp thoại. Nếu truy vấn theo ID lỗi có nhánh hỏi theo mục đích. Khi phiên COMPLETED hoặc PARTIAL mới được nhận diện, callback yêu cầu nạp lại kho. Thử lại mục lỗi thuộc BF-068. [A,D,G]

## 4. Quy tắc và phân quyền

**Đóng gói.** Lấy Inventory của sản phẩm hoạt động, chưa xóa, không chờ xóa, không cần công thức. Đối chiếu tổng lô với tồn vật lý và lượng giữ. Khả dụng bằng tổng lô dương còn hạn trừ giữ chỗ khi cân bằng hợp lệ. Nếu không, ghi lệch, cho khả dụng 0 và phân biệt STOCK_UNVERIFIED với OUT_OF_STOCK. [F,I]

**Pha chế.** Lấy nguyên liệu hoạt động chưa xóa. Khả dụng = max(0, min(tồn vật lý, tổng lô AVAILABLE không hạn hoặc chưa hết hạn) − giữ chỗ), làm tròn ba số lẻ. Cảnh báo lệch tổng lô trên 0,001, giữ chỗ ngoài giới hạn, chất lượng hoặc thiếu hạn. Đọc riêng sản phẩm pha chế đang hoạt động. Thiếu hoặc nhiều công thức hoạt động, sai hiệu lực, sản lượng, nguyên liệu hoặc định mức dẫn tới báo lỗi công thức. Với từng nguyên liệu bắt buộc hợp lệ, sức pha = max(0, ceil((khả dụng + 0,0005) × sản lượng / định mức) − 1). Lấy mức nhỏ nhất, nguyên liệu đạt mức này khi còn ≤10 phần được đánh dấu giới hạn. Nhánh kiểm số dư không khớp có thể đặt sức pha 0. [F,I]

**Lọc trước.** Chọn khi lệch tồn, hết, còn dương đến ngưỡng, trên ngưỡng đến 1,5 lần ngưỡng dương, có lô hết hạn hoặc cận hạn bảy ngày. Nguyên liệu còn xét giữ chất lượng, không rõ hạn và hạn chế sức pha. Cùng nguồn lô với [BF-061](BF-061-xem-tinh-hinh-kinh-doanh.md), nhưng Dashboard dùng phép lấy phần nguyên cho sức pha. [BF-062](BF-062-theo-doi-thong-bao.md) lọc dòng kho bằng dấu nhỏ hơn. [BF-063](BF-063-quet-kho-theo-yeu-cau.md) còn có nhánh so điểm đặt lại theo thời gian giao. [F,I]

**Nhu cầu.** Từng mục có transaction RepeatableRead riêng cho sổ tiêu hao và dự báo, timeout 5 giây. Tính mức dùng 7 và 30 ngày từ lượng đã xác minh chia số ngày. Dùng forecast.dailyRate nếu khác null, nếu thiếu dùng mức 7 ngày dương. Số ngày đủ dùng = khả dụng / tốc độ dương, làm tròn hai số lẻ, nếu không đủ cơ sở thì null. Lỗi đọc lịch sử có nhánh ghi giới hạn. Bản nháp STOCKOUT_RISK cần tốc độ dương và số ngày ≤7. Xem nguồn sổ theo đơn ở BF-061 §5 [O]. [F,G]

**Kiểm chứng.** Cần chứng cứ BACKEND_ATTESTED có mã, phiên bản và giờ đọc hợp lệ. Kiểm liên kết, điều kiện từng quy tắc, đánh dấu chưa xác minh nếu khuyến nghị khớp mẫu hành động mua. Chỉ kiểm thay đổi nếu nhận bản đối chiếu độ mới. Không suy ra VERIFIED là dữ liệu vừa được đọc lại. [H]

## 5. Dữ liệu và kết quả

**Kết quả W27.** Lưu tiến độ từng mục, kết quả, log phiên, checkpoint graph và cache riêng cho kết quả VERIFIED hoặc PARTIAL. Trả bằng chứng, phát hiện, khuyến nghị, giới hạn và thống kê. Trạng thái kiểm chứng VERIFIED, PARTIAL, STALE, UNVERIFIED độc lập với trạng thái xử lý. Nếu mọi mục đều an toàn, không có chứng cứ hay lỗi và số bỏ qua bằng tổng, mã gán VERIFIED, kể cả khi tổng bằng 0. Không thấy nhánh này cập nhật kho, PR, PO hay quyền duyệt. [D,E,G,H]

**Các đường đọc khác cùng danh mục.** E031 ADMIN và E032 nội bộ đọc readIngredientDemandRisk trong RepeatableRead. Dùng dự báo, thời gian giao danh mục, lô, PR mở, kiểm kê chưa rõ và PO CONFIRMED hoặc PARTIALLY_RECEIVED chưa nhận đủ. Khi đủ dữ liệu, thiếu trước khi hàng tới = max(0, tốc độ × ngày giao − khả dụng). Chỉ cộng hàng về trong kịch bản giả định. Gắn cảnh báo kiểm kê liên quan [BF-039](BF-039-xu-ly-phien-kiem-ke-da-co.md), không tự duyệt kiểm kê. Lịch sử HISTORY_UNVERIFIED bị chặn 409. Trả HOLD_FOR_AUTHORIZED_REVIEW, writesPerformed=false. [J]

E013 trả bằng chứng sản phẩm, gồm tồn vật lý trừ giữ chỗ sau kiểm tổng lô, PR, PO và tiêu hao. E014/E015 đọc yêu cầu mở và đối chiếu nhu cầu. E033 tra điều kiện nhà cung cấp. Các đường nội bộ kiểm danh tính, có nhánh SYSTEM_READ_ONLY bị giới hạn. Không thấy worker W27 gọi chuỗi này thay hai snapshot. Không suy ra có hàng từ nhà cung cấp, cũng chưa thấy tự chuyển sang BF-070, BF-071, BF-074 hoặc BF-075. [C,E,J]

## 6. Ngoại lệ quan trọng

**Dừng và khôi phục.** Snapshot sai cấu trúc hoặc runner lỗi có nhánh FAILED. Lỗi riêng mục được ghi để tiếp tục, có mục thất bại thì PARTIAL, còn lại COMPLETED. Ghi mục kiểm chủ phiên và hạn, thử lại xung đột phiên bản tối đa hai lần sau lần đầu. Khi khởi động, phiên RUNNING quá hạn có nhánh đưa về QUEUED. Worker chỉ hoàn tất khi còn quyền, xóa con trỏ phiên hoạt động và cập nhật log. Không có một transaction bao cả phiên. [D,G]

**Nghi vấn bỏ sót rủi ro ngắn hạn [F,G].** Nếu tồn vượt 1,5 lần ngưỡng, không có dấu hiệu khác nhưng mức dùng cao làm số ngày đủ dùng ≤7, mục có thể bị bỏ qua trước bước dựng STOCKOUT_RISK. Nếu mục tiêu là phát hiện mọi trường hợp sắp cạn theo tốc độ, đối chiếu thêm điều kiện số ngày ở bước lọc. Nếu chỉ phân tích nhóm theo ngưỡng và lô, đây là giới hạn phạm vi. [F,G]

**Phạm vi và độ mới [B–G].** Hai yêu cầu cùng mục đích nhưng khác ID có thể nhận cùng phiên đang chạy. Danh sách ID thỏa schema đầu vào vẫn có thể vượt giới hạn 4.000 ký tự khi nối. W27 không gửi danh sách này. Nếu API phải hỗ trợ nhóm độc lập, đối chiếu tập ID trước khi dùng chung và kiểm độ dài trước khi xếp hàng. Với phiên tiếp tục, nhánh dùng lại mục thành công không so lại sourceVersion như cache. Nếu cần kết quả tại thời điểm hoàn tất, đối chiếu mốc đọc và phiên bản trước khi dùng. Chưa xác nhận có số liệu cũ được dùng để mua.

## 7. Bằng chứng mã nguồn

- [A] `apps/web/src/pages/admin/AdminInventoryPage.tsx:802-850 — InventoryAnalysisPanel()`, `apps/web/src/features/inventory/InventoryAnalysisPanel.tsx:963-1030 — InventoryAnalysisPanel(), fetchStatus()`, `apps/web/src/features/inventory/InventoryAnalysisPanel.tsx:1055-1110 — handleStartAnalysis(), handleRetryFailed()`, `apps/web/src/api/agentLogs.api.ts:183-201 — startInventoryAnalysis(), getInventoryAnalysisStatus()`
- [B] `apps/api/src/modules/agent/agent.route.ts:59-59 — requireRole()`, `apps/api/src/modules/agent/agent.route.ts:346-368 — router.post(), router.get()`, `apps/api/src/modules/agent/agent.validator.ts:23-26 — startInventoryAnalysisSchema`, `apps/api/src/modules/agent/agent.client.ts:980-991 — startInventoryAnalysisViaAgentService(), getInventoryAnalysisStatusViaAgentService()`, `apps/agent/src/server.ts:85-111 — handleRequest()`, `apps/agent/src/server.ts:197-220 — handleRequest()`
- [C] `apps/api/src/modules/agent/agent.route.ts:314-343 — parseIdList(), readPackagedInventoryAnalysisSnapshot(), readPreparedInventoryAnalysisSnapshot()`, `apps/agent/src/integrations/backend/demand-risk.ts:74-96 — fetchBackendRiskJson()`, `apps/agent/src/tools/selection/inventory-analysis-allowlist.ts:3-60 — assertToolAllowedForInventoryAnalysis()`
- [D] `apps/agent/src/server.ts:359-378 — recoverInventoryAnalysisOnStartup(), startInventoryAnalysisWorker()`, `apps/agent/src/services/inventory-analysis-session.ts:52-120 — locked(), saveOptimistic()`, `apps/agent/src/services/inventory-analysis-session.ts:167-224 — saveAnalysisItemOptimistic(), toPublicStatus()`, `apps/agent/src/services/inventory-analysis-session.ts:225-312 — enqueueInventoryAnalysis(), getInventoryAnalysisStatus()`, `apps/agent/src/services/inventory-analysis-session.ts:385-493 — claimNextForPurpose(), finalizeSession(), handleFor()`, `apps/agent/src/services/inventory-analysis-session.ts:497-571 — recoverInventoryAnalysisOnStartup(), startInventoryAnalysisWorker(), processNext()`
- [E] `apps/agent/src/services/inventory-analysis.service.ts:160-220 — computeAnalysisConfigHash(), tryReuseIsolatedCache(), saveIsolatedCache()`, `apps/agent/src/services/inventory-analysis.service.ts:750-840 — runPurposeLangGraphForItem()`, `apps/agent/src/services/inventory-analysis.service.ts:843-955 — runInventoryAnalysisSession()`
- [F] `apps/api/src/modules/agent/inventory-analysis-evidence.service.ts:212-349 — readPackagedInventoryAnalysisSnapshot()`, `apps/api/src/modules/agent/inventory-analysis-evidence.service.ts:363-510 — readPreparedInventoryAnalysisSnapshot()`, `apps/api/src/modules/agent/inventory-analysis-evidence.service.ts:516-657 — readPreparedInventoryAnalysisSnapshot()`
- [G] `apps/agent/src/services/inventory-analysis.service.ts:224-431 — buildPackagedDraft()`, `apps/agent/src/services/inventory-analysis.service.ts:433-692 — buildPreparedIngredientDraft()`, `apps/agent/src/services/inventory-analysis.service.ts:694-745 — buildInvalidRecipeDraft()`, `apps/agent/src/services/inventory-analysis.service.ts:955-1113 — runInventoryAnalysisSession()`
- [H] `apps/agent/src/workflows/orchestration/agent-langgraph.ts:365-377 — routeIntake(), compileAgentLangGraph()`, `apps/agent/src/workflows/orchestration/agent-langgraph.ts:1947-2019 — compileAgentLangGraph(), verifyInventoryAnalysisResult()`, `apps/agent/src/workflows/evaluation/inventory-analysis-verifier.ts:45-203 — isEvidenceAttested(), isEvidenceStale(), verifySemanticRule()`, `apps/agent/src/workflows/evaluation/inventory-analysis-verifier.ts:207-350 — verifyInventoryAnalysisResult()`
- [I] `packages/database/src/inventory-alert.ts:17-24 — packagedStockBalance()`, `apps/api/src/modules/agent/ingredient-demand-risk.ts:192-223 — assessLotEvidence()`, `packages/database/src/demand-history.ts:15-24 — demandLedgerWhere()`, `packages/database/src/demand-history.ts:42-99 — readDemandLedger(), readVerifiedDemandLedger()`
- [J] `apps/api/src/modules/agent/agent.route.ts:60-68 — readActor()`, `apps/api/src/modules/agent/agent.route.ts:229-310 — requireProposalService(), getOpenPurchaseRequests(), reconcilePurchaseDemand()`, `apps/api/src/modules/agent/agent.route.ts:398-421 — readIngredientDemandRisk(), readIngredientSupplierEligibility()`, `apps/api/src/modules/agent/ingredient-demand-risk.ts:41-69 — assessSupplyTiming()`, `apps/api/src/modules/agent/ingredient-demand-risk.ts:158-177 — projectBusinessDayDemand()`, `apps/api/src/modules/agent/ingredient-demand-risk.ts:232-360 — readIngredientDemandRisk()`
