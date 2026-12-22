# BF-071 · Lập phương án mua bằng agent

CORE · IMPORTANT · VERIFIED_STATIC · Runtime NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Quản trị viên khởi động một lần rà kho rồi theo dõi tiến độ. Hệ thống chọn hàng cần xem xét, tính lượng cần mua và tìm nhà cung cấp. Khi đủ điều kiện, hệ thống có thể lưu phiếu chờ duyệt. Có mặt hàng chỉ được báo đã có phiếu, không cần mua hoặc cần kiểm tra thêm [A–C,F–J].

## 1. Mục đích, actor và trigger

ADMIN mở phần đề xuất trên trang yêu cầu mua. POST /api/agent/ai-purchase-proposal gửi yêu cầu rỗng qua Agent, mặc định phạm vi ALL. HTTP 202 trả trạng thái phiên. GET cùng đường có thể kèm sessionId để theo dõi. Agent xác minh tài khoản ADMIN hoạt động theo cơ chế [BF-070](BF-070-chuyen-khuyen-nghi-thanh-yeu-cau-mua.md) mục 2. Công việc nền bắt đầu từ phiên đã xếp hàng, tách khỏi quét định kỳ [A–D].

## 2. Điều kiện thực hiện

Web khóa nút khi chưa có trạng thái, đang chạy, đang gửi hoặc còn thời gian chờ. Máy chủ kiểm tra phiên hàng đợi, phiên đồng bộ và thời gian chờ tính từ nhật ký AI_PURCHASE_PROPOSAL_COMPLETED. Nếu đang bận hoặc còn chờ, trả trạng thái hiện có. Lệnh tạo mới ghi nhật ký, mã phiên đang chạy, phiên mới nhất và QUEUED dưới khóa giao dịch [A–C].

Worker chỉ nhận phiên đang hoạt động đã hết thời gian giữ quyền hoặc chưa có người xử lý. Quét có quyền lập phiếu cần MANUAL_ADMIN_SCAN, ngữ cảnh worker và không phải chế độ chỉ quan sát. Tắt AI trả AI_DISABLED, không có phiếu mới. Thiếu cấu hình đồ thị phân tích chặn nhánh này [D–E].

## 3. Các bước xử lý

1. Chọn nguyên liệu hoạt động chưa xóa và hàng đóng gói hoạt động không chờ xóa. Xếp trước dữ liệu tồn bất hợp lệ hoặc khả dụng ≤ 0, tiếp đến có lô chạm mốc cảnh báo hạn hoặc tồn không quá ngưỡng dương, kế đến nguồn cần xem lại như PR mở, sau đó tồn không quá 1,5 lần ngưỡng khi bật xét gần ngưỡng. Bỏ nhóm an toàn, loại trùng theo loại và ID [F].

2. Worker chuyển RUNNING, lưu danh sách, xử lý song song theo cấu hình. Có thể dùng kết quả đã lưu hoặc bộ nhớ đệm. Khi đọc mới, cần điểm lưu bền vững, dấu INVENTORY_OBSERVATION_VERIFIED và dữ liệu tồn. Nếu trên ngưỡng, không có PR mở và phương án không phải EXISTING thì NOT_NEEDED. Muốn chuyển tiếp phải có kết quả đồ thị thành công và PURCHASE_PLAN_VERIFIED [D–G].

3. Đọc kế hoạch qua purchase-draft-plan. EXISTING giữ thông tin phiếu đang mở. NO_SHORTAGE không tạo thêm. Khi còn lỗi kỹ thuật chưa loại trừ, giữ thông tin phiếu đã có và chặn ghi phần mới. Khi đủ dòng và có dữ liệu cần tổng hợp, chuyển AGGREGATING [G–I].

4. Khử trùng phương án. Nhóm READY so nhà cung cấp, lượng và giá với kế hoạch tổng hợp. Xác minh quyền, lựa chọn công cụ và bằng chứng từng mặt hàng. Đủ bằng chứng và còn quyền xử lý phiên mới gọi Backend lập phiếu. Kết quả được kiểm tra lại với phiếu và nhật ký [I–K].

