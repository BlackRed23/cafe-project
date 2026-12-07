import { useEffect, useRef, useState } from "react";
import { CalendarDays, Coffee, Info, Package, Play, Plus, RefreshCw, Shuffle, Trash2 } from "lucide-react";
import { simulateSaleApi } from "../../api/simulateSale.api";
import type { PendingRestore, SimulationDay, SimulationItem, SimulationPreview, SimulationResult, SellableSimulationProduct } from "../../api/simulateSale.api";
import { getErrorMessage } from "../../api/client";
import { Button } from "../../components/common/Button";
import { ConfirmDialog } from "../../components/common/ConfirmDialog";
import { Loading } from "../../components/common/Loading";
import { useToast } from "../../contexts/ToastContext";
import { schedulePageLoad } from "../../utils/schedulePageLoad";

type Mode = "MANUAL" | "MULTI" | "RANDOM";
type Period = "ONE_DAY" | "WEEK" | "MONTH" | "CUSTOM_RANGE";
type Busy = "preview" | "apply" | "restore" | "refresh" | null;
type Confirmation = { kind: "apply"; days: SimulationDay[]; note: string } |
  { kind: "restore"; rows: PendingRestore[] };

const MAX_DAYS = 90;
const MAX_LINES = 2000;
const MAX_QUANTITY = 1000000;
const DAY_MS = 86400000;
const field = "w-full min-w-0 rounded-md border border-[var(--admin-line)] bg-[var(--admin-soft)]! px-3 py-2.5 text-sm font-medium text-[var(--admin-ink)] outline-none transition-colors placeholder:text-[var(--admin-muted)] hover:border-[var(--admin-accent)] focus:border-[var(--admin-accent)] focus:ring-2 focus:ring-[var(--admin-accent)]/25 disabled:opacity-60";
const label = "mb-1.5 block text-[13px] font-semibold text-[var(--admin-ink)]";
const panel = "rounded-xl border border-[var(--admin-line)] bg-[var(--admin-panel)] p-5 sm:p-6";
const number = (value: number) => value.toLocaleString("vi-VN");
const dateText = (value: string) => value.split("-").reverse().join("/");
const today = () => {
  const parts = new Intl.DateTimeFormat("en", { timeZone: "Asia/Ho_Chi_Minh",
    year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  return ["year", "month", "day"].map(type => parts.find(part => part.type === type)?.value ?? "").join("-");
};
const validQty = (value: number) => Number.isSafeInteger(value) && value >= 1 && value <= MAX_QUANTITY;
const countItems = (days: SimulationDay[]) => days.reduce((sum, day) => sum + day.items.length, 0);
const sumQuantity = (days: SimulationDay[]) => days.reduce(
  (sum, day) => sum + day.items.reduce((n, item) => n + item.quantity, 0), 0
);
const formatTimestamp = (value?: string) => {
  if (!value) return "Không có thời điểm";
  const time = new Date(value);
  return Number.isFinite(time.getTime()) ? time.toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" }) : "Không có thời điểm";
};

function scenarioDates(period: Period, start: string, end: string): string[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) return [];
  const first = Date.parse(start + "T00:00:00Z");
  if (!Number.isFinite(first) || new Date(first).toISOString().slice(0, 10) !== start) return [];
  const count = period === "ONE_DAY" ? 1 : period === "WEEK" ? 7 : period === "MONTH" ? 30 :
    /^\d{4}-\d{2}-\d{2}$/.test(end) ? (Date.parse(end + "T00:00:00Z") - first) / DAY_MS + 1 : 0;
  if (!Number.isInteger(count) || count < 1 || count > MAX_DAYS) return [];
  return Array.from({ length: count }, (_, i) => new Date(first + i * DAY_MS).toISOString().slice(0, 10));
}

const stockLabel = (kind: "INGREDIENT" | "PRODUCT") => kind === "INGREDIENT" ? "Kho nguyên liệu" : "Kho sản phẩm";
const productKind = (product?: SellableSimulationProduct) => product?.requiresRecipe === true ? "INGREDIENT" :
  product?.requiresRecipe === false ? "PRODUCT" : undefined;

function StockBadge({ kind }: { kind?: "INGREDIENT" | "PRODUCT" }) {
  return kind ? (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-[11px] font-semibold ${kind === "INGREDIENT" ? "bg-[light-dark(#fff6df,#40341e)] text-[var(--admin-accent)]" : "bg-[var(--admin-soft)] text-[var(--admin-ink)]"}`}>
      {kind === "INGREDIENT" ? <Coffee size={13} /> : <Package size={13} />}{stockLabel(kind)}
    </span>
  ) : <span className="text-xs text-[var(--admin-muted)]">Chưa xác định loại kho</span>;
}

export const AdminSimulateSalePage = () => {
  const toast = useToast();
  const [products, setProducts] = useState<SellableSimulationProduct[]>([]);
  const [pending, setPending] = useState<PendingRestore[]>([]);
  const [catalogReady, setCatalogReady] = useState(false);
  const [restoreReady, setRestoreReady] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<Busy>(null);
  const operationLock = useRef(false);
  const [catalogError, setCatalogError] = useState("");
  const [restoreError, setRestoreError] = useState("");
  const [error, setError] = useState("");
  const [reconcile, setReconcile] = useState(false);
  const [mode, setMode] = useState<Mode>("MANUAL");
  const [period, setPeriod] = useState<Period>("ONE_DAY");
  const [start, setStart] = useState(today);
  const [end, setEnd] = useState(today);
  const [manual, setManual] = useState<SimulationItem>({ productId: "", quantity: 5 });
  const [items, setItems] = useState<SimulationItem[]>([{ productId: "", quantity: 1 }]);
  const [randomCount, setRandomCount] = useState(3);
  const [randomMin, setRandomMin] = useState(1);
  const [randomMax, setRandomMax] = useState(10);
  const [preview, setPreview] = useState<SimulationPreview | null>(null);
  const [note, setNote] = useState("");
  const [result, setResult] = useState<SimulationResult | null>(null);
  const [restoreProduct, setRestoreProduct] = useState("");
  const [selectedTransactions, setSelectedTransactions] = useState<string[]>([]);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [restoreOutcome, setRestoreOutcome] = useState("");

  const loadData = async () => {
    setCatalogReady(false);
    setRestoreReady(false);
    setPreview(null);
    setCatalogError("");
    setRestoreError("");
    const [catalog, restores] = await Promise.allSettled([
      simulateSaleApi.getSellableProducts(), simulateSaleApi.getPendingRestore()
    ]);
    if (catalog.status === "fulfilled") {
      setProducts(catalog.value);
      const eligibleIds = new Set(catalog.value.map(product => product.id));
      setManual(previous => eligibleIds.has(previous.productId) ? previous : { ...previous, productId: "" });
      setItems(previous => previous.map(item => eligibleIds.has(item.productId) ? item : { ...item, productId: "" }));
      setRandomCount(previous => Math.min(previous, Math.max(1, catalog.value.length)));
      setCatalogReady(true);
    } else {
      setCatalogError("Không tải được danh mục sản phẩm: " + getErrorMessage(catalog.reason));
    }
    if (restores.status === "fulfilled") {
      setPending(restores.value.pendingRestores);
      setSelectedTransactions([]);
      setRestoreReady(true);
    } else {
      setRestoreError("Không tải được giao dịch chờ khôi phục: " + getErrorMessage(restores.reason));
    }
    setLoading(false);
  };

  useEffect(() => schedulePageLoad(loadData), []);

  const productById = new Map(products.map(product => [product.id, product]));
  const dates = scenarioDates(period, start, end);
  const currentItems = mode === "MANUAL" ? [manual] : items;
  const manualValid = currentItems.length > 0 &&
    currentItems.every(item => productById.has(item.productId) && validQty(item.quantity)) &&
    new Set(currentItems.map(item => item.productId)).size === currentItems.length &&
    currentItems.length * dates.length <= MAX_LINES;
  const randomValid = validQty(randomCount) && randomCount <= products.length &&
    validQty(randomMin) && validQty(randomMax) && randomMin <= randomMax &&
    randomCount * dates.length <= MAX_LINES;
  const configValid = dates.length > 0 && (mode === "RANDOM" ? randomValid : manualValid);
  const plannedDays = preview?.days ?? [];
  const planValid = configValid && preview !== null && countItems(plannedDays) > 0 &&
    plannedDays.every(day => day.items.every(item => productById.has(item.productId)));
  const validNote = note.length <= 500 && !/\[(?:sim-|restore-of:)/i.test(note);
  const canApply = catalogReady && !busy && !reconcile && planValid && validNote;
  const visibleRestores = pending.filter(row => !restoreProduct || row.productId === restoreProduct);
  const selectedRows = visibleRestores.filter(row => selectedTransactions.includes(row.transactionId));
  const restoreProducts = [...new Map(pending.map(row => [row.productId, row.productName || row.productId])).entries()];
  const invalidating = () => { setPreview(null); setError(""); };

  const refresh = async () => {
    if (operationLock.current) return;
    operationLock.current = true;
    setBusy("refresh");
    try { await loadData(); }
    finally { operationLock.current = false; setBusy(null); }
  };

  const generatePreview = async () => {
    if (operationLock.current || !catalogReady || !configValid) return;
    operationLock.current = true;
    setBusy("preview");
    setError("");
    setPreview(null);
    try {
      const data = await simulateSaleApi.previewAllocation(mode === "RANDOM" ?
        { dates, productCount: randomCount, minQuantity: randomMin, maxQuantity: randomMax } :
        { dates, items: currentItems });
      setPreview(data);
      if (!data.totalQuantity) toast.warning("Không đủ tồn khả dụng", "Không có giao dịch phù hợp với cấu hình mô phỏng.");
      else toast.success("Đã tạo kịch bản", "Xem trước theo từng ngày; chưa thay đổi tồn kho.");
    } catch (err) {
      setError(getErrorMessage(err));
      toast.error("Không tạo được kịch bản", getErrorMessage(err));
    } finally {
      operationLock.current = false;
      setBusy(null);
    }
  };

  const apply = async (days: SimulationDay[], submittedNote: string) => {
    if (operationLock.current) return;
    operationLock.current = true;
    setBusy("apply");
    setError("");
    setResult(null);
    setPreview(null);
    try {
      const data = await simulateSaleApi.simulateSale({ days, ...(submittedNote ? { note: submittedNote } : {}) });
      setResult(data);
      toast.success("Đã cập nhật kho mô phỏng", `Đã ghi nhận ${number(data.totalQuantity)} đơn vị bán trong kịch bản.`);
      await loadData();
    } catch (err) {
      setError(getErrorMessage(err) + " Hãy kiểm tra lịch sử giao dịch trước khi Apply lại.");
      setReconcile(true);
      toast.error("Chưa xác nhận được kết quả mô phỏng", getErrorMessage(err));
      await loadData();
    } finally {
      operationLock.current = false;
      setBusy(null);
    }
  };

  const restore = async (rows: PendingRestore[]) => {
    if (operationLock.current || !rows.length) return;
    operationLock.current = true;
    setBusy("restore");
    setRestoreError("");
    setRestoreOutcome("");
    let completed = 0;
    let failed = "";
    try {
      for (const row of rows) {
        await simulateSaleApi.restoreSimulation(row.transactionId);
        completed++;
      }
    } catch (err) {
      failed = getErrorMessage(err);
    }
    await loadData();
    if (failed) {
      setRestoreOutcome(`Đã xác nhận ${completed}/${rows.length} giao dịch. Dừng tại giao dịch chưa xác nhận: ${failed}. Kiểm tra danh sách đã tải lại trước khi tiếp tục.`);
      toast.warning("Khôi phục chưa hoàn tất", "Không tự động gửi lại giao dịch chưa xác nhận.");
    } else {
      setRestoreOutcome(`Đã xác nhận khôi phục ${completed}/${rows.length} giao dịch đã chọn.`);
      toast.success("Khôi phục thành công", `Đã xác nhận ${completed} giao dịch.`);
    }
    operationLock.current = false;
    setBusy(null);
  };

  const productSelect = (value: string, change: (value: string) => void, ariaLabel: string) => (
    <select className={field} aria-label={ariaLabel} value={value} onChange={event => change(event.target.value)}>
      <option value="">Chọn sản phẩm</option>
      <optgroup label="Pha chế · trừ kho nguyên liệu">
        {products.filter(p => p.requiresRecipe === true).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
      </optgroup>
      <optgroup label="Đóng gói · trừ kho sản phẩm">
        {products.filter(p => p.requiresRecipe === false).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
      </optgroup>
    </select>
  );

  const itemEditor = (item: SimulationItem, change: (value: SimulationItem) => void, index: number, remove?: () => void) => (
    <div className="rounded-lg border border-[var(--admin-line)] bg-[var(--admin-soft)]/35 p-3" key={index}>
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-[180px] flex-1">
          <span className={label}>Sản phẩm</span>
          {productSelect(item.productId, productId => change({ ...item, productId }), `Sản phẩm ${index + 1}`)}
        </div>
        <label className="w-28">
          <span className={label}>Tổng SL cả kỳ</span>
          <input className={field} type="number" min={1} max={MAX_QUANTITY} step={1} value={item.quantity || ""}
            onChange={event => change({ ...item, quantity: Number(event.target.value) })} />
        </label>
        {remove && <Button type="button" variant="ghost" className="mb-0.5 text-[var(--admin-ink)]! hover:bg-[var(--admin-soft)]! hover:text-[var(--admin-ink)]!" onClick={remove} aria-label={`Xóa dòng ${index + 1}`}><Trash2 size={16} /></Button>}
      </div>
      {item.productId && <div className="mt-2 flex flex-wrap items-center gap-2">
        <StockBadge kind={productKind(productById.get(item.productId))} />
        <span className="text-xs text-[var(--admin-muted)]">Đơn vị: {productById.get(item.productId)?.unit || "đơn vị"}</span>
      </div>}
    </div>
  );

  if (loading) return <Loading message="Đang tải công cụ mô phỏng..." />;

  return (
    <div className="mx-auto max-w-7xl space-y-6 pb-8 text-[var(--admin-ink)]">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="mb-1 text-xs font-semibold uppercase tracking-widest text-[var(--admin-accent)]">Công cụ kiểm thử</p>
          <h1 className="text-2xl font-bold tracking-tight text-[var(--admin-ink)]">Mô phỏng bán hàng</h1>
          <p className="mt-1 text-sm text-[var(--admin-muted)]">Tạo kịch bản bán hàng, đối chiếu biến động kho và khôi phục giao dịch mô phỏng.</p>
        </div>
        <Button variant="outline" className="text-[var(--admin-ink)]! hover:bg-[var(--admin-soft)]! hover:text-[var(--admin-ink)]!" onClick={refresh} disabled={!!busy || !!confirmation} isLoading={busy === "refresh"}>
          <RefreshCw size={16} className="mr-2" /> Tải lại dữ liệu
        </Button>
      </header>

      <div className="flex items-start gap-3 rounded-xl border border-[light-dark(#b59a60,#af9359)] bg-[light-dark(#fff6df,#40341e)] p-4 text-sm text-[light-dark(#785009,#f0cd87)]">
        <Info size={20} className="mt-0.5 shrink-0" />
        <div><strong>Công cụ ngoài luồng bán hàng thực tế.</strong> Apply cập nhật kho đang sử dụng, chỉ dùng trên dữ liệu kiểm thử. Không tạo đơn hàng, thanh toán hay doanh thu, không gọi Agent trực tiếp. Ngày kịch bản là nhãn mô phỏng; thời điểm ghi kho và điều kiện lô hàng vẫn theo thực tế.</div>
      </div>
      {catalogError && <div role="alert" className="rounded-xl border border-[light-dark(#cd8e98,#bc7b86)] bg-[light-dark(#fff0f1,#47272e)] p-3 text-sm text-[light-dark(#9f1239,#ffb5bf)]">{catalogError}</div>}
      {error && <div role="alert" className="rounded-xl border border-[light-dark(#cd8e98,#bc7b86)] bg-[light-dark(#fff0f1,#47272e)] p-3 text-sm text-[light-dark(#9f1239,#ffb5bf)]">{error}</div>}
      {reconcile && <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[light-dark(#b59a60,#af9359)] bg-[light-dark(#fff6df,#40341e)] p-3 text-sm text-[var(--admin-accent)]">
        <span>Apply tạm khóa để tránh ghi lặp. Chỉ mở lại sau khi bạn đã đối soát lịch sử kho.</span>
        <Button variant="outline" size="sm" className="text-[var(--admin-ink)]! hover:bg-[var(--admin-soft)]! hover:text-[var(--admin-ink)]!" disabled={!!busy || !catalogReady || !restoreReady} onClick={() => { setReconcile(false); setError(""); }}>Tôi đã đối soát</Button>
      </div>}

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,0.85fr)]">
        <section className={panel}>
          <div className="mb-4 flex items-center gap-2"><CalendarDays size={20} className="text-[var(--admin-accent)]" /><h2 className="text-base font-bold text-[var(--admin-ink)]">1. Cấu hình kịch bản</h2></div>
          <fieldset disabled={!!busy || !!confirmation || !catalogReady} className="space-y-5">
            <div className="grid grid-cols-3 gap-1 rounded-lg border border-[var(--admin-line)] bg-[var(--admin-soft)] p-1">
              {([{ value: "MANUAL", text: "Thủ công" }, { value: "MULTI", text: "Đa sản phẩm" }, { value: "RANDOM", text: "Random" }] as const).map(tab =>
                <button type="button" key={tab.value} aria-pressed={mode === tab.value}
                  className={`min-h-10 rounded-md px-2 py-2 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--admin-accent)] ${mode === tab.value ? "border border-[var(--admin-line)] bg-[var(--admin-panel)] text-[var(--admin-ink)] shadow-sm" : "border border-transparent text-[var(--admin-muted)] hover:border-[var(--admin-line)] hover:bg-[var(--admin-panel)] hover:text-[var(--admin-ink)]"}`}
                  onClick={() => { setMode(tab.value); invalidating(); }}>{tab.text}</button>)}
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <label><span className={label}>Thời gian mô phỏng</span>
                <select className={field} value={period} onChange={event => { setPeriod(event.target.value as Period); invalidating(); }}>
                  <option value="ONE_DAY">1 ngày</option><option value="WEEK">1 tuần (7 ngày)</option>
                  <option value="MONTH">1 tháng (30 ngày)</option><option value="CUSTOM_RANGE">Khoảng tùy chọn</option>
                </select>
              </label>
              <label><span className={label}>Từ ngày</span>
                <input className={field} type="date" value={start} onChange={event => { setStart(event.target.value); invalidating(); }} />
              </label>
              {period === "CUSTOM_RANGE" && <label><span className={label}>Đến ngày</span>
                <input className={field} type="date" min={start} value={end} onChange={event => { setEnd(event.target.value); invalidating(); }} />
              </label>}
              <div className="self-end rounded-xl bg-[var(--admin-soft)] px-3 py-2.5 text-sm text-[var(--admin-ink)]">
                {dates.length ? <><strong>{dates.length} ngày</strong> · {dateText(dates[0])} – {dateText(dates[dates.length - 1])}</> :
                  <span className="text-[light-dark(#9f1239,#ffb5bf)]">Chọn khoảng hợp lệ (1–90 ngày).</span>}
              </div>
            </div>

            {mode === "MANUAL" && itemEditor(manual, value => { setManual(value); invalidating(); }, 0)}
            {mode === "MULTI" && <div className="space-y-2">
              {items.map((item, index) => itemEditor(item, value => {
                setItems(rows => rows.map((row, i) => i === index ? value : row)); invalidating();
              }, index, () => { setItems(rows => rows.filter((_, i) => i !== index)); invalidating(); }))}
              <Button variant="outline" size="sm" className="text-[var(--admin-ink)]! hover:bg-[var(--admin-soft)]! hover:text-[var(--admin-ink)]!" disabled={items.length >= products.length} onClick={() => {
                setItems(rows => [...rows, { productId: "", quantity: 1 }]); invalidating();
              }}><Plus size={16} className="mr-1" /> Thêm sản phẩm</Button>
              <p className="text-xs text-[var(--admin-muted)]">Nhập tổng số lượng từng sản phẩm cho cả kỳ. Không chọn trùng sản phẩm.</p>
            </div>}
            {mode === "RANDOM" && <div className="space-y-3 rounded-xl border border-[var(--admin-line)] bg-[var(--admin-soft)] p-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label><span className={label}>Sản phẩm / ngày</span>
                  <input className={field} type="number" min={1} max={products.length} step={1} value={randomCount || ""}
                    onChange={event => { setRandomCount(Number(event.target.value)); invalidating(); }} />
                </label>
                <label><span className={label}>SL mục tiêu từ</span>
                  <input className={field} type="number" min={1} max={MAX_QUANTITY} step={1} value={randomMin || ""}
                    onChange={event => { setRandomMin(Number(event.target.value)); invalidating(); }} />
                </label>
                <label><span className={label}>SL mục tiêu đến</span>
                  <input className={field} type="number" min={1} max={MAX_QUANTITY} step={1} value={randomMax || ""}
                    onChange={event => { setRandomMax(Number(event.target.value)); invalidating(); }} />
                </label>
              </div>
              <p className="text-xs leading-relaxed text-[var(--admin-muted)]">Danh mục hiện có {products.length} sản phẩm đã phân loại. Mỗi ngày chọn đủ số sản phẩm theo cấu hình nếu danh mục đáp ứng, ưu tiên sản phẩm có tồn khả dụng. Sản phẩm chưa phân bổ được vẫn xuất hiện với số lượng 0; không tạo giao dịch trừ kho.</p>
              {!randomValid && <p className="text-xs text-[light-dark(#9f1239,#ffb5bf)]">Kiểm tra số sản phẩm, khoảng số lượng và giới hạn {number(MAX_LINES)} dòng mỗi kịch bản.</p>}
            </div>}
            <p className="text-xs leading-relaxed text-[var(--admin-muted)]">Số lượng khả dụng được phân bổ ngẫu nhiên trên toàn khoảng thời gian, ưu tiên trải ra nhiều ngày. Ngày không bán vẫn hiển thị; không phát sinh giao dịch trừ kho.</p>
            <Button variant="outline" className="w-full border-[var(--admin-line)] text-[var(--admin-ink)]! hover:bg-[var(--admin-soft)]! hover:text-[var(--admin-ink)]!" onClick={generatePreview} disabled={!configValid || !!busy} isLoading={busy === "preview"}>
              <Shuffle size={16} className="mr-2" /> {preview ? "Phân bổ lại" : "Tạo kịch bản phân bổ"}
            </Button>

            <label className="block"><span className={label}>Ghi chú (tùy chọn)</span>
              <textarea className={field} rows={2} maxLength={500} value={note} onChange={event => setNote(event.target.value)} placeholder="Mục đích của lần mô phỏng..." />
            </label>
            {!validNote && <p className="text-xs text-[light-dark(#9f1239,#ffb5bf)]">Ghi chú không được chứa mã kỹ thuật của giao dịch mô phỏng.</p>}
          </fieldset>

          <div className="mt-5 border-t border-[var(--admin-line)] pt-4">
            {mode !== "RANDOM" && !manualValid && <p className="mb-2 text-xs text-[var(--admin-muted)]">Chọn sản phẩm, nhập số nguyên dương và không vượt giới hạn {number(MAX_LINES)} dòng.</p>}
            <Button className="w-full" disabled={!canApply} isLoading={busy === "apply"} onClick={() => {
              if (canApply) setConfirmation({ kind: "apply", days: plannedDays.map(day => ({ date: day.date, items: day.items.map(item => ({ ...item })) })), note: note.trim() });
            }}><Play size={17} className="mr-2" /> Apply Simulation</Button>
          </div>
        </section>

        <section className={panel}>
          <h2 className="mb-1 text-base font-bold text-[var(--admin-ink)]">2. Xem trước theo ngày</h2>
          <p className="mb-4 text-xs text-[var(--admin-muted)]">Chưa ghi kho. Backend kiểm tra lại toàn bộ tồn khả dụng khi Apply.</p>
          {preview === null ? <div className="rounded-lg border border-dashed border-[var(--admin-line)] bg-[var(--admin-soft)]/40 p-7 text-center text-sm text-[var(--admin-muted)]">
            Hoàn thiện cấu hình và bấm Tạo kịch bản phân bổ để xem số lượng bán từng ngày.
          </div> : <>
            <div className="mb-4 grid grid-cols-3 gap-2">
              {[[dates.length, "Ngày"], [countItems(plannedDays), "Dòng bán"], [sumQuantity(plannedDays), "Đơn vị bán"]].map(([value, caption]) =>
                <div key={caption} className="rounded-xl bg-[var(--admin-soft)] p-3"><p className="text-xs text-[var(--admin-muted)]">{caption}</p><strong className="text-lg text-[var(--admin-ink)]">{number(Number(value))}</strong></div>)}
            </div>
            {preview.allocations.some(row => row.allocatedQuantity < row.requestedQuantity) &&
              <p className="mb-3 rounded-lg bg-[light-dark(#fff6df,#40341e)] p-2.5 text-xs text-[var(--admin-accent)]">Lượng bán đã được giới hạn theo tồn khả dụng. Chỉ số lượng được phân bổ mới được ghi kho khi Apply.</p>}
            {mode === "RANDOM" && plannedDays.some(day => day.plannedProductIds.length < randomCount) &&
              <p className="mb-3 rounded-lg bg-[light-dark(#fff6df,#40341e)] p-2.5 text-xs text-[var(--admin-accent)]">Danh mục hiện tại không đủ {randomCount} sản phẩm khác nhau mỗi ngày. Hãy kiểm tra danh mục và tạo lại kịch bản.</p>}
            <div className="mb-3 max-h-52 overflow-auto rounded-xl border border-[var(--admin-line)]">
              <table className="w-full text-left text-xs">
                <thead className="bg-[var(--admin-soft)] text-[var(--admin-muted)]"><tr><th className="p-2">Sản phẩm</th><th className="p-2 text-right">Tổng mục tiêu</th><th className="p-2 text-right">Đã phân bổ</th></tr></thead>
                <tbody className="divide-y divide-[var(--admin-line)]">{preview.allocations.map(row => <tr key={row.productId} className="transition-colors hover:bg-[var(--admin-soft)]">
                  <td className="p-2">{productById.get(row.productId)?.name || row.productId}</td>
                  <td className="p-2 text-right">{number(row.requestedQuantity)}</td>
                  <td className="p-2 text-right font-semibold">{number(row.allocatedQuantity)}</td>
                </tr>)}</tbody>
              </table>
            </div>
            {!preview.totalQuantity && <p className="mb-2 text-xs text-[var(--admin-muted)]">Không có số lượng khả dụng để Apply.</p>}
            <div className="max-h-[540px] space-y-2 overflow-y-auto pr-1">
              {plannedDays.map(day => <details key={day.date} open={plannedDays.length <= 7 || undefined} className="rounded-xl border border-[var(--admin-line)]">
                <summary className="cursor-pointer px-3 py-3 text-sm font-semibold text-[var(--admin-ink)] transition-colors hover:bg-[var(--admin-soft)] focus-visible:bg-[var(--admin-soft)]">
                  {dateText(day.date)} <span className="ml-1 text-xs font-normal text-[var(--admin-muted)]">· {day.plannedProductIds.length} sản phẩm được chọn · {day.items.length} có bán · {number(day.items.reduce((n, item) => n + item.quantity, 0))} đơn vị</span>
                </summary>
                <div className="divide-y divide-[var(--admin-line)] border-t border-[var(--admin-line)] px-3">
                  {day.plannedProductIds.map(productId => ({
                    productId, quantity: day.items.find(row => row.productId === productId)?.quantity ?? 0
                  })).map(item => {
                    const product = productById.get(item.productId);
                    const allocation = preview.allocations.find(row => row.productId === item.productId);
                    return <div key={item.productId} className="flex items-center justify-between gap-2 py-2.5">
                      <div><p className="text-sm font-medium text-[var(--admin-ink)]">{product?.name || item.productId}</p><StockBadge kind={productKind(product)} />
                        {item.quantity === 0 && <p className="mt-1 text-xs text-[var(--admin-muted)]">{allocation?.initiallySellable ? "Không phân bổ vào ngày này" : "Không đủ điều kiện bán từ đầu kỳ"}</p>}
                      </div>
                      <strong className="shrink-0 text-sm text-[var(--admin-ink)]">{number(item.quantity)} {product?.unit || "đơn vị"}</strong>
                    </div>;
                  })}
                  {!day.items.length && <p className="py-3 text-xs text-[var(--admin-muted)]">Không phát sinh bán hàng ngày này.</p>}
                </div>
              </details>)}
            </div>
          </>}
        </section>
      </div>

      {result && <section className={panel}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div><h2 className="text-base font-bold text-[var(--admin-ink)]">3. Kết quả ghi kho</h2>
            <p className="mt-1 break-all text-xs text-[var(--admin-muted)]">Mã kịch bản: {result.scenarioId}</p></div>
          <span className="rounded-full bg-[light-dark(#edf6ef,#243b2d)] px-3 py-1.5 text-xs font-semibold text-[light-dark(#245b42,#b4dfc5)]">Hệ thống đã xử lý</span>
        </div>
        <div className="my-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {[
            [result.dailyResults.length, "Ngày kịch bản"],
            [result.totalQuantity, "Đơn vị bán"],
            [result.dailyResults.flatMap(day => day.affectedProducts).filter(row => row.stockKind === "INGREDIENT").length, "Dòng pha chế"],
            [result.dailyResults.flatMap(day => day.affectedProducts).filter(row => row.stockKind === "PRODUCT").length, "Dòng đóng gói"]
          ].map(([value, caption]) => <div className="rounded-xl bg-[var(--admin-soft)] p-3" key={caption}><p className="text-xs text-[var(--admin-muted)]">{caption}</p><strong className="text-xl text-[var(--admin-ink)]">{number(Number(value))}</strong></div>)}
        </div>
        <p className="mb-3 text-xs leading-relaxed text-[var(--admin-muted)]">Pha chế: trước/sau là số suất tính từ tồn nguyên liệu tổng, không phải lượng từng nguyên liệu hoặc sức bán FEFO chính xác. Đóng gói: trước/sau là tồn tổng sản phẩm. Mỗi dòng phản ánh thời điểm xử lý sản phẩm trong kịch bản, không phải tồn kho hiện tại sau khôi phục.</p>
        <div className="space-y-3">
          {result.dailyResults.map(day => <details key={day.date} open={result.dailyResults.length <= 7 || undefined} className="rounded-xl border border-[var(--admin-line)]">
            <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-[var(--admin-ink)] transition-colors hover:bg-[var(--admin-soft)] focus-visible:bg-[var(--admin-soft)]">{dateText(day.date)} · {day.affectedProducts.length} dòng bán</summary>
            {!day.affectedProducts.length ? <p className="border-t border-[var(--admin-line)] p-3 text-xs text-[var(--admin-muted)]">Không phát sinh giao dịch.</p> :
              <div className="overflow-x-auto">
                <table className="w-full min-w-[680px] border-t border-[var(--admin-line)] text-left text-sm">
                  <thead className="bg-[var(--admin-soft)] text-xs text-[var(--admin-muted)]"><tr>
                    <th className="px-3 py-2">Sản phẩm</th><th className="px-3 py-2">Loại kho</th><th className="px-3 py-2 text-right">Bán</th>
                    <th className="px-3 py-2 text-right">Trước</th><th className="px-3 py-2 text-right">Sau</th><th className="px-3 py-2">Giao dịch</th>
                  </tr></thead>
                  <tbody className="divide-y divide-[var(--admin-line)]">{day.affectedProducts.map(row => <tr key={row.transactionId} className="transition-colors hover:bg-[var(--admin-soft)]">
                    <td className="px-3 py-3"><p className="font-medium">{row.productName}</p><p className="text-xs text-[var(--admin-muted)]">{row.stockKind === "INGREDIENT" ? "Số suất pha theo tồn tổng" : "Tồn kho sản phẩm"}</p></td>
                    <td className="px-3 py-3"><StockBadge kind={row.stockKind} />{row.stockKind === "INGREDIENT" && row.ingredientIds && <p className="mt-1 text-xs text-[var(--admin-muted)]">{new Set(row.ingredientIds).size} nguyên liệu</p>}</td>
                    <td className="px-3 py-3 text-right tabular-nums font-semibold text-[var(--admin-accent)]">{number(row.decreasedQuantity)}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{number(row.stockBefore)}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{number(row.stockAfter)}</td>
                    <td className="max-w-[160px] break-all px-3 py-3 font-mono text-xs text-[var(--admin-muted)]">{row.transactionId}</td>
                  </tr>)}</tbody>
                </table>
              </div>}
          </details>)}
        </div>
      </section>}

      <section className={panel}>
        <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
          <div><h2 className="text-base font-bold text-[var(--admin-ink)]">4. Khôi phục giao dịch mô phỏng</h2>
            <p className="mt-1 text-xs text-[var(--admin-muted)]">Chọn giao dịch được Backend trả về. Danh sách hiện giới hạn 50 dòng ledger gần nhất trong 7 ngày; không bảo đảm là toàn bộ kịch bản.</p></div>
          <Button variant="outline" size="sm" className="text-[var(--admin-ink)]! hover:bg-[var(--admin-soft)]! hover:text-[var(--admin-ink)]!" disabled={!!busy || !!confirmation} onClick={refresh}><RefreshCw size={14} className="mr-1" /> Làm mới</Button>
        </div>
        {restoreError && <p role="alert" className="mb-3 rounded-xl bg-[light-dark(#fff0f1,#47272e)] p-3 text-sm text-[light-dark(#9f1239,#ffb5bf)]">{restoreError}</p>}
        {restoreOutcome && <p role="status" className="mb-3 rounded-xl bg-[var(--admin-soft)] p-3 text-sm text-[var(--admin-ink)]">{restoreOutcome}</p>}
        {!restoreReady ? <p className="text-sm text-[var(--admin-muted)]">Chưa xác nhận được danh sách khôi phục.</p> :
          !pending.length ? <p className="rounded-xl border border-dashed border-[var(--admin-line)] p-6 text-center text-sm text-[var(--admin-muted)]">Không có giao dịch chờ khôi phục trong phạm vi danh sách hiện tại.</p> :
          <fieldset disabled={!!busy || !!confirmation}>
            <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
              <label className="min-w-[200px] flex-1 sm:max-w-sm"><span className={label}>Lọc theo sản phẩm</span>
                <select className={field} value={restoreProduct} onChange={event => { setRestoreProduct(event.target.value); setSelectedTransactions([]); }}>
                  <option value="">Tất cả sản phẩm</option>{restoreProducts.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                </select>
              </label>
              <Button variant="outline" size="sm" className="text-[var(--admin-ink)]! hover:bg-[var(--admin-soft)]! hover:text-[var(--admin-ink)]!" onClick={() => setSelectedTransactions(visibleRestores.map(row => row.transactionId))} disabled={!visibleRestores.length}>Chọn các dòng hiển thị</Button>
            </div>
            <div className="max-h-80 overflow-auto rounded-xl border border-[var(--admin-line)]">
              <table className="w-full min-w-[530px] text-left text-sm">
                <thead className="sticky top-0 bg-[var(--admin-soft)] text-xs text-[var(--admin-muted)]"><tr><th className="p-3">Chọn</th><th className="p-3">Sản phẩm / giao dịch</th><th className="p-3">Số lượng</th><th className="p-3">Thời điểm ghi</th></tr></thead>
                <tbody className="divide-y divide-[var(--admin-line)]">
                  {visibleRestores.map(row => <tr key={row.transactionId} className="transition-colors hover:bg-[var(--admin-soft)]">
                    <td className="p-3"><input type="checkbox" className="h-4 w-4 accent-[var(--admin-primary)]" aria-label={`Chọn giao dịch ${row.transactionId}`}
                      checked={selectedTransactions.includes(row.transactionId)} onChange={event => {
                        setSelectedTransactions(ids => event.target.checked ? [...new Set([...ids, row.transactionId])] : ids.filter(id => id !== row.transactionId));
                      }} /></td>
                    <td className="p-3"><p className="font-medium">{row.productName || row.productId}</p><p className="break-all font-mono text-[11px] text-[var(--admin-muted)]">{row.transactionId}</p></td>
                    <td className="p-3 whitespace-nowrap">{number(row.decreasedQuantity)} {row.unit || "đơn vị"}</td>
                    <td className="p-3 text-xs text-[var(--admin-muted)]">{formatTimestamp(row.createdAt)}</td>
                  </tr>)}
                </tbody>
              </table>
              {!visibleRestores.length && <p className="p-3 text-sm text-[var(--admin-muted)]">Không có giao dịch trong bộ lọc.</p>}
            </div>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm text-[var(--admin-muted)]">Đã chọn {selectedRows.length}/{visibleRestores.length} giao dịch hiển thị.</span>
              <Button disabled={!selectedRows.length || reconcile} isLoading={busy === "restore"} onClick={() => setConfirmation({ kind: "restore", rows: [...selectedRows] })}>Khôi phục giao dịch đã chọn</Button>
            </div>
          </fieldset>}
      </section>

      <ConfirmDialog isOpen={confirmation !== null} onClose={() => { if (!operationLock.current) setConfirmation(null); }}
        onConfirm={async () => {
          if (!confirmation || operationLock.current) return;
          const action = confirmation;
          if (action.kind === "apply") await apply(action.days, action.note);
          else await restore(action.rows);
          setConfirmation(null);
        }} title={confirmation?.kind === "restore" ? "Xác nhận khôi phục" : "Xác nhận Apply Simulation"}
        message={confirmation?.kind === "restore" ?
          `Khôi phục ${confirmation.rows.length} giao dịch đã chọn về đúng kho. Các yêu cầu được xử lý lần lượt, dừng nếu có lỗi; đây không phải hoàn tác nguyên tử toàn bộ kịch bản.` :
          confirmation?.kind === "apply" ? `Ghi ${number(sumQuantity(confirmation.days))} đơn vị bán qua ${confirmation.days.length} ngày kịch bản vào kho hiện tại? Không tạo đơn hàng hoặc doanh thu. Chỉ thực hiện trên môi trường kiểm thử.` : ""}
        confirmText={confirmation?.kind === "restore" ? "Khôi phục" : "Apply Simulation"}
        isLoading={busy === "apply" || busy === "restore"} type="warning" />
    </div>
  );
};
