import { useEffect, useRef, useState } from "react";
import { suppliersApi } from "../../api/suppliers.api";
import type { SupplierSupplyEvidence, SupplyEvidenceInput } from "../../types/supplier.types";
import { Button } from "../../components/common/Button";
import { Input } from "../../components/common/Input";

const dateText = (value: string | null) => value ? new Date(value).toLocaleString("vi-VN") : "Chưa xác định";
export function SupplierSupplyEvidencePanel({ mappingId }: { mappingId: string }) {
  const [data, setData] = useState<SupplierSupplyEvidence | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [kind, setKind] = useState<"POLICY" | "CONFIRMATION">("POLICY");
  const [shelf, setShelf] = useState("");
  const [packs, setPacks] = useState("");
  const [delivery, setDelivery] = useState("");
  const [validUntil, setValidUntil] = useState("");
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [request, setRequest] = useState({ mappingId, refresh });
  if (request.mappingId !== mappingId || request.refresh !== refresh) {
    setRequest({ mappingId, refresh });
    setLoading(true);
    setError("");
    if (request.mappingId !== mappingId) setData(null);
  }
  const lock = useRef(false);
  useEffect(() => {
    let active = true;
    suppliersApi.getSupplyEvidence(mappingId).then(value => {
      if (active) setData(value);
    }).catch(() => {
      if (active) setError("Không tải được dữ liệu cung ứng. Kiểm tra kết nối và phiên bản cơ sở dữ liệu.");
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [mappingId, refresh]);
  const save = async () => {
    if (lock.current || !data?.mapping.active) return;
    const minimumShelfLifeDays = shelf.trim() ? Number(shelf) : null;
    const quantity = packs.trim() ? Number(packs) : NaN;
    const due = delivery ? new Date(delivery) : null;
    const until = validUntil ? new Date(validUntil) : null;
    const shelfValid = minimumShelfLifeDays === null || Number.isInteger(minimumShelfLifeDays) &&
      minimumShelfLifeDays >= 1 && minimumShelfLifeDays <= 3650;
    if (!reference.trim() || !shelfValid || kind === "POLICY" && minimumShelfLifeDays === null ||
      kind === "CONFIRMATION" && (!Number.isInteger(quantity) || quantity < 0 ||
        !until || !Number.isFinite(until.getTime()) || until.getTime() <= Date.now() ||
        (quantity > 0 ? !due || !Number.isFinite(due.getTime()) || due.getTime() < Date.now() : due !== null))) {
      setError("Kiểm tra số lượng, thời hạn, ngày giao và nguồn xác nhận."); return;
    }
    const input: SupplyEvidenceInput = kind === "POLICY"
      ? { kind, minimumShelfLifeDays: minimumShelfLifeDays!, evidenceReference: reference.trim() }
      : { kind, availablePacks: quantity, deliveryAt: due?.toISOString() ?? null,
          validUntil: until!.toISOString(), minimumShelfLifeDays, evidenceReference: reference.trim() };
    lock.current = true; setBusy(true); setError(""); setMessage("");
    try {
      await suppliersApi.recordSupplyEvidence(mappingId, input);
      setMessage("Đã ghi nhận thông tin cung ứng. Đây không phải đơn đặt hàng.");
      setReference(""); setRefresh(v => v + 1);
    } catch {
      setError("Chưa xác nhận lưu thành công. Tải lại lịch sử trước khi gửi lại.");
    } finally { lock.current = false; setBusy(false); }
  };
  return <section className="space-y-3">
    <p className="text-sm">Lưu điều kiện theo từng mặt hàng. Thông tin do ADMIN ghi nhận, không phải dữ liệu tồn kho được đồng bộ trực tiếp từ nhà cung cấp.</p>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    {message && <p role="status" className="text-sm font-medium">{message}</p>}
    {loading ? <p role="status">Đang tải thông tin cung ứng…</p> : data && !error.startsWith("Không tải") && <>
      <div className="space-y-1 rounded-lg border border-[var(--admin-line)] p-3 text-sm">
        <p><b>Quy cách:</b> {data.mapping.purchaseUnit && data.mapping.conversionQuantity > 0
          ? "1 " + data.mapping.purchaseUnit + " = " + data.mapping.conversionQuantity + " " + data.mapping.baseUnit : "Chưa cấu hình"}</p>
        <p><b>Hạn dùng tối thiểu theo điều kiện cung ứng:</b> {data.policy ? data.policy.minimumShelfLifeDays + " ngày" : "Chưa ghi nhận"}</p>
        <p><b>Xác nhận hiện hành:</b> {data.confirmation ? "Còn hiệu lực · " + data.confirmation.availablePacks + " " + (data.mapping.purchaseUnit ?? "đơn vị đặt hàng")
          : data.expiredOrPastDelivery ? "Hết hiệu lực hoặc quá ngày giao" : "Chưa xác nhận cung ứng"}</p>
        {data.confirmation && <><p>Ngày giao: {dateText(data.confirmation.deliveryAt)}</p><p>Hiệu lực đến: {dateText(data.confirmation.validUntil)}</p>
          <p>Hạn dùng tối thiểu khi nhận: {data.confirmation.minimumShelfLifeDays == null ? "Chưa xác nhận" : data.confirmation.minimumShelfLifeDays + " ngày"}</p></>}
        {!data.mapping.active && <p>Liên kết không hoạt động hoặc không đúng loại kho.</p>}
      </div>
      <div className="space-y-3 rounded-lg border border-[var(--admin-line)] p-3">
        <label className="block text-sm font-medium">Loại thông tin
          <select className="mt-1 w-full rounded-lg border p-2" value={kind} disabled={busy} onChange={e => {
            setKind(e.target.value === "POLICY" ? "POLICY" : "CONFIRMATION");
            setShelf(""); setError(""); setMessage("");
          }}>
            <option value="POLICY">Điều kiện hạn sử dụng thường xuyên</option>
            <option value="CONFIRMATION">Xác nhận số lượng và ngày giao</option>
          </select>
        </label>
        {kind === "CONFIRMATION" && <>
          <Input label={"Số lượng NCC có thể giao (" + (data.mapping.purchaseUnit ?? "đơn vị mua") + ")"} type="number" min="0" step="1" value={packs} onChange={e => {
            setPacks(e.target.value); if (e.target.value === "0") setDelivery("");
          }} />
          {Number(packs) > 0 && <Input label="Ngày, giờ giao đã xác nhận" type="datetime-local" value={delivery} onChange={e => setDelivery(e.target.value)} />}
          <Input label="Báo giá / xác nhận cung ứng có hiệu lực đến" type="datetime-local" value={validUntil} onChange={e => setValidUntil(e.target.value)} />
        </>}
        <Input label={"Hạn sử dụng còn lại tối thiểu khi nhận (ngày)" + (kind === "CONFIRMATION" ? " — nếu đã xác nhận" : "")}
          type="number" min="1" max="3650" step="1" value={shelf} onChange={e => setShelf(e.target.value)} />
        <Input label="Nguồn xác nhận (mã báo giá, email, ghi nhận liên hệ)" value={reference} maxLength={500} onChange={e => setReference(e.target.value)} />
        <p className="text-xs">Chỉ điền dữ liệu đã nhận từ nhà cung cấp; số lượng 0 nghĩa là họ xác nhận không có hàng. Thay đổi quy cách sẽ yêu cầu xác nhận lại.</p>
        <Button type="button" disabled={busy || !data.mapping.active || !data.mapping.purchaseUnit || !(data.mapping.conversionQuantity > 0)}
          isLoading={busy} onClick={() => void save()}>Lưu thông tin cung ứng</Button>
      </div>
      <details><summary className="cursor-pointer font-semibold">Lịch sử ghi nhận ({data.history.length})</summary>
        {data.history.map(item => <div key={item.id} className="border-b py-2 text-xs">
          <p>{item.kind === "POLICY" ? "Điều kiện hạn dùng" : "Xác nhận cung ứng"} · {dateText(item.recordedAt)}</p>
          <p>Hạn dùng: {item.minimumShelfLifeDays ?? "Chưa rõ"}{item.minimumShelfLifeDays != null && " ngày"}{item.availablePacks != null && " · Có thể cung ứng: " + item.availablePacks}</p>
          {item.kind === "CONFIRMATION" && <p>{item.deliveryAt && "Ngày giao: " + dateText(item.deliveryAt) + " · "}Hiệu lực đến: {dateText(item.validUntil)}</p>}
          <p>Tham chiếu: {item.evidenceReference}</p>
          {item.mappingUpdatedAt !== data.mapping.mappingUpdatedAt && <p>Không còn phù hợp với phiên bản quy cách hiện tại.</p>}
        </div>)}
      </details>
    </>}
    <Button type="button" variant="outline" disabled={busy || loading} onClick={() => setRefresh(v => v + 1)}>Tải lại</Button>
  </section>;
}
