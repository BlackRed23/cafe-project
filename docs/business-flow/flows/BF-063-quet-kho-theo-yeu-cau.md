# BF-063 · Quét kho theo yêu cầu

SUPPORTING · IMPORTANT · VERIFIED_STATIC · Runtime NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Quản trị viên chọn nguyên liệu để kiểm tra. Quán có thể nhận cảnh báo lô sắp hết hạn, kết quả đối chiếu hàng đang mua hoặc một đề xuất mới chờ duyệt. Phiên đã chạy xong chưa chứng minh đã lập yêu cầu mua (PR). [A,C–G]

## 1. Mục đích, actor và trigger

W22 hỗ trợ phát hiện thiếu hàng. ADMIN chọn một nguyên liệu hoạt động, UI khóa thao tác và gửi MANUAL_ADMIN_SCAN, INGREDIENT cùng một ID. Trang này không gửi cờ chỉ quan sát hay cờ tạo PR. [A]

## 2. Điều kiện thực hiện

POST /api/agent/scan-inventory (E027) kiểm ADMIN, nhận phạm vi ALL, PRODUCT, INGREDIENT và danh sách tùy chọn với từng ID không rỗng sau trim. triggerType mặc định MANUAL. scanBatch chỉ cho PRODUCT. createPendingPurchaseRequests chỉ nhận true với MANUAL_ADMIN_SCAN, không cùng inventoryObservationOnly. Agent còn đòi execution nội bộ để tạo PR chờ duyệt. G12 chỉ chuyển input và userId, không cấp execution. [B,C,H]

## 3. Các bước xử lý

1. agentLogsApi → controller → scanInventoryViaAgentService → POST /internal/agent/scan-inventory. Agent kiểm token nội bộ và ADMIN, đọc cấu hình. MANUAL_ADMIN_SCAN không có execution và không phải batch chịu thời gian chờ 60 giây dùng chung trong tiến trình. Nếu còn hạn trả số giây chờ. [A–C]

2. Khi có kho trạng thái bền, khóa giao dịch bảo vệ bước kiểm phiên và ghi quyền chạy tạm vào SystemSetting. Phiên bận trả activeScanSessionId. Agent gia hạn định kỳ, nhả khóa trong finally. Nếu không có kho trạng thái này, hàm nhận khóa trả thành công trực tiếp. Tạo log phiên, dừng nếu Agent tắt. W22 còn kiểm log SKIPPED_DISABLED hoặc AI_DISABLED vì sessionStatus có thể là SUCCESS ở nhánh nguyên liệu bị tắt. [A,C]

3. Agent chọn một nhánh ở §4. Controller trả HTTP 200 khi nhận kết quả. W22 tách bằng chứng graph khỏi kết quả thường, xử lý cảnh báo, tải lại khi phù hợp và phát sự kiện làm mới [BF-062](BF-062-theo-doi-thong-bao.md). [A,B]

## 4. Quy tắc và phân quyền

**Chỉ quan sát.** inventoryObservationOnly cần cấu hình graph điều phối. Có ID thì lấy ứng viên hoạt động đúng phạm vi và loại trùng. Không có ID thì ưu tiên lệch tồn hoặc hết, nguy cơ hạn hoặc khả dụng ≤ ngưỡng dương, cảnh báo hoặc PR mở cần xem, sau đó gần ngưỡng ≤1,5 lần nếu bật. Bỏ nhóm an toàn. G12 xử lý tuần tự, gọi graph từng mục, kiểm checkpoint bền và dấu INVENTORY_OBSERVATION_VERIFIED. Trả scanSummary, GRAPH_READONLY_VERIFIED khi số mục xác minh bằng số đích, nếu không GRAPH_READONLY_HELD. Không chạy bước mua. [D]

**PRODUCT ngoài nhánh trên.** Cần 1–4 mã khác nhau, không kèm nguyên liệu. Gọi graph từng mã với cấu hình đọc và lưu PostgreSQL. Tổng hợp PRODUCT_READONLY_REVIEW, PARTIAL hoặc GRAPH_READONLY_HELD, không trả PR. [E]

