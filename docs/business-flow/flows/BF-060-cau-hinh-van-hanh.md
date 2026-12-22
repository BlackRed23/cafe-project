# BF-060 — Cấu hình vận hành

Nhóm: ADMINISTRATIVE · Mức độ: CRITICAL (hành vi hệ thống dùng chung) · Xác minh: VERIFIED_STATIC · Runtime: NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Quản trị viên thay đổi các giá trị AI, cảnh báo kho và thông tin cửa hàng.

## 1. Mục đích, actor và trigger

ADMIN từ W42; GET/PATCH /system-settings adminOnly.

## 2. Điều kiện thực hiện

Chỉ khóa trong danh sách được hỗ trợ; từng giá trị có kiểm tra riêng như boolean AI, cron, chu kỳ mua, số ngày và ngưỡng tồn.

## 3. Các bước xử lý

GET trả giá trị lưu hoặc mặc định. PATCH chuẩn hóa khóa, kiểm giá trị, upsert; store.email kiểm với hộp thư mua đang hoạt động và SMTP trước khi ghi.

## 4. Quy tắc và phân quyền

Quyền API kiểm soát thao tác ghi; chỉ khẳng định hành vi được chỉ ra trong bằng chứng bên dưới.

## 5. Dữ liệu và kết quả

Đọc/ghi SystemSetting; liên hệ BF-031/BF-063/BF-067/BF-069 và BF-059. Không suy ra thay đổi cờ có tác dụng tức thời với mọi worker.

## 6. Ngoại lệ quan trọng

Khóa không hỗ trợ trả 404, giá trị không hợp lệ trả 400; store.email bị chặn khi hộp thư đặt hàng đang hoạt động.

## 7. Bằng chứng mã nguồn

`apps/api/src/modules/system-setting/system-setting.route.ts:11 — router.get()`; `apps/api/src/modules/system-setting/system-setting.service.ts:8 — DEFAULT_SETTINGS`; `apps/api/src/modules/system-setting/system-setting.service.ts:80 — getAllSettings()`; `apps/api/src/modules/system-setting/system-setting.service.ts:100 — upsertSetting()`

## 8. Sơ đồ luồng

```mermaid
flowchart LR
 A[ADMIN] --> B[API kiểm quyền và dữ liệu]
 B --> C[Dịch vụ áp dụng quy tắc]
 C --> D[(Dữ liệu)]
 C --> E[Phản hồi hoặc lỗi]
```
