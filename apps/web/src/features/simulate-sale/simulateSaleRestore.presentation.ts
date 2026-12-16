import type {
  PendingRestore,
  RestoreAgentEvaluation,
  RestoreResult,
} from "../../api/simulateSale.api";

export type RestoreItemExecutionStatus =
  | "CONFIRMED"
  | "CONFIRMED_FAILED"
  | "UNCONFIRMED"
  | "NOT_EXECUTED";

export type RestoreAgentStatus = RestoreAgentEvaluation["status"];

export type RestoreAgentTone = "success" | "warning" | "danger" | "neutral";

export interface RestoreAgentPresentation {
  status: RestoreAgentStatus;
  label: string;
  summaryText: (count: number) => string;
  tone: RestoreAgentTone;
}

export interface RestoreExecutionItem {
  index: number;
  transactionId: string;
  productId: string;
  productName: string;
  productSku?: string;
  productIsActive?: boolean;
  unit?: string;
  stockKind?: "PRODUCT" | "INGREDIENT";
  requestedQuantity?: number;
  status: RestoreItemExecutionStatus;
  result?: RestoreResult;
  errorMessage?: string;
}

export interface RestoreProductGroupSummary {
  key: string;
  productId: string;
  productName: string;
  productSku?: string;
  productIsActive?: boolean;
  stockKind?: "PRODUCT" | "INGREDIENT";
  unit?: string;
  confirmedCount: number;
  totalRestoredQuantity: number | null;
  latestRestoredStock: number | null;
}

export interface RestoreAgentSummaryEntry {
  status: RestoreAgentStatus;
  count: number;
  text: string;
  tone: RestoreAgentTone;
}

export interface RestoreBatchOutcome {
  totalRequested: number;
  confirmedCount: number;
  confirmedFailedCount: number;
  unconfirmedCount: number;
  notExecutedCount: number;
  items: RestoreExecutionItem[];
  productGroups: RestoreProductGroupSummary[];
  agentSummaries: RestoreAgentSummaryEntry[];
  stoppedErrorMessage?: string;
  reloadErrorMessage?: string;
}

const AGENT_STATUS_META: Record<RestoreAgentStatus, RestoreAgentPresentation> = {
  SKIPPED_DISCONTINUED: {
    status: "SKIPPED_DISCONTINUED",
    label: "Bỏ qua phân tích (sản phẩm ngừng bán)",
    summaryText: (count) =>
      `AI Agent bỏ qua phân tích sản phẩm ngừng bán (${count} lượt)`,
    tone: "neutral",
  },
  STOCK_SUFFICIENT: {
    status: "STOCK_SUFFICIENT",
    label: "Tồn kho đủ, không cần nhập bổ sung",
    summaryText: (count) =>
      `AI Agent xác nhận tồn kho đủ, không cần nhập bổ sung (${count} lượt)`,
    tone: "success",
  },
  NO_NEW_ANALYSIS: {
    status: "NO_NEW_ANALYSIS",
    label: "Chưa cần phân tích mới",
    summaryText: (count) =>
      `AI Agent không mở phân tích mới do đã có đánh giá hoặc đề xuất hiện hành (${count} lượt)`,
    tone: "neutral",
  },
  AGENT_DISABLED: {
    status: "AGENT_DISABLED",
    label: "AI Agent đang tắt",
    summaryText: (count) =>
      `AI Agent đang tắt nên chưa thực hiện đánh giá lại (${count} lượt)`,
    tone: "warning",
  },
  DISPATCHED: {
    status: "DISPATCHED",
    label: "Đã gửi biến động kho tới AI Agent (đang chờ phân tích)",
    summaryText: (count) =>
      `Đã gửi biến động kho tới AI Agent đánh giá lại nhu cầu nhập hàng (${count} lượt; đang chờ phân tích)`,
    tone: "neutral",
  },
  VERIFICATION_FAILED: {
    status: "VERIFICATION_FAILED",
    label: "Chưa xác minh được phản hồi AI Agent",
    summaryText: (count) =>
      `Chưa xác minh được kết quả đánh giá từ AI Agent (${count} lượt)`,
    tone: "warning",
  },
};