5. Riêng các lý do thiếu nguồn, quy cách chưa đủ hoặc lịch sử tiêu thụ chưa xác minh có nhánh xin phiếu sơ bộ. Backend kiểm tra người khởi tạo, nhật ký, điểm lưu và tồn hiện tại. Nếu đã có nguồn được chọn khi đánh giá lại thì đường yêu cầu thiếu nguồn bị chặn. Không mặc định mọi dòng bị chặn đều sinh phiếu [I,K–M].

## 4. Quy tắc và phân quyền

Tính tốc độ tiêu thụ bằng mức bình quân ngày lớn nhất trong các cửa sổ 7, 14 và 30 ngày. Nhu cầu ròng bằng phần dương của ngưỡng cộng nhu cầu trong số ngày kế hoạch và thời gian giao, trừ tồn khả dụng và hàng đang về đủ điều kiện. PR mở, dữ liệu kho không hợp lệ, tồn vượt ngưỡng hoặc nhu cầu không dương có nhánh dừng riêng [L].

Nguyên liệu làm tròn lên số kiện và xét mức đặt tối thiểu, giá kiện bằng giá gốc nhân hệ số. Hàng đóng gói tính số đơn vị kho đủ mức tối thiểu rồi làm tròn lên bội quy cách. Thứ tự so nhà cung cấp xét xác nhận nguồn, rủi ro hạn dùng, chi phí dự kiến gồm vận chuyển khi biết, ưu tiên, thời gian giao và ID. Nhóm theo đối tác, thiếu nguồn thì tách theo mặt hàng. Tổng dòng cộng giá nhân lượng. Thiếu dữ liệu có thể dẫn tới NEEDS_ADMIN_VERIFICATION [L–M].

Quyền ADMIN mở phiên chưa đủ để ghi. Nhánh READY xét AGENT_AUTO_PENDING_PR, AGENT_GRAPH_PG_READONLY và AGENT_GRAPH_LLM_READ_PLANNER bằng YES, cùng điều kiện AI. API ghi tổng hợp và sơ bộ tiếp tục kiểm tra cờ cho ghi, danh tính và bằng chứng. Chưa xác minh cấu hình đang chạy [I–K].

## 5. Dữ liệu và kết quả

Đọc tồn, lô, phần giữ, nhu cầu, phiếu mở, lịch sử tiêu thụ và liên kết cung cấp. Ghi AgentLog, trạng thái phiên và từng dòng trong SystemSetting, bằng chứng đồ thị. Khi đủ điều kiện, Backend tạo PurchaseRequest PENDING, dòng, mã nguồn, giá trị dự kiến và nhật ký. Với phiên ADMIN, requestedBy là tài khoản khởi tạo, aiGenerated được tính theo actorId có null hay không. Không có bước duyệt, lập PO hay cộng kho trong lần ghi này [C–M].

Phiên tổng kết số đã kiểm, bỏ qua, xác minh, bị chặn và số PR mới theo ID duy nhất. COMPLETED khi đủ kết quả xác minh và không có dòng bị chặn, BLOCKED khi quét chưa đủ, PARTIAL khi chỉ đạt một phần. Có thể kết thúc FAILED hoặc UNCONFIRMED. Đây là trạng thái xử lý phiên, độc lập với mức xác minh tài liệu. Web lưu mã trong sessionStorage, hỏi lại mỗi 3 giây khi theo dõi. Khi ra khỏi QUEUED, RUNNING, AGGREGATING, web dừng hỏi định kỳ, xóa mã lưu và làm mới danh sách khi có kết quả phiên [A,C–D,G].

Quan hệ với [BF-045](BF-045-lap-va-quan-ly-yeu-cau-mua.md), [BF-046](BF-046-tim-nguon-cho-nhu-cau-mua.md) và [BF-048](BF-048-xet-duyet-yeu-cau-mua.md) qua phiếu chờ, nguồn cần xác minh và quyết định duyệt. Khác kết quả đề xuất phiên bản của BF-070. Thử lại hoặc loại dòng lỗi theo yêu cầu thuộc BF-072 [B,H–M].