**Graph nguyên liệu.** Sau hai nhánh trên, khi AGENT_GRAPH_READONLY=YES, ALL lấy nguyên liệu hoạt động, có nhánh suy từ công thức theo mã sản phẩm. Kiểm 1–30 mã sau loại trùng. Trả trace, phân loại và trạng thái. Khi bật thêm AGENT_GRAPH_PURCHASING, lưu bền, D4 và đọc rủi ro backend theo điều kiện graph, có thể trả đề xuất chờ duyệt hoặc ID PR nếu có kết quả thực thi. Xem [BF-074](BF-074-kiem-soat-phien-ban-de-xuat-mua.md), [BF-075](BF-075-xem-xet-phuong-an-mua-theo-tung-buoc.md). Chưa xác nhận cấu hình thực tế. [E]

**Công cụ graph [J].** Với sản phẩm, product_collector → product_analysis. Nhánh quan sát có thể kết thúc ở audit. Nhánh chọn công cụ đi qua product_llm_selection, product_registry và product_evaluation nếu không bị giữ. Với nguyên liệu, data_collector và perception_collection thu bằng chứng. Khi có lưu bền, Agent gắn bộ đọc backend. Ngoài chế độ quan sát, AGENT_GRAPH_BACKEND_RISK=YES cho phép gắn thêm đọc rủi ro. Nhánh D4 có bước lập kế hoạch, chạy công cụ, đánh giá và khuyến nghị, tách khỏi nút tạo hoặc thực thi đề xuất. Không dùng tên graph làm bằng chứng đã gọi mô hình hoặc đã ghi PR.

**Nhánh tính trực tiếp còn lại.** INGREDIENT quét nguyên liệu, ALL hoặc mặc định có thể đọc cả kho đóng gói và nguyên liệu theo ID, gồm đường tra nguyên liệu từ sản phẩm. Lấy sổ tiêu hao đã xác minh 30 ngày. Gọi d là lượng dùng trung bình ngày nếu dương, nếu không lấy 1. Điểm đặt lại = ceil(d × (ngày giao + 2)) + max(sàn, ceil(2 × d)). Sàn đóng gói 10, nguyên liệu max(1, ngưỡng sau dự phòng). Không đồng nhất với so ngưỡng trực tiếp ở [BF-067](BF-067-phan-tich-nguy-co-thieu-hang.md). [F,G,I]

Đóng gói dùng Inventory của sản phẩm hoạt động không cần công thức. So tồn tổng trừ giữ chỗ, dừng khi trên điểm hoặc bằng điểm dương. Kiểm PR mở và nhà cung cấp. Lượng đề nghị lấy lớn nhất của mục tiêu trừ tồn tổng, mức đặt tối thiểu, ngưỡng trừ tồn tổng và 1. Hai nhóm đều có nhánh kiểm lô hết hạn, ≤3 hoặc ≤7 ngày và tìm log trùng trước khi ghi. [F,G]

Nguyên liệu hoạt động chưa xóa. Khi có lô dương, lấy min(tổng, lượng lô dương đạt điều kiện chất lượng và chưa hết hạn hoặc không hạn), nếu không có lô dương dùng tồn tổng. Trừ giữ chỗ, chặn dưới 0. Trên điểm đặt lại và không có PR mở thì dừng. Nếu có hàng đang về hoặc PR mở, có nhánh giữ hoặc đối chiếu. Thiếu nguồn phù hợp ghi lý do. Khi có tiêu hao, mục tiêu = ceil(d × (ngày kế hoạch + ngày giao + 4)), nếu không lấy max(2 × ngưỡng, ngưỡng + quy đổi). Tính thiếu hụt theo mục tiêu và ngưỡng, làm tròn lên theo gói và mức đặt tối thiểu. Đọc lại phiên bản, con trỏ giao dịch, dấu lô, khả dụng và hàng đang về trước khi đề xuất. [G,I]