const AGENT_STATUS_ORDER: RestoreAgentStatus[] = [
  "DISPATCHED",
  "VERIFICATION_FAILED",
  "AGENT_DISABLED",
  "STOCK_SUFFICIENT",
  "NO_NEW_ANALYSIS",
  "SKIPPED_DISCONTINUED",
];

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

const normalizeUnit = (unit?: string): string | undefined => {
  if (typeof unit !== "string") return undefined;
  const trimmed = unit.trim();
  return trimmed.length > 0 ? trimmed : undefined;
};

export const formatViNumber = (value: number): string =>
  value.toLocaleString("vi-VN");

export const formatQuantityWithUnit = (
  value: number,
  unit?: string,
): string => {
  const normalized = normalizeUnit(unit);
  return normalized
    ? `${formatViNumber(value)} ${normalized}`
    : formatViNumber(value);
};

export const getStockAfterLabel = (
  stockKind?: "PRODUCT" | "INGREDIENT",
): string => {
  if (stockKind === "INGREDIENT") return "Khả năng pha chế hiện tại";
  if (stockKind === "PRODUCT") return "Tồn thành phẩm hiện tại";
  return "Tồn hiện tại";
};

export const getStockKindShortLabel = (
  stockKind?: "PRODUCT" | "INGREDIENT",
): string => {
  if (stockKind === "INGREDIENT") return "Khả năng pha chế";
  if (stockKind === "PRODUCT") return "Tồn thành phẩm";
  return "Tồn sau khôi phục";
};

export const getAgentEvaluationPresentation = (
  evaluation?: RestoreAgentEvaluation,
): { label: string; tone: RestoreAgentTone; detail?: string } | null => {
  if (!evaluation) return null;
  const meta = AGENT_STATUS_META[evaluation.status];
  if (!meta) return null;
  const detail =
    typeof evaluation.message === "string" && evaluation.message.trim().length > 0
      ? evaluation.message.trim()
      : undefined;
  return {
    label:
      evaluation.status === "NO_NEW_ANALYSIS" &&
      evaluation.hasOpenPurchaseRequest
        ? "Đã có yêu cầu mua hàng mở, chưa cần phân tích mới"
        : meta.label,
    tone: meta.tone,
    detail,
  };
};

export const getExecutionStatusLabel = (
  status: RestoreItemExecutionStatus,
): string => {
  switch (status) {
    case "CONFIRMED":
      return "Thành công";
    case "CONFIRMED_FAILED":
      return "Thất bại";
    case "UNCONFIRMED":
      return "Chưa xác định";
    case "NOT_EXECUTED":
      return "Chưa thực hiện";
  }
};

export const classifyRestoreFailure = (
  err: unknown,
): "CONFIRMED_FAILED" | "UNCONFIRMED" => {
  if (err && typeof err === "object") {
    const candidate = err as {
      isAxiosError?: boolean;
      response?: { status?: number };
    };
    if (
      candidate.response &&
      typeof candidate.response.status === "number" &&
      candidate.response.status >= 400 &&
      candidate.response.status < 500
    ) {
      return "CONFIRMED_FAILED";
    }
  }
  return "UNCONFIRMED";
};

