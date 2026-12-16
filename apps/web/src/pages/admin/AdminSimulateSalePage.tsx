import { useEffect, useRef, useState } from "react";
import { simulateSaleApi } from "../../api/simulateSale.api";
import type {
  PendingRestore,
  RestoreResult,
  SellableSimulationProduct,
  SimulationDay,
  SimulationItem,
  SimulationPreview,
  SimulationResult,
} from "../../api/simulateSale.api";
import { getErrorMessage } from "../../api/client";
import { Button } from "../../components/common/Button";
import { ConfirmDialog } from "../../components/common/ConfirmDialog";
import { Loading } from "../../components/common/Loading";
import { useToast } from "../../contexts/ToastContext";
import { schedulePageLoad } from "../../utils/schedulePageLoad";
import { RestoreOutcomePanel } from "../../features/simulate-sale/RestoreOutcomePanel";
import {
  buildRestoreBatchOutcome,
  classifyRestoreFailure,
  formatViNumber,
  type RestoreBatchOutcome,
} from "../../features/simulate-sale/simulateSaleRestore.presentation";

type Mode = "MANUAL" | "MULTI" | "RANDOM";
type Period = "ONE_DAY" | "WEEK" | "MONTH" | "CUSTOM_RANGE";
type Busy = "preview" | "apply" | "restore" | "refresh" | null;
type Confirmation =
  | { kind: "apply"; days: SimulationDay[]; note: string }
  | { kind: "restore"; rows: PendingRestore[] };

const MAX_DAYS = 90;
const MAX_LINES = 2000;
const MAX_QUANTITY = 1000000;
const DAY_MS = 86400000;

const field =
  "w-full min-w-0 rounded-md border border-[var(--admin-line)]/80 bg-[var(--admin-panel)] px-3 py-2 text-sm font-medium text-[var(--admin-ink)] outline-none transition-colors placeholder:font-normal placeholder:text-[var(--admin-muted)] hover:border-[var(--admin-accent)] focus:border-[var(--admin-accent)] focus:ring-2 focus:ring-[var(--admin-accent)]/25 disabled:opacity-60";
const fieldLabel = "mb-1.5 block text-xs font-normal text-[var(--admin-muted)]";
const sectionBlock = "border-b border-[var(--admin-line)]/50 pb-8";
const outlineBtn =
  "border-[var(--admin-line)]! text-[var(--admin-ink)]! hover:bg-[var(--admin-soft)]/70! hover:text-[var(--admin-ink)]!";

const textSuccess = "text-[light-dark(#1e6b48,#8ad1a8)]";
const textWarning = "text-[light-dark(#9a5b13,#e6b06b)]";
const textDanger = "text-[light-dark(#a61d3a,#f29ca8)]";

const dateText = (value: string) => value.split("-").reverse().join("/");
const today = () => {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: "Asia/Ho_Chi_Minh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  return ["year", "month", "day"]
    .map((type) => parts.find((part) => part.type === type)?.value ?? "")
    .join("-");
};
const validQty = (value: number) =>
  Number.isSafeInteger(value) && value >= 1 && value <= MAX_QUANTITY;
const countItems = (days: SimulationDay[]) =>
  days.reduce((sum, day) => sum + day.items.length, 0);
const sumQuantity = (days: SimulationDay[]) =>
  days.reduce(
    (sum, day) => sum + day.items.reduce((n, item) => n + item.quantity, 0),
    0,
  );
const formatTimestamp = (value?: string) => {
  if (!value) return "Không có thời điểm";
  const time = new Date(value);
  return Number.isFinite(time.getTime())
    ? time.toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })
    : "Không có thời điểm";
};

function scenarioDates(period: Period, start: string, end: string): string[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) return [];
  const first = Date.parse(start + "T00:00:00Z");
  if (!Number.isFinite(first) || new Date(first).toISOString().slice(0, 10) !== start) {
    return [];
  }
  const count =
    period === "ONE_DAY"
      ? 1
      : period === "WEEK"
        ? 7
        : period === "MONTH"
          ? 30
          : /^\d{4}-\d{2}-\d{2}$/.test(end)
            ? (Date.parse(end + "T00:00:00Z") - first) / DAY_MS + 1
            : 0;
  if (!Number.isInteger(count) || count < 1 || count > MAX_DAYS) return [];
  return Array.from({ length: count }, (_, i) =>
    new Date(first + i * DAY_MS).toISOString().slice(0, 10),
  );
}

const stockLabel = (kind: "INGREDIENT" | "PRODUCT") =>
  kind === "INGREDIENT" ? "Kho nguyên liệu" : "Kho thành phẩm";
const productKind = (product?: SellableSimulationProduct) =>
  product?.requiresRecipe === true
    ? "INGREDIENT"
    : product?.requiresRecipe === false
      ? "PRODUCT"
      : undefined;