## 5. Dữ liệu và kết quả

Quét quan sát vẫn có thể ghi log và checkpoint. Nhánh trực tiếp trả results, summary, createdProposals, scanSessionId và createdPurchaseRequests rỗng. Khi đủ điều kiện, repository gửi snapshot và kiểm phiên bản 1, hash. Log nguyên liệu ghi RECOMMENDED. Không thấy lệnh trừ kho hoặc gửi thư mua ở nhánh này. [F,G,I]

[BF-029](BF-029-tra-cuu-ton-va-bien-dong.md) là đường tra cứu để đối chiếu. [BF-070](BF-070-chuyen-khuyen-nghi-thanh-yeu-cau-mua.md) cũng có kết quả V1 nhưng không phải bước bắt buộc. [BF-071](BF-071-lap-phuong-an-mua-bang-agent.md) dùng worker riêng cấp execution cho nhánh tạo PR chờ duyệt. Panel mua khi bật aiProposal gọi proposePurchases, không mặc định là thao tác quét W22. [C,D,H,I]

## 6. Ngoại lệ quan trọng

**Gián đoạn.** Lỗi từng mục có thể ghi FAILED rồi tiếp tục, cả phiên vẫn trả SUCCESS. Lỗi ngoài vòng cập nhật log rồi ném lại. Client có thể trả agentWarning kèm log khi lỗi dịch vụ ngoài nhánh bảo mật. Không thấy một transaction bao cả lần quét và lưu đề xuất. UUID đề xuất mặc định sinh mới. Khóa quét không chứng minh chống trùng sau khi đã ghi nhưng mất phản hồi. Đối soát log và mã đề xuất trước khi gửi lại, chưa xác minh G12 tự khôi phục. [B,C,F,G,I]

**Nghi vấn W22.** Bộ đếm dùng CREATED_PURCHASE_REQUEST, trùng, thiếu nguồn, hạn và lỗi. RECOMMENDED riêng lẻ không tăng các bộ đếm này, nên khi chỉ có đề xuất và không có cảnh báo khác, UI có thể báo an toàn. Nếu cần báo đề xuất mới, kiểm riêng createdProposals trước nhánh an toàn, không tính thành PR. Đối chiếu cùng phiên và mã đề xuất ở Phase 4. [A,G,I]

**Giới hạn so sánh.** Khi có lô đóng gói hết hạn hoặc tồn nguyên liệu dương thiếu lô, nhánh trực tiếp có thể cho khả dụng cao hơn BF-067. Cần so cùng mốc, lô và giữ chỗ nếu cả hai phải phản ánh lượng bán được. Chưa kết luận chênh lệch điểm đặt lại là lỗi. [F,G]

## 7. Bằng chứng mã nguồn