## 6. Ngoại lệ quan trọng

**Đồng thời và giao dịch.** Khóa tư vấn PostgreSQL tuần tự hóa thay đổi hàng đợi. Worker nhận mã chủ phiên và gia hạn quyền, kiểm tra quyền khi lưu và trước khi tổng hợp. Xung đột phiên bản khi lưu dòng được thử lại tối đa hai lần sau lần đầu. Bằng chứng đã cũ được đọc lại một lượt, còn cũ thì chặn. Ghi nhóm PR trong giao dịch riêng giới hạn 20 giây, khóa nguồn và mặt hàng, đối chiếu lại kế hoạch. Khóa nguồn từ người và phiên, thêm hậu tố nhóm. Phiếu đã tìm thấy được trả lại, nếu điều kiện thay đổi có thể bị từ chối. Lỗi trong giao dịch hủy phần ghi đó. Không có một giao dịch bao phủ toàn phiên và mọi phiếu sơ bộ [C–D,G,J–M].

**Gián đoạn.** Sai định dạng mã phiên trả 400, không tìm thấy phiên trả 404. Worker mất quyền không được chốt thay chủ mới. Khi khởi động lại, RUNNING hết hạn có thể về QUEUED. AGGREGATING gián đoạn hoặc kết quả UNCONFIRMED được đối chiếu theo khóa nguồn và dòng đã lưu. Có thể hoàn tất, đưa lại hàng đợi hoặc giữ chưa xác nhận và ghi cảnh báo theo giới hạn reconcileMaxRetries. Không có bằng chứng phiên cụ thể đã chạy thành công [B–D,N].

**Điểm mở.** API kế hoạch tổng hợp nhận tối đa 100 mục. Đường gom gửi toàn bộ nhóm READY trong lần gọi đã đọc. Chưa xác minh phạm vi thực tế khi số dòng vượt giới hạn. Giữ U04, U05 và U08 cho phạm vi liên quan, chưa xác nhận môi trường, worker hay kết quả bên ngoài [J–K,N].

## 7. Bằng chứng mã nguồn