export function buildRestoreBatchOutcome(params: {
  requestedRows: PendingRestore[];
  completedResults: RestoreResult[];
  failure?: {
    failedIndex: number;
    status: "CONFIRMED_FAILED" | "UNCONFIRMED";
    message: string;
  };
  reloadErrorMessage?: string;
}): RestoreBatchOutcome {
  const { requestedRows, completedResults, failure, reloadErrorMessage } = params;

  const byId = new Map(completedResults.map(result => [result.transactionId, result]));
  const items: RestoreExecutionItem[] = requestedRows.map((row, index) => {
    const completed = byId.get(row.transactionId);
    if (completed) {
      return {
        index: index + 1,
        transactionId: completed.transactionId,
        productId: completed.productId,
        productName: completed.productName || row.productName || row.productId,
        productSku: completed.productSku,
        productIsActive: completed.productIsActive,
        unit: normalizeUnit(completed.unit) ?? normalizeUnit(row.unit),
        stockKind: completed.stockKind,
        requestedQuantity: isFiniteNumber(row.decreasedQuantity)
          ? row.decreasedQuantity
          : undefined,
        status: "CONFIRMED",
        result: completed,
      };
    }

    if (failure && index === failure.failedIndex) {
      return {
        index: index + 1,
        transactionId: row.transactionId,
        productId: row.productId,
        productName: row.productName || row.productId,
        unit: normalizeUnit(row.unit),
        requestedQuantity: isFiniteNumber(row.decreasedQuantity)
          ? row.decreasedQuantity
          : undefined,
        status: failure.status,
        errorMessage: failure.message,
      };
    }

    return {
      index: index + 1,
      transactionId: row.transactionId,
      productId: row.productId,
      productName: row.productName || row.productId,
      unit: normalizeUnit(row.unit),
      requestedQuantity: isFiniteNumber(row.decreasedQuantity)
        ? row.decreasedQuantity
        : undefined,
      status: "NOT_EXECUTED",
    };
  });

  const groupMap = new Map<string, RestoreProductGroupSummary>();
  const agentCounts = new Map<RestoreAgentStatus, number>();

  for (const item of items) {
    if (item.status !== "CONFIRMED" || !item.result) continue;
    const res = item.result;
    const unit = normalizeUnit(res.unit);
    const kindKey = res.stockKind ?? "UNKNOWN";
    const key = `${res.productId}::${kindKey}::${unit ?? ""}`;

    const qty = isFiniteNumber(res.decreasedQuantity)
      ? res.decreasedQuantity
      : null;
    const stockAfter = isFiniteNumber(res.restoredStock)
      ? res.restoredStock
      : null;

    const existing = groupMap.get(key);
    if (!existing) {
      groupMap.set(key, {
        key,
        productId: res.productId,
        productName: item.productName,
        productSku: res.productSku,
        productIsActive: res.productIsActive,
        stockKind: res.stockKind,
        unit,
        confirmedCount: 1,
        totalRestoredQuantity: qty,
        latestRestoredStock: stockAfter,
      });
    } else {
      existing.confirmedCount += 1;
      if (existing.totalRestoredQuantity !== null && qty !== null) {
        existing.totalRestoredQuantity += qty;
      } else {
        existing.totalRestoredQuantity = null;
      }
      if (stockAfter !== null) {
        existing.latestRestoredStock = stockAfter;
      }
      if (res.productIsActive !== undefined) {
        existing.productIsActive = res.productIsActive;
      }
      if (res.productSku) {
        existing.productSku = res.productSku;
      }
    }

    const evalStatus = res.agentEvaluation?.status;
    if (evalStatus && evalStatus in AGENT_STATUS_META) {
      agentCounts.set(evalStatus, (agentCounts.get(evalStatus) ?? 0) + 1);
    }
  }

  const agentSummaries: RestoreAgentSummaryEntry[] = AGENT_STATUS_ORDER.flatMap(
    (status) => {
      const count = agentCounts.get(status);
      if (!count) return [];
      const meta = AGENT_STATUS_META[status];
      return [
        {
          status,
          count,
          text: meta.summaryText(count),
          tone: meta.tone,
        },
      ];
    },
  );

  const confirmedCount = items.filter((i) => i.status === "CONFIRMED").length;
  const confirmedFailedCount = items.filter(
    (i) => i.status === "CONFIRMED_FAILED",
  ).length;
  const unconfirmedCount = items.filter(
    (i) => i.status === "UNCONFIRMED",
  ).length;
  const notExecutedCount = items.filter(
    (i) => i.status === "NOT_EXECUTED",
  ).length;

  return {
    totalRequested: requestedRows.length,
    confirmedCount,
    confirmedFailedCount,
    unconfirmedCount,
    notExecutedCount,
    items,
    productGroups: [...groupMap.values()],
    agentSummaries,
    stoppedErrorMessage: failure?.message,
    reloadErrorMessage,
  };
}