function StockKindText({ kind }: { kind?: "INGREDIENT" | "PRODUCT" }) {
  if (!kind) {
    return (
      <span className="text-xs font-normal text-[var(--admin-muted)]">
        Chưa xác định loại kho
      </span>
    );
  }
  return (
    <span
      className={`text-xs font-medium ${
        kind === "INGREDIENT" ? textWarning : "text-[var(--admin-muted)]"
      }`}
    >
      {stockLabel(kind)}
    </span>
  );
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
  const [restoreOutcome, setRestoreOutcome] = useState<RestoreBatchOutcome | null>(null);

  const loadData = async (): Promise<{ restoreErrorMessage?: string }> => {
    setCatalogReady(false);
    setRestoreReady(false);
    setPreview(null);
    setCatalogError("");
    setRestoreError("");
    const [catalog, restores] = await Promise.allSettled([
      simulateSaleApi.getSellableProducts(),
      simulateSaleApi.getPendingRestore(),
    ]);
    if (catalog.status === "fulfilled") {
      setProducts(catalog.value);
      const eligibleIds = new Set(catalog.value.map((product) => product.id));
      setManual((previous) =>
        eligibleIds.has(previous.productId) ? previous : { ...previous, productId: "" },
      );
      setItems((previous) =>
        previous.map((item) =>
          eligibleIds.has(item.productId) ? item : { ...item, productId: "" },
        ),
      );
      setRandomCount((previous) =>
        Math.min(previous, Math.max(1, catalog.value.length)),
      );
      setCatalogReady(true);
    } else {
      setCatalogError(
        "Không tải được danh mục sản phẩm: " + getErrorMessage(catalog.reason),
      );
    }
    let restoreErrorMessage: string | undefined;
    if (restores.status === "fulfilled") {
      setPending(restores.value.pendingRestores);
      setSelectedTransactions([]);
      setRestoreReady(true);
    } else {
      restoreErrorMessage = getErrorMessage(restores.reason);
      setRestoreError(
        "Không tải được giao dịch chờ khôi phục: " + restoreErrorMessage,
      );
    }
    setLoading(false);
    return { restoreErrorMessage };
  };

  useEffect(
    () =>
      schedulePageLoad(() => {
        void loadData();
      }),
    [],
  );

  const productById = new Map(products.map((product) => [product.id, product]));
  const dates = scenarioDates(period, start, end);
  const currentItems = mode === "MANUAL" ? [manual] : items;
  const manualValid =
    currentItems.length > 0 &&
    currentItems.every(
      (item) => productById.has(item.productId) && validQty(item.quantity),
    ) &&
    new Set(currentItems.map((item) => item.productId)).size === currentItems.length &&
    currentItems.length * dates.length <= MAX_LINES;
  const randomValid =
    validQty(randomCount) &&
    randomCount <= products.length &&
    validQty(randomMin) &&
    validQty(randomMax) &&
    randomMin <= randomMax &&
    randomCount * dates.length <= MAX_LINES;
  const configValid = dates.length > 0 && (mode === "RANDOM" ? randomValid : manualValid);
  const plannedDays = preview?.days ?? [];
  const planValid =
    configValid &&
    preview !== null &&
    countItems(plannedDays) > 0 &&
    plannedDays.every((day) =>
      day.items.every((item) => productById.has(item.productId)),
    );
  const validNote = note.length <= 500 && !/\[(?:sim-|restore-of:)/i.test(note);
  const canApply = catalogReady && !busy && !reconcile && planValid && validNote;
  const visibleRestores = pending.filter(
    (row) => !restoreProduct || row.productId === restoreProduct,
  );
  const selectedRows = visibleRestores.filter((row) =>
    selectedTransactions.includes(row.transactionId),
  );
  const restoreProducts = [
    ...new Map(
      pending.map((row) => [row.productId, row.productName || row.productId]),
    ).entries(),
  ];
  const invalidating = () => {
    setPreview(null);
    setError("");
  };

  const refresh = async () => {
    if (operationLock.current) return;
    operationLock.current = true;
    setBusy("refresh");
    try {
      await loadData();
    } finally {
      operationLock.current = false;
      setBusy(null);
    }
  };

  const generatePreview = async () => {
    if (operationLock.current || !catalogReady || !configValid) return;
    operationLock.current = true;
    setBusy("preview");
    setError("");
    setPreview(null);
    try {
      const data = await simulateSaleApi.previewAllocation(
        mode === "RANDOM"
          ? {
              dates,
              productCount: randomCount,
              minQuantity: randomMin,
              maxQuantity: randomMax,
            }
          : { dates, items: currentItems },
      );
      setPreview(data);
      if (!data.totalQuantity) {
        toast.warning(
          "Không đủ tồn khả dụng",
          "Không có giao dịch phù hợp với cấu hình mô phỏng.",
        );
      } else {
        toast.success(
          "Đã tạo kịch bản",
          "Xem trước theo từng ngày; chưa thay đổi tồn kho.",
        );
      }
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
      const data = await simulateSaleApi.simulateSale({
        days,
        ...(submittedNote ? { note: submittedNote } : {}),
      });
      setResult(data);
      toast.success(
        "Đã cập nhật kho mô phỏng",
        `Đã ghi nhận ${formatViNumber(data.totalQuantity)} đơn vị bán trong kịch bản.`,
      );
      await loadData();
    } catch (err) {
      setError(
        getErrorMessage(err) +
          " Hãy kiểm tra lịch sử giao dịch trước khi áp dụng lại.",
      );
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
    setRestoreOutcome(null);
    let completedResults: RestoreResult[] = [];
    let batchEvaluation: RestoreResult["agentEvaluation"] | undefined;
    let failure:
      | {
          failedIndex: number;
          status: "CONFIRMED_FAILED" | "UNCONFIRMED";
          message: string;
        }
      | undefined;

    try {
      const uniqueIds = [...new Set(rows.map((row) => row.transactionId))];
      const batch = await simulateSaleApi.restoreSimulationBatch({
        transactionIds: uniqueIds,
      });
      const grouped = new Set(batch.restored.flatMap(item =>
        (item.coveredTransactionIds ?? []).filter(id => id !== item.transactionId)));
      rows = rows.filter(row => !grouped.has(row.transactionId));
      batchEvaluation = batch.agentEvaluation;
      completedResults = batch.restored.map((item) => ({
        ...item,
        agentEvaluation: batch.agentEvaluation,
      }));
      if (batch.failed.length > 0) {
        const firstFail = batch.failed[0]!;
        const failedIndex = Math.max(
          0,
          rows.findIndex((r) => r.transactionId === firstFail.transactionId),
        );
        const failSummary =
          batch.failed.length === 1
            ? firstFail.error
            : `${batch.failed.length} giao dịch lỗi (ví dụ ${firstFail.transactionId}: ${firstFail.error})`;
        failure = {
          failedIndex,
          status: "CONFIRMED_FAILED",
          message: failSummary,
        };
      }
    } catch (err) {
      failure = {
        failedIndex: 0,
        status: classifyRestoreFailure(err),
        message: getErrorMessage(err),
      };
    }

    const { restoreErrorMessage } = await loadData();
    const outcome = buildRestoreBatchOutcome({
      requestedRows: rows,
      completedResults,
      failure,
      reloadErrorMessage: restoreErrorMessage,
    });
    setRestoreOutcome(outcome);

    if (failure) {
      if (completedResults.length > 0) {
        toast.warning(
          "Khôi phục hoàn tất một phần",
          `Đã xác nhận ${completedResults.length}/${rows.length} giao dịch. ${failure.message}`,
        );
      } else {
        toast.error("Khôi phục không thành công", failure.message);
      }
    } else if (batchEvaluation?.message) {
      if (
        batchEvaluation.status === "AGENT_DISABLED" ||
        batchEvaluation.status === "VERIFICATION_FAILED"
      ) {
        toast.warning("Đã khôi phục tồn kho · AI Agent", batchEvaluation.message);
      } else {
        toast.success("Khôi phục thành công", batchEvaluation.message);
      }
    } else if (completedResults.length === 1) {
      toast.success(
        "Khôi phục thành công",
        `Đã khôi phục 1 giao dịch ${completedResults[0].productName}.`,
      );
    } else {
      toast.success(
        "Khôi phục thành công",
        `Đã khôi phục ${completedResults.length}/${rows.length} giao dịch.`,
      );
    }

    window.dispatchEvent(new Event("refresh-notifications"));
    if (batchEvaluation?.status === "DISPATCHED") {
      window.setTimeout(
        () => window.dispatchEvent(new Event("refresh-notifications")),
        2000,
      );
    }
    operationLock.current = false;
    setBusy(null);
  };

  const productSelect = (
    value: string,
    change: (value: string) => void,
    ariaLabel: string,
  ) => (
    <select
      className={field}
      aria-label={ariaLabel}
      value={value}
      onChange={(event) => change(event.target.value)}
    >
      <option value="">Chọn sản phẩm</option>
      <optgroup label="Pha chế · trừ kho nguyên liệu">
        {products
          .filter((p) => p.requiresRecipe === true)
          .map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
      </optgroup>
      <optgroup label="Đóng gói · trừ kho thành phẩm">
        {products
          .filter((p) => p.requiresRecipe === false)
          .map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
      </optgroup>
    </select>
  );

  const itemEditor = (
    item: SimulationItem,
    change: (value: SimulationItem) => void,
    index: number,
    remove?: () => void,
  ) => {
    const selectedProduct = item.productId
      ? productById.get(item.productId)
      : undefined;
    return (
      <div
        className="border-b border-[var(--admin-line)]/40 pb-4 last:border-b-0 last:pb-0"
        key={index}
      >
        <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-[minmax(0,1fr)_9rem_auto]">
          <div className="min-w-0">
            <span className={fieldLabel}>Sản phẩm</span>
            {productSelect(
              item.productId,
              (productId) => change({ ...item, productId }),
              `Sản phẩm ${index + 1}`,
            )}
          </div>
          <label className="block">
            <span className={fieldLabel}>Tổng số lượng cả kỳ</span>
            <input
              className={field}
              type="number"
              min={1}
              max={MAX_QUANTITY}
              step={1}
              value={item.quantity || ""}
              onChange={(event) =>
                change({ ...item, quantity: Number(event.target.value) })
              }
            />
          </label>
          {remove && (
            <div className="pb-1">
              <button
                type="button"
                onClick={remove}
                aria-label={`Xóa dòng sản phẩm ${index + 1}`}
                className="px-2 py-1.5 text-xs font-medium text-[var(--admin-muted)] transition-colors hover:text-[light-dark(#a61d3a,#f29ca8)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--admin-accent)]"
              >
                Xóa
              </button>
            </div>
          )}
        </div>
        {item.productId && (
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
            <StockKindText kind={productKind(selectedProduct)} />
            <span className="text-xs font-normal text-[var(--admin-muted)]">
              Đơn vị: {selectedProduct?.unit || "đơn vị"}
            </span>
          </div>
        )}
      </div>
    );
  };

  if (loading) return <Loading message="Đang tải công cụ mô phỏng..." />;

  return (
    <div className="mx-auto w-full max-w-5xl space-y-8 pb-12 text-[var(--admin-ink)]">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-[var(--admin-line)]/50 pb-5">
        <div>
          <p className="mb-1 text-xs font-normal uppercase tracking-widest text-[var(--admin-muted)]">
            Công cụ kiểm thử tồn kho
          </p>
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--admin-ink)]">
            Mô phỏng bán hàng
          </h1>
        </div>
        <Button
          variant="outline"
          size="sm"
          className={outlineBtn}
          onClick={refresh}
          disabled={!!busy || !!confirmation}
          isLoading={busy === "refresh"}
        >
          Tải lại dữ liệu
        </Button>
      </header>

      {(catalogError || error || reconcile) && (
        <div className="space-y-2 border-b border-[var(--admin-line)]/50 pb-5">
          {catalogError && (
            <p role="alert" className={`text-sm font-medium ${textDanger}`}>
              {catalogError}
            </p>
          )}
          {error && (
            <p role="alert" className={`text-sm font-medium ${textDanger}`}>
              {error}
            </p>
          )}
          {reconcile && (
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <p className={`text-sm font-normal ${textWarning}`}>
                Tạm khóa áp dụng mô phỏng để tránh ghi lặp. Chỉ mở lại sau khi bạn đã đối soát lịch sử kho.
              </p>
              <Button
                variant="outline"
                size="sm"
                className={outlineBtn}
                disabled={!!busy || !catalogReady || !restoreReady}
                onClick={() => {
                  setReconcile(false);
                  setError("");
                }}
              >
                Tôi đã đối soát
              </Button>
            </div>
          )}
        </div>
      )}

      <section className={sectionBlock}>
        <div className="mb-5">
          <h2 className="text-lg font-semibold text-[var(--admin-ink)]">
            1. Cấu hình kịch bản
          </h2>
          <p className="mt-1 text-xs font-normal text-[var(--admin-muted)]">
            Chọn chế độ bán hàng, khoảng thời gian và sản phẩm cần mô phỏng.
          </p>
        </div>

        <fieldset
          disabled={!!busy || !!confirmation || !catalogReady}
          className="space-y-6"
        >
          <div
            role="group"
            aria-label="Chế độ mô phỏng"
            className="flex flex-wrap gap-6 border-b border-[var(--admin-line)]/50"
          >
            {(
              [
                { value: "MANUAL", text: "Thủ công" },
                { value: "MULTI", text: "Đa sản phẩm" },
                { value: "RANDOM", text: "Ngẫu nhiên" },
              ] as const
            ).map((tab) => (
              <button
                type="button"
                key={tab.value}
                aria-pressed={mode === tab.value}
                className={`-mb-px border-b-2 pb-2.5 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--admin-accent)] ${
                  mode === tab.value
                    ? "border-[var(--admin-accent)] font-semibold text-[var(--admin-ink)]"
                    : "border-transparent font-normal text-[var(--admin-muted)] hover:text-[var(--admin-ink)]"
                }`}
                onClick={() => {
                  setMode(tab.value);
                  invalidating();
                }}
              >
                {tab.text}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <label className="block">
              <span className={fieldLabel}>Thời gian mô phỏng</span>
              <select
                className={field}
                value={period}
                onChange={(event) => {
                  setPeriod(event.target.value as Period);
                  invalidating();
                }}
              >
                <option value="ONE_DAY">1 ngày</option>
                <option value="WEEK">1 tuần (7 ngày)</option>
                <option value="MONTH">1 tháng (30 ngày)</option>
                <option value="CUSTOM_RANGE">Khoảng tùy chọn</option>
              </select>
            </label>
            <label className="block">
              <span className={fieldLabel}>Từ ngày</span>
              <input
                className={field}
                type="date"
                value={start}
                onChange={(event) => {
                  setStart(event.target.value);
                  invalidating();
                }}
              />
            </label>
            {period === "CUSTOM_RANGE" && (
              <label className="block">
                <span className={fieldLabel}>Đến ngày</span>
                <input
                  className={field}
                  type="date"
                  min={start}
                  value={end}
                  onChange={(event) => {
                    setEnd(event.target.value);
                    invalidating();
                  }}
                />
              </label>
            )}
            <div className="flex flex-col justify-end pb-2">
              <span className="text-xs font-normal text-[var(--admin-muted)]">
                Phạm vi áp dụng
              </span>
              {dates.length ? (
                <p className="mt-1 text-sm font-medium text-[var(--admin-ink)] tabular-nums">
                  {dates.length} ngày · {dateText(dates[0])} –{" "}
                  {dateText(dates[dates.length - 1])}
                </p>
              ) : (
                <p className={`mt-1 text-sm font-normal ${textDanger}`}>
                  Chọn khoảng hợp lệ (1–90 ngày).
                </p>
              )}
            </div>
          </div>

          {mode === "MANUAL" &&
            itemEditor(
              manual,
              (value) => {
                setManual(value);
                invalidating();
              },
              0,
            )}

          {mode === "MULTI" && (
            <div className="space-y-4">
              {items.map((item, index) =>
                itemEditor(
                  item,
                  (value) => {
                    setItems((rows) =>
                      rows.map((row, i) => (i === index ? value : row)),
                    );
                    invalidating();
                  },
                  index,
                  items.length > 1
                    ? () => {
                        setItems((rows) => rows.filter((_, i) => i !== index));
                        invalidating();
                      }
                    : undefined,
                ),
              )}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <p className="text-xs font-normal text-[var(--admin-muted)]">
                  Nhập tổng số lượng từng sản phẩm cho cả kỳ. Không chọn trùng sản phẩm.
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className={outlineBtn}
                  disabled={items.length >= products.length}
                  onClick={() => {
                    setItems((rows) => [...rows, { productId: "", quantity: 1 }]);
                    invalidating();
                  }}
                >
                  Thêm sản phẩm
                </Button>
              </div>
            </div>
          )}

          {mode === "RANDOM" && (
            <div className="space-y-3">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <label className="block">
                  <span className={fieldLabel}>Số sản phẩm mỗi ngày</span>
                  <input
                    className={field}
                    type="number"
                    min={1}
                    max={products.length}
                    step={1}
                    value={randomCount || ""}
                    onChange={(event) => {
                      setRandomCount(Number(event.target.value));
                      invalidating();
                    }}
                  />
                </label>
                <label className="block">
                  <span className={fieldLabel}>Số lượng mục tiêu từ</span>
                  <input
                    className={field}
                    type="number"
                    min={1}
                    max={MAX_QUANTITY}
                    step={1}
                    value={randomMin || ""}
                    onChange={(event) => {
                      setRandomMin(Number(event.target.value));
                      invalidating();
                    }}
                  />
                </label>
                <label className="block">
                  <span className={fieldLabel}>Số lượng mục tiêu đến</span>
                  <input
                    className={field}
                    type="number"
                    min={1}
                    max={MAX_QUANTITY}
                    step={1}
                    value={randomMax || ""}
                    onChange={(event) => {
                      setRandomMax(Number(event.target.value));
                      invalidating();
                    }}
                  />
                </label>
              </div>
              <p className="text-xs font-normal leading-relaxed text-[var(--admin-muted)]">
                Danh mục hiện có {products.length} sản phẩm đã phân loại. Mỗi ngày chọn đủ số sản phẩm theo cấu hình nếu danh mục đáp ứng, ưu tiên sản phẩm có tồn khả dụng. Sản phẩm chưa phân bổ được vẫn hiển thị với số lượng 0 và không tạo giao dịch trừ kho.
              </p>
              {!randomValid && (
                <p className={`text-xs font-normal ${textDanger}`}>
                  Kiểm tra số sản phẩm, khoảng số lượng và giới hạn{" "}
                  {formatViNumber(MAX_LINES)} dòng mỗi kịch bản.
                </p>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 items-end gap-4 lg:grid-cols-[minmax(0,1fr)_auto]">
            <label className="block">
              <span className={fieldLabel}>Ghi chú (tùy chọn)</span>
              <input
                type="text"
                className={field}
                maxLength={500}
                value={note}
                onChange={(event) => setNote(event.target.value)}
                placeholder="Mục đích của lần mô phỏng..."
              />
            </label>
            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="button"
                variant="outline"
                className={outlineBtn}
                onClick={generatePreview}
                disabled={!configValid || !!busy}
                isLoading={busy === "preview"}
              >
                {preview ? "Phân bổ lại" : "Tạo kịch bản phân bổ"}
              </Button>
              <Button
                type="button"
                disabled={!canApply}
                isLoading={busy === "apply"}
                onClick={() => {
                  if (canApply) {
                    setConfirmation({
                      kind: "apply",
                      days: plannedDays.map((day) => ({
                        date: day.date,
                        items: day.items.map((item) => ({ ...item })),
                      })),
                      note: note.trim(),
                    });
                  }
                }}
              >
                Áp dụng mô phỏng
              </Button>
            </div>
          </div>

          {!validNote && (
            <p className={`text-xs font-normal ${textDanger}`}>
              Ghi chú không được chứa mã kỹ thuật của giao dịch mô phỏng.
            </p>
          )}
          {mode !== "RANDOM" && !manualValid && (
            <p className="text-xs font-normal text-[var(--admin-muted)]">
              Chọn sản phẩm, nhập số nguyên dương và không vượt giới hạn{" "}
              {formatViNumber(MAX_LINES)} dòng.
            </p>
          )}
          <p className="text-xs font-normal leading-relaxed text-[var(--admin-muted)]">
            Số lượng khả dụng được phân bổ ngẫu nhiên trên toàn khoảng thời gian, ưu tiên trải đều nhiều ngày. Ngày không phát sinh bán hàng vẫn hiển thị và không tạo giao dịch trừ kho.
          </p>
        </fieldset>
      </section>

      <section className={sectionBlock}>
        <div className="mb-4">
          <h2 className="text-lg font-semibold text-[var(--admin-ink)]">
            2. Xem trước theo ngày
          </h2>
          <p className="mt-1 text-xs font-normal text-[var(--admin-muted)]">
            Chưa ghi kho. Hệ thống kiểm tra lại toàn bộ tồn khả dụng khi áp dụng.
          </p>
        </div>

        {preview === null ? (
          <p className="py-3 text-sm font-normal text-[var(--admin-muted)]">
            Hoàn thiện cấu hình ở bước 1 và bấm Tạo kịch bản phân bổ để xem số lượng bán từng ngày.
          </p>
        ) : (
          <div className="space-y-5">
            <div className="flex flex-wrap gap-x-8 gap-y-2 border-b border-[var(--admin-line)]/40 pb-4">
              {[
                [dates.length, "Ngày"],
                [countItems(plannedDays), "Dòng bán"],
                [sumQuantity(plannedDays), "Tổng đơn vị bán"],
              ].map(([value, caption]) => (
                <div key={caption} className="flex items-baseline gap-2">
                  <span className="text-xs font-normal text-[var(--admin-muted)]">
                    {caption}:
                  </span>
                  <span className="text-base font-semibold text-[var(--admin-ink)] tabular-nums">
                    {formatViNumber(Number(value))}
                  </span>
                </div>
              ))}
            </div>

            {preview.allocations.some(
              (row) => row.allocatedQuantity < row.requestedQuantity,
            ) && (
              <p className={`text-xs font-normal ${textWarning}`}>
                Lượng bán đã được giới hạn theo tồn khả dụng. Chỉ số lượng được phân bổ mới được ghi kho khi áp dụng.
              </p>
            )}
            {mode === "RANDOM" &&
              plannedDays.some((day) => day.plannedProductIds.length < randomCount) && (
                <p className={`text-xs font-normal ${textWarning}`}>
                  Danh mục hiện tại không đủ {randomCount} sản phẩm khác nhau mỗi ngày. Hãy kiểm tra danh mục và tạo lại kịch bản.
                </p>
              )}

            <div className="max-h-56 overflow-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[var(--admin-line)]/60 text-[var(--admin-muted)]">
                  <tr>
                    <th className="py-2 pr-3 font-normal">Sản phẩm</th>
                    <th className="px-3 py-2 text-right font-normal">Tổng mục tiêu</th>
                    <th className="py-2 pl-3 text-right font-normal">Đã phân bổ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--admin-line)]/35">
                  {preview.allocations.map((row) => (
                    <tr key={row.productId}>
                      <td className="py-2 pr-3 font-medium text-[var(--admin-ink)]">
                        {productById.get(row.productId)?.name || row.productId}
                      </td>
                      <td className="px-3 py-2 text-right font-normal text-[var(--admin-muted)] tabular-nums">
                        {formatViNumber(row.requestedQuantity)}
                      </td>
                      <td className="py-2 pl-3 text-right font-semibold text-[var(--admin-ink)] tabular-nums">
                        {formatViNumber(row.allocatedQuantity)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {!preview.totalQuantity && (
              <p className="text-xs font-normal text-[var(--admin-muted)]">
                Không có số lượng khả dụng để áp dụng.
              </p>
            )}

            <div className="max-h-[460px] divide-y divide-[var(--admin-line)]/40 overflow-y-auto pr-1">
              {plannedDays.map((day) => (
                <details
                  key={day.date}
                  open={plannedDays.length <= 7 || undefined}
                  className="py-2.5"
                >
                  <summary className="cursor-pointer text-sm font-medium text-[var(--admin-ink)] transition-colors hover:text-[var(--admin-accent)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--admin-accent)]">
                    {dateText(day.date)}
                    <span className="ml-2 text-xs font-normal text-[var(--admin-muted)]">
                      · {day.plannedProductIds.length} sản phẩm · {day.items.length} có bán ·{" "}
                      {formatViNumber(
                        day.items.reduce((n, item) => n + item.quantity, 0),
                      )}{" "}
                      đơn vị
                    </span>
                  </summary>
                  <div className="mt-2 divide-y divide-[var(--admin-line)]/30 pl-4">
                    {day.plannedProductIds
                      .map((productId) => ({
                        productId,
                        quantity:
                          day.items.find((row) => row.productId === productId)
                            ?.quantity ?? 0,
                      }))
                      .map((item) => {
                        const product = productById.get(item.productId);
                        const allocation = preview.allocations.find(
                          (row) => row.productId === item.productId,
                        );
                        return (
                          <div
                            key={item.productId}
                            className="flex items-baseline justify-between gap-4 py-2"
                          >
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                                <span className="text-sm font-medium text-[var(--admin-ink)]">
                                  {product?.name || item.productId}
                                </span>
                                <StockKindText kind={productKind(product)} />
                              </div>
                              {item.quantity === 0 && (
                                <p className="mt-0.5 text-xs font-normal text-[var(--admin-muted)]">
                                  {allocation?.initiallySellable
                                    ? "Không phân bổ vào ngày này"
                                    : "Không đủ điều kiện bán từ đầu kỳ"}
                                </p>
                              )}
                            </div>
                            <span className="shrink-0 text-sm font-medium text-[var(--admin-ink)] tabular-nums">
                              {formatViNumber(item.quantity)}{" "}
                              {product?.unit || "đơn vị"}
                            </span>
                          </div>
                        );
                      })}
                    {!day.items.length && (
                      <p className="py-2 text-xs font-normal text-[var(--admin-muted)]">
                        Không phát sinh bán hàng ngày này.
                      </p>
                    )}
                  </div>
                </details>
              ))}
            </div>
          </div>
        )}
      </section>

      {result && (
        <section className={sectionBlock}>
          <div className="mb-4 flex flex-wrap items-baseline justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-[var(--admin-ink)]">
                3. Kết quả ghi kho
              </h2>
              <p className="mt-1 break-all text-xs font-normal text-[var(--admin-muted)]">
                Mã kịch bản: {result.scenarioId}
              </p>
            </div>
            <span className={`text-xs font-medium ${textSuccess}`}>
              Hệ thống đã xử lý
            </span>
          </div>

          <div className="mb-4 flex flex-wrap gap-x-8 gap-y-2 border-b border-[var(--admin-line)]/40 pb-4">
            {[
              [result.dailyResults.length, "Ngày kịch bản"],
              [result.totalQuantity, "Đơn vị bán"],
              [
                result.dailyResults
                  .flatMap((day) => day.affectedProducts)
                  .filter((row) => row.stockKind === "INGREDIENT").length,
                "Dòng pha chế",
              ],
              [
                result.dailyResults
                  .flatMap((day) => day.affectedProducts)
                  .filter((row) => row.stockKind === "PRODUCT").length,
                "Dòng đóng gói",
              ],
            ].map(([value, caption]) => (
              <div key={caption} className="flex items-baseline gap-2">
                <span className="text-xs font-normal text-[var(--admin-muted)]">
                  {caption}:
                </span>
                <span className="text-base font-semibold text-[var(--admin-ink)] tabular-nums">
                  {formatViNumber(Number(value))}
                </span>
              </div>
            ))}
          </div>

          <p className="mb-4 text-xs font-normal leading-relaxed text-[var(--admin-muted)]">
            Pha chế: số liệu trước/sau là số suất ước tính theo tồn nguyên liệu tổng, không phải lượng từng nguyên liệu hoặc sức bán theo hạn sử dụng. Đóng gói: số liệu trước/sau là tồn kho thành phẩm. Mỗi dòng phản ánh thời điểm xử lý trong kịch bản, không phải tồn kho hiện tại sau khôi phục.
          </p>

          <div className="divide-y divide-[var(--admin-line)]/40">
            {result.dailyResults.map((day) => (
              <details
                key={day.date}
                open={result.dailyResults.length <= 7 || undefined}
                className="py-3"
              >
                <summary className="cursor-pointer text-sm font-medium text-[var(--admin-ink)] transition-colors hover:text-[var(--admin-accent)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--admin-accent)]">
                  {dateText(day.date)} · {day.affectedProducts.length} dòng bán
                </summary>
                {!day.affectedProducts.length ? (
                  <p className="pt-2 pl-4 text-xs font-normal text-[var(--admin-muted)]">
                    Không phát sinh giao dịch.
                  </p>
                ) : (
                  <div className="mt-3 overflow-x-auto">
                    <table className="w-full min-w-[640px] text-left text-sm">
                      <thead className="border-b border-[var(--admin-line)]/50 text-xs text-[var(--admin-muted)]">
                        <tr>
                          <th className="py-2 pr-3 font-normal">Sản phẩm</th>
                          <th className="px-3 py-2 font-normal">Loại kho</th>
                          <th className="px-3 py-2 text-right font-normal">Bán</th>
                          <th className="px-3 py-2 text-right font-normal">Trước</th>
                          <th className="px-3 py-2 text-right font-normal">Sau</th>
                          <th className="py-2 pl-3 font-normal">Mã giao dịch</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--admin-line)]/35">
                        {day.affectedProducts.map((row) => (
                          <tr key={row.transactionId}>
                            <td className="py-2.5 pr-3">
                              <p className="font-medium text-[var(--admin-ink)]">
                                {row.productName}
                              </p>
                              <p className="text-xs font-normal text-[var(--admin-muted)]">
                                {row.stockKind === "INGREDIENT"
                                  ? "Số suất pha theo tồn tổng"
                                  : "Tồn kho thành phẩm"}
                              </p>
                            </td>
                            <td className="px-3 py-2.5">
                              <StockKindText kind={row.stockKind} />
                              {row.stockKind === "INGREDIENT" &&
                                row.ingredientIds && (
                                  <p className="mt-0.5 text-xs font-normal text-[var(--admin-muted)]">
                                    {new Set(row.ingredientIds).size} nguyên liệu
                                  </p>
                                )}
                            </td>
                            <td
                              className={`px-3 py-2.5 text-right font-semibold tabular-nums ${textWarning}`}
                            >
                              {formatViNumber(row.decreasedQuantity)}
                            </td>
                            <td className="px-3 py-2.5 text-right font-normal tabular-nums">
                              {formatViNumber(row.stockBefore)}
                            </td>
                            <td className="px-3 py-2.5 text-right font-medium tabular-nums">
                              {formatViNumber(row.stockAfter)}
                            </td>
                            <td className="max-w-[160px] break-all py-2.5 pl-3 font-mono text-xs text-[var(--admin-muted)]">
                              {row.transactionId}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </details>
            ))}
          </div>
        </section>
      )}

      <section className="pb-4">
        <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-[var(--admin-ink)]">
              4. Khôi phục giao dịch mô phỏng
            </h2>
            <p className="mt-1 text-xs font-normal text-[var(--admin-muted)]">
              Hiển thị tối đa 50 giao dịch mô phỏng gần nhất trong 7 ngày qua.
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className={outlineBtn}
            disabled={!!busy || !!confirmation}
            onClick={refresh}
          >
            Làm mới
          </Button>
        </div>

        {busy === "restore" && (
          <p
            role="status"
            aria-live="polite"
            className="mb-4 text-sm font-medium text-[var(--admin-accent)]"
          >
            Đang khôi phục các giao dịch đã chọn... Vui lòng không tải lại trang.
          </p>
        )}

        {restoreError && !restoreOutcome?.reloadErrorMessage && (
          <p role="alert" className={`mb-4 text-sm font-medium ${textDanger}`}>
            {restoreError}
          </p>
        )}

        {restoreOutcome && (
          <RestoreOutcomePanel
            outcome={restoreOutcome}
            onClose={() => setRestoreOutcome(null)}
          />
        )}

        {!restoreReady ? (
          <p className="text-sm font-normal text-[var(--admin-muted)]">
            Chưa xác nhận được danh sách khôi phục.
          </p>
        ) : !pending.length ? (
          <p className="py-3 text-sm font-normal text-[var(--admin-muted)]">
            Không có giao dịch chờ khôi phục trong phạm vi danh sách hiện tại.
          </p>
        ) : (
          <fieldset disabled={!!busy || !!confirmation}>
            <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
              <label className="min-w-[220px] flex-1 sm:max-w-sm">
                <span className={fieldLabel}>Lọc theo sản phẩm</span>
                <select
                  className={field}
                  value={restoreProduct}
                  onChange={(event) => {
                    setRestoreProduct(event.target.value);
                    setSelectedTransactions([]);
                  }}
                >
                  <option value="">Tất cả sản phẩm</option>
                  {restoreProducts.map(([id, name]) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className={outlineBtn}
                onClick={() =>
                  setSelectedTransactions(
                    visibleRestores.map((row) => row.transactionId),
                  )
                }
                disabled={!visibleRestores.length}
              >
                Chọn các dòng hiển thị
              </Button>
            </div>

            <div className="max-h-80 overflow-auto border-y border-[var(--admin-line)]/50">
              <table className="w-full min-w-[530px] text-left text-sm">
                <thead className="sticky top-0 border-b border-[var(--admin-line)]/60 bg-[var(--admin-paper)] text-xs text-[var(--admin-muted)]">
                  <tr>
                    <th className="py-2.5 pr-3 font-normal">Chọn</th>
                    <th className="px-3 py-2.5 font-normal">Sản phẩm / mã giao dịch</th>
                    <th className="px-3 py-2.5 font-normal">Số lượng</th>
                    <th className="py-2.5 pl-3 font-normal">Thời điểm ghi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--admin-line)]/35">
                  {visibleRestores.map((row) => (
                    <tr
                      key={row.transactionId}
                      className="transition-colors hover:bg-[var(--admin-soft)]/30"
                    >
                      <td className="py-3 pr-3">
                        <input
                          type="checkbox"
                          className="h-4 w-4 accent-[var(--admin-primary)]"
                          aria-label={`Chọn giao dịch ${row.transactionId}`}
                          checked={selectedTransactions.includes(row.transactionId)}
                          onChange={(event) => {
                            setSelectedTransactions((ids) =>
                              event.target.checked
                                ? [...new Set([...ids, row.transactionId])]
                                : ids.filter((id) => id !== row.transactionId),
                            );
                          }}
                        />
                      </td>
                      <td className="px-3 py-3">
                        <p className="font-medium text-[var(--admin-ink)]">
                          {row.productName || row.productId}
                        </p>
                        <p className="break-all font-mono text-[11px] font-normal text-[var(--admin-muted)]">
                          {row.transactionId}
                        </p>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 font-medium tabular-nums">
                        {formatViNumber(row.decreasedQuantity)}{" "}
                        {row.unit || "đơn vị"}
                      </td>
                      <td className="py-3 pl-3 text-xs font-normal text-[var(--admin-muted)] tabular-nums">
                        {formatTimestamp(row.createdAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!visibleRestores.length && (
                <p className="py-3 text-sm font-normal text-[var(--admin-muted)]">
                  Không có giao dịch trong bộ lọc.
                </p>
              )}
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs font-normal text-[var(--admin-muted)]">
                Đã chọn {selectedRows.length}/{visibleRestores.length} giao dịch hiển thị.
              </span>
              <Button
                type="button"
                disabled={!selectedRows.length || reconcile}
                isLoading={busy === "restore"}
                onClick={() =>
                  setConfirmation({ kind: "restore", rows: [...selectedRows] })
                }
              >
                Khôi phục giao dịch đã chọn
              </Button>
            </div>
          </fieldset>
        )}
      </section>

      <ConfirmDialog
        isOpen={confirmation !== null}
        onClose={() => {
          if (!operationLock.current) setConfirmation(null);
        }}
        onConfirm={async () => {
          if (!confirmation || operationLock.current) return;
          const action = confirmation;
          if (action.kind === "apply") await apply(action.days, action.note);
          else await restore(action.rows);
          setConfirmation(null);
        }}
        title={
          confirmation?.kind === "restore"
            ? "Xác nhận khôi phục"
            : "Xác nhận áp dụng mô phỏng"
        }
        message={
          confirmation?.kind === "restore"
            ? `Hoàn trả theo nhóm ${confirmation.rows.length} giao dịch đã chọn về đúng lô kho. Hệ thống sẽ tổng hợp tồn kho cuối cùng trước khi đánh giá kích hoạt AI Agent.`
            : confirmation?.kind === "apply"
              ? `Ghi ${formatViNumber(sumQuantity(confirmation.days))} đơn vị bán qua ${confirmation.days.length} ngày kịch bản vào kho hiện tại? Không tạo đơn hàng hoặc doanh thu. Chỉ thực hiện trên môi trường kiểm thử.`
              : ""
        }
        confirmText={
          confirmation?.kind === "restore" ? "Khôi phục" : "Áp dụng mô phỏng"
        }
        isLoading={busy === "apply" || busy === "restore"}
        type="warning"
      />
    </div>
  );
};