- [A] `apps/web/src/pages/admin/AdminIngredientsPage.tsx:175-245 — handleScanIngredients()`, `apps/web/src/pages/admin/AdminIngredientsPage.tsx:247-318 — handleScanIngredients()`, `apps/web/src/pages/admin/AdminIngredientsPage.tsx:584-584 — handleScanIngredients()`, `apps/web/src/api/agentLogs.api.ts:24-35 — normalizeAgentLogStatus()`, `apps/web/src/api/agentLogs.api.ts:204-213 — scanInventory()`
- [B] `apps/api/src/index.ts:62-62 — app.use()`, `apps/api/src/modules/agent/agent.route.ts:59-59 — requireRole()`, `apps/api/src/modules/agent/agent.route.ts:392-392 — router.post()`, `apps/api/src/modules/agent/agent.validator.ts:3-17 — scanInventorySchema`, `apps/api/src/modules/agent/agent.controller.ts:25-31 — scanInventory()`, `apps/api/src/modules/agent/agent.client.ts:996-1006 — scanInventoryViaAgentService()`, `apps/agent/src/server.ts:85-111 — handleRequest()`, `apps/agent/src/server.ts:233-236 — handleRequest()`
- [C] `apps/agent/src/services/agent.service.ts:518-519 — MANUAL_SCAN_COOLDOWN_MS`, `apps/agent/src/services/agent.service.ts:550-651 — scanInventory()`, `apps/agent/src/services/purchase-scan-session.ts:60-67 — locked()`, `apps/agent/src/services/purchase-scan-session.ts:232-306 — acquireSyncScanLock(), renewSyncScanLock(), releaseSyncScanLock()`, `apps/agent/src/services/agent.service.ts:1980-2035 — scanInventory()`
- [D] `apps/agent/src/services/agent.service.ts:654-750 — scanInventory(), observe()`, `apps/agent/src/services/agent.service.ts:783-899 — runPass(), scanInventory()`, `apps/agent/src/services/restricted-analysis.ts:409-451 — inventoryScanCandidates()`, `apps/agent/src/services/restricted-analysis.ts:466-481 — resolveScanTargets()`
- [E] `apps/agent/src/services/agent.service.ts:906-1002 — scanInventory()`, `apps/agent/src/workflows/orchestration/read-only-graph.ts:37-149 — runLiveProductReadOnlyGraph()`, `apps/agent/src/workflows/orchestration/read-only-graph.ts:269-322 — runLiveReadOnlyGraph()`, `apps/agent/src/workflows/orchestration/read-only-graph.ts:493-496 — runLiveReadOnlyGraph()`
- [F] `apps/agent/src/services/agent.service.ts:1004-1045 — scanInventory()`, `apps/agent/src/services/agent.service.ts:1078-1202 — scanInventory()`, `apps/agent/src/services/agent.service.ts:1223-1352 — scanInventory()`, `apps/agent/src/services/agent.service.ts:1414-1469 — scanInventory()`, `apps/agent/src/repositories/agent.repository.ts:172-179 — findInventories()`, `apps/agent/src/repositories/agent.repository.ts:221-235 — getSalesData()`
- [G] `apps/agent/src/services/agent.service.ts:1470-1536 — scanInventory()`, `apps/agent/src/services/agent.service.ts:1597-1679 — scanInventory()`, `apps/agent/src/services/agent.service.ts:1704-1836 — scanInventory()`, `apps/agent/src/services/agent.service.ts:1893-1979 — scanInventory()`, `apps/agent/src/repositories/agent.repository.ts:355-364 — findIngredientsForScan()`, `apps/agent/src/repositories/agent.repository.ts:399-454 — readIngredientSupplyState(), getIngredientConsumption()`
- [H] `apps/agent/src/server.ts:377-377 — startPurchaseScanWorker()`, `apps/web/src/features/agent/AgentPurchaseScanPanel.tsx:130-148 — AgentPurchaseScanPanel()`, `apps/web/src/pages/admin/AdminPurchaseRequestsPage.tsx:454-454 — AgentPurchaseScanPanel()`
- [I] `apps/agent/src/utils/inventory.utils.ts:12-54 — calculateReorderPoint()`, `apps/agent/src/repositories/agent.repository.ts:8-12 — ACTIVE_PURCHASE_REQUEST_STATUSES`, `apps/agent/src/repositories/agent.repository.ts:247-258 — proposeInventoryPurchase()`, `apps/agent/src/repositories/agent.repository.ts:511-526 — proposeIngredientPurchase()`, `apps/agent/src/integrations/backend/purchase-proposal-client.ts:36-41 — submitPurchaseProposal()`

- [J] `apps/agent/src/workflows/orchestration/read-only-graph.ts:55-110 — runLiveProductReadOnlyGraph()`, `apps/agent/src/workflows/orchestration/read-only-graph.ts:486-496 — runLiveReadOnlyGraph()`, `apps/agent/src/workflows/orchestration/agent-langgraph.ts:2021-2051 — compileAgentLangGraph()`