- [A] `apps/web/src/pages/admin/AdminPurchaseRequestsPage.tsx:449-455 — LegacyAdminPurchaseRequestsPage()`, `apps/web/src/features/agent/AgentPurchaseScanPanel.tsx:53-123 — AgentPurchaseScanPanel(), refresh()`, `apps/web/src/features/agent/AgentPurchaseScanPanel.tsx:129-159 — scan()`, `apps/web/src/features/agent/AgentPurchaseScanPanel.tsx:261-279 — scan()`, `apps/web/src/api/agentLogs.api.ts:167-174 — getAiPurchaseProposalStatus(), proposePurchases()`
- [B] `apps/api/src/index.ts:62-62 — app.use()`, `apps/api/src/modules/agent/agent.route.ts:59-59 — requireRole()`, `apps/api/src/modules/agent/agent.route.ts:380-390 — router.get(), router.post()`, `apps/api/src/modules/agent/agent.client.ts:968-978 — requestJson()`, `apps/agent/src/server.ts:167-179 — handleRequest()`, `apps/agent/src/services/agent.service.ts:542-549 — aiPurchaseProposalStatus(), proposePurchases()`
- [C] `apps/agent/src/services/purchase-scan-session.ts:48-70 — locked(), running()`, `apps/agent/src/services/purchase-scan-session.ts:148-195 — saveMeta(), saveItemOptimistic(), cooldown()`, `apps/agent/src/services/purchase-scan-session.ts:218-227 — getPurchaseScanStatus()`, `apps/agent/src/services/purchase-scan-session.ts:309-354 — enqueuePurchaseScan()`, `apps/agent/src/services/purchase-scan-session.ts:372-417 — finalize()`
- [D] `apps/agent/src/server.ts:358-380 — startServer(), startPurchaseScanWorker()`, `apps/agent/src/services/purchase-scan-session.ts:421-439 — claim()`, `apps/agent/src/services/purchase-scan-session.ts:451-496 — executionFor()`, `apps/agent/src/services/purchase-scan-session.ts:499-571 — startPurchaseScanWorker()`
- [E] `apps/agent/src/services/agent.service.ts:550-557 — scanInventory()`, `apps/agent/src/services/agent.service.ts:613-695 — scanInventory()`
- [F] `apps/agent/src/services/restricted-analysis.ts:409-451 — inventoryScanCandidates()`, `apps/agent/src/services/restricted-analysis.ts:466-481 — resolveScanTargets()`, `apps/agent/src/services/agent.service.ts:699-779 — observe()`
- [G] `apps/agent/src/services/agent.service.ts:780-854 — runPass(), persist()`, `apps/agent/src/services/agent.service.ts:855-899 — scanInventory(), runPendingPurchaseBatch()`, `apps/agent/src/services/scan-error-classifier.ts:42-57 — isTechnicalScanFailure()`
- [H] `apps/agent/src/tools/registry/backend-read-registry.ts:18-25 — readPurchaseDraftPlan()`, `apps/agent/src/tools/registry/backend-read-registry.ts:39-45 — readPurchaseDraftPlan()`, `apps/agent/src/tools/registry/backend-read-registry.ts:127-133 — readPurchaseDraftPlan()`, `apps/api/src/modules/agent/agent.route.ts:150-164 — readAutomaticPurchasePlan()`, `apps/api/src/modules/purchase/automatic-purchase-draft.service.ts:305-339 — readAutomaticPurchasePlan()`, `apps/api/src/modules/purchase/automatic-purchase-draft.service.ts:574-592 — readAutomaticPurchasePlan()`
- [I] `apps/agent/src/workflows/orchestration/pending-purchase-graph.ts:89-176 — runPendingPurchaseGraph(), authorize(), verify()`, `apps/agent/src/workflows/orchestration/pending-purchase-graph.ts:198-269 — runPendingPurchaseGraph()`, `apps/agent/src/workflows/orchestration/pending-purchase-graph.ts:316-382 — dispatchPreliminaryPurchaseRequest(), verificationReason()`
- [J] `apps/agent/src/workflows/orchestration/pending-purchase-graph.ts:392-446 — sendBatch(), coordinateDrafts()`, `apps/agent/src/workflows/orchestration/pending-purchase-graph.ts:449-495 — runPendingPurchaseBatch()`
- [K] `apps/api/src/modules/agent/agent.route.ts:70-97 — planUnifiedPurchaseRequests()`, `apps/api/src/modules/agent/agent.route.ts:99-147 — createUnifiedPurchaseRequests(), verifyAutomaticDraft()`, `apps/api/src/modules/agent/agent.route.ts:165-227 — createPreliminaryPurchaseRequest()`
- [L] `apps/api/src/modules/purchase/purchase-intelligence.service.ts:415-474 — calculateVerifiedReplenishmentDemand()`, `apps/api/src/modules/purchase/purchase-intelligence.service.ts:515-694 — compareSupplierCandidates()`, `apps/api/src/modules/purchase/purchase-intelligence.service.ts:725-840 — assessItemReplenishment()`
- [M] `apps/api/src/modules/purchase/purchase-intelligence.service.ts:848-946 — groupAssessmentsBySupplier()`, `apps/api/src/modules/purchase/purchase-intelligence.service.ts:965-1149 — createUnifiedPurchaseRequests()`, `apps/api/src/modules/purchase/purchase-intelligence.service.ts:1157-1183 — planUnifiedPurchaseRequests()`, `apps/api/src/modules/purchase/automatic-purchase-draft.service.ts:747-851 — createPreliminaryPurchaseRequest()`
- [N] `apps/agent/src/services/scan-recovery.ts:35-165 — reconcileSessionWithBackend()`, `apps/agent/src/services/scan-recovery.ts:170-191 — recoverScanOnStartup()`
