import React, { useState, useEffect } from "react";
import { inventoryApi } from "../../api/inventory.api";
import type { InventoryTransaction } from "../../types/inventory.types";
import { formatDate } from "../../utils/formatDate";
import { Loading } from "../../components/common/Loading";
import { EmptyState } from "../../components/common/EmptyState";
import { DataTable } from "../../components/admin/DataTable";
import { Modal } from "../../components/common/Modal";
import { Button } from "../../components/common/Button";
import { ChevronDown, Eye, User as UserIcon } from "lucide-react";

type DisplayTransaction = InventoryTransaction & { groupedEntries?: InventoryTransaction[] };

const getIngredientMovementTitle = (type: string): string => {
  if (type === "RESERVE") return "Nguyên liệu được giữ chỗ cho đơn hàng";
  if (type === "RELEASE") return "Nguyên liệu đã hoàn trả giữ chỗ";
  if (type === "SIMULATE_SALE") return "Nguyên liệu đã trừ trong mô phỏng";
  return "Nguyên liệu thực tế đã trừ khi pha chế";
};

const groupTransactionsBySale = (rows: InventoryTransaction[]): DisplayTransaction[] => {
  const result: DisplayTransaction[] = [];
  const seen = new Map<string, DisplayTransaction>();
  for (const row of rows) {
    const orderGroup = row.itemType === "INGREDIENT" &&
      ["DEDUCT", "CONSUME", "RESERVE", "RELEASE"].includes(row.type) &&
      row.referenceType === "Order" && Boolean(row.orderItemId);
    const simulated = row.itemType === "INGREDIENT" &&
      row.type === "SIMULATE_SALE" && row.referenceType === "SimulateSaleRecipe" &&
      Boolean(row.referenceId && row.saleProductId);
    if (!row.saleProductName || (!orderGroup && !simulated)) {
      result.push(row);
      continue;
    }
    const key = orderGroup ? "order:" + row.type + ":" + row.orderItemId : "simulation:" + row.referenceId + ":" + row.saleProductId;
    const previous = seen.get(key);
    if (previous?.groupedEntries) {
      previous.groupedEntries.push(row);
    } else {
      const grouped: DisplayTransaction = {
        ...row,
        id: "group:" + key,
        productName: row.saleProductName,
        productSku: "",
        groupedEntries: [row],
      };
      seen.set(key, grouped);
      result.push(grouped);
    }
  }
  return result;
};
export const AdminInventoryTransactionsPage: React.FC = () => <LegacyAdminInventoryTransactionsPage />;

const LegacyAdminInventoryTransactionsPage: React.FC = () => {
  const [transactions, setTransactions] = useState<InventoryTransaction[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [txTypeFilter, setTxTypeFilter] = useState<string>("ALL");
  const [selectedTx, setSelectedTx] = useState<DisplayTransaction | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);

  useEffect(() => {
    const fetchTransactions = async () => {
      try {
        setIsLoading(true);
        const data = await inventoryApi.getInventoryTransactions();
        // Sort transactions by newest first
        const sorted = data.sort((a, b) => {
          const t1 = a.createdAt || a.created_at || "";
          const t2 = b.createdAt || b.created_at || "";
          return new Date(t2).getTime() - new Date(t1).getTime();
        });
        setTransactions(sorted);
      } catch {
        setError("Không thể tải lịch sử giao dịch kho.");
      } finally {
        setIsLoading(false);
      }
    };
    fetchTransactions();
  }, []);

  const getTypeBadgeColor = (type: string) => {
    const map: Record<string, string> = {
      IMPORT: "bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/20 dark:text-emerald-450",
      DEDUCT: "bg-indigo-50 text-indigo-800 border-indigo-200 dark:bg-indigo-950/20 dark:text-indigo-400",
      CONSUME: "bg-indigo-50 text-indigo-800 border-indigo-200 dark:bg-indigo-950/20 dark:text-indigo-400",
      ORDER: "bg-blue-50 text-blue-800 border-blue-200 dark:bg-blue-950/20 dark:text-blue-450",
      RESERVE: "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/20 dark:text-amber-450",
      RELEASE: "bg-teal-50 text-teal-800 border-teal-200 dark:bg-teal-950/20 dark:text-teal-450",
      WASTE: "bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/20 dark:text-rose-450",
      EXPIRE: "bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/20 dark:text-rose-450",
      VOID: "bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/20 dark:text-rose-450",
      SIMULATE_SALE: "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/20 dark:text-amber-450",
      RESTORE_SIMULATION: "bg-teal-50 text-teal-800 border-teal-200 dark:bg-teal-950/20 dark:text-teal-450",
      ADJUST: "bg-purple-50 text-purple-900 border-purple-200 dark:bg-purple-950/20 dark:text-purple-400",
      CANCEL: "bg-teal-50 text-teal-800 border-teal-200 dark:bg-teal-950/20 dark:text-teal-450",
      RETURN: "bg-slate-50 text-slate-800 border-slate-200 dark:bg-slate-900/20 dark:text-slate-450",
    };
    return map[type] || "bg-slate-50 text-slate-800 border-slate-200";
  };

  const getTransactionTypeLabel = (type: string) => {
    switch (type) {
      case "IMPORT":
        return "Nhập kho";
      case "DEDUCT":
      case "CONSUME":
        return "Xuất kho pha chế";
      case "RESERVE":
        return "Giữ chỗ đơn hàng";
      case "RELEASE":
      case "CANCEL_ORDER":
      case "CANCEL":
        return "Hoàn trả giữ chỗ";
      case "WASTE":
        return "Hủy / Hao hụt";
      case "EXPIRE":
        return "Hủy hàng hết hạn";
      case "VOID":
        return "Hủy giao dịch";
      case "ADJUST":
        return "Điều chỉnh kiểm kê";
      case "ORDER":
        return "Xuất bán hàng";
      case "SIMULATE_SALE":
        return "Mô phỏng bán";
      case "RESTORE_SIMULATION":
        return "Khôi phục mô phỏng";
      case "THRESHOLD_UPDATE":
        return "Cập nhật ngưỡng";
      case "PURCHASE_RECEIVE":
        return "Nhận hàng nhập";
      case "RETURN":
        return "Hoàn hàng";
      default:
        return "Hoạt động kho";
    }
  };

  if (isLoading) {
    return <Loading message="Đang tải lịch sử giao dịch..." />;
  }

  const filteredTransactions = groupTransactionsBySale(transactions).filter((tx) => {
    const q = search.trim().toLowerCase();
    const matchesSearch =
      !q ||
      (tx.groupedEntries ? tx.saleProductName || "" : tx.product?.name || tx.productName || "").toLowerCase().includes(q) ||
      (tx.productSku || "").toLowerCase().includes(q) ||
      (tx.batchCode || "").toLowerCase().includes(q) ||
      (tx.note || "").toLowerCase().includes(q) ||
      Boolean(tx.groupedEntries?.some(entry =>
        (entry.productName || "").toLowerCase().includes(q) ||
        (entry.productSku || "").toLowerCase().includes(q) ||
        (entry.batchCode || "").toLowerCase().includes(q)));
    const matchesTxType =
      txTypeFilter === "ALL" || tx.type === txTypeFilter;
    return matchesSearch && matchesTxType;
  });

  const columns = [
    {
      header: "Ngày giao dịch",
      render: (tx: InventoryTransaction) => {
        const dateStr = tx.createdAt || tx.created_at || "";
        return <span className="text-slate-500 font-light">{dateStr ? formatDate(dateStr) : "N/A"}</span>;
      },
    },
    {
      header: "Mặt hàng",
      render: (tx: DisplayTransaction) => {
        if (tx.groupedEntries) {
          return (
            <details className="group min-w-[230px]">
              <summary className="flex cursor-pointer list-none items-start gap-2 rounded-md px-1 py-1 text-[var(--admin-ink)] outline-none hover:bg-[var(--admin-soft)] focus-visible:ring-2 focus-visible:ring-[var(--admin-accent)] [&::-webkit-details-marker]:hidden">
                <ChevronDown size={16} className="mt-1 shrink-0 -rotate-90 text-[var(--admin-muted)] transition-transform group-open:rotate-0" />
                <span className="flex min-w-0 flex-col gap-1">
                  <span className="font-semibold">{tx.saleProductName}</span>
                  <span className="text-xs text-[var(--admin-muted)]">
                    {tx.saleQuantity ? (tx.type === "SIMULATE_SALE" ? "Mô phỏng: " : "Đơn: ") + tx.saleQuantity + " " + (tx.saleUnit || "phần") + " · " : ""}
                    {tx.groupedEntries.length} dòng nguyên liệu · Nhấn để xem
                  </span>
                </span>
              </summary>
              <div className="mt-2 space-y-2 border-l-2 border-[var(--admin-line)] pl-4">
                <p className="text-xs font-semibold text-[var(--admin-ink)]">{getIngredientMovementTitle(tx.type)}</p>
                {tx.groupedEntries.map(entry => (
                  <div key={entry.id} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 border-b border-[var(--admin-line)] pb-1 text-xs">
                    <span className="min-w-0 text-[var(--admin-ink)]">
                      {entry.productName || entry.product?.name || "Nguyên liệu"}
                      {entry.batchCode && <span className="block text-[var(--admin-muted)]">Lô: {entry.batchCode}</span>}
                      {(entry.createdAt || entry.created_at) && (
                        <span className="block text-[var(--admin-muted)]">Ghi nhận: {formatDate(entry.createdAt || entry.created_at || "")}</span>
                      )}
                    </span>
                    <span className="whitespace-nowrap font-semibold text-[var(--admin-ink)]">
                      {entry.quantityChange ?? entry.quantity_change ?? 0} {entry.unit || ""}
                    </span>
                  </div>
                ))}
              </div>
            </details>
          );
        }
        return (
          <div className="flex flex-col gap-0.5">
            <span className="font-semibold text-[var(--admin-ink)]">
              {tx.product?.name || tx.productName || "Không xác định"}
            </span>
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="rounded border border-[var(--admin-line)] bg-[var(--admin-soft)] px-1.5 py-0.5 font-medium text-[var(--admin-ink)]">
                {tx.itemType === "INGREDIENT" ? "Nguyên liệu pha chế" : "Sản phẩm đóng gói"}
              </span>
              {tx.productSku && <span className="font-mono text-[var(--admin-muted)]">{tx.productSku}</span>}
              {tx.batchCode && <span className="rounded border border-[var(--admin-line)] px-1.5 py-0.5 font-mono text-[var(--admin-muted)]">Lô: {tx.batchCode}</span>}
            </div>
          </div>
        );
      },
    },
    {
      header: "Loại hoạt động",
      render: (tx: InventoryTransaction) => (
        <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold border ${getTypeBadgeColor(tx.type)}`}>
          {getTransactionTypeLabel(tx.type)}
        </span>
      ),
    },
    {
      header: "Số lượng biến động",
      render: (tx: DisplayTransaction) => {
        if (tx.groupedEntries) {
          return <span className="text-xs font-semibold text-[var(--admin-muted)]">Xem chi tiết từng nguyên liệu</span>;
        }
        const qtyChange = tx.quantityChange ?? tx.quantity_change ?? 0;
        const isPositive = qtyChange > 0;
        const formattedQty = isPositive ? `+${qtyChange}` : `${qtyChange}`;
        const unitLabel = tx.unit ? ` ${tx.unit}` : "";
        return (
          <span className={`font-bold ${isPositive ? "text-emerald-600" : "text-rose-600"}`}>
            {formattedQty}
            {unitLabel && <span className="text-xs font-medium text-slate-500 ml-0.5">{unitLabel}</span>}
          </span>
        );
      },
    },
    {
      header: "Ghi chú / Tham chiếu",
      render: (tx: DisplayTransaction) => <span className="block max-w-xs truncate text-[var(--admin-muted)]">{tx.groupedEntries ? (getIngredientMovementTitle(tx.type)) : tx.note || "—"}</span>,
    },
    {
      header: "Người thực hiện",
      render: (tx: InventoryTransaction) => (
        <span className="text-slate-600 font-medium flex items-center gap-1.5">
          <UserIcon size={14} className="text-slate-400" />
          {tx.user?.name || "Hệ thống"}
        </span>
      ),
    },
    {
      header: "",
      render: (tx: InventoryTransaction) => (
        <div className="flex justify-end">
          <button
            onClick={() => {
              setSelectedTx(tx);
              setIsModalOpen(true);
            }}
            className="p-1.5 text-slate-400 hover:text-amber-800 hover:bg-amber-50 rounded-lg transition-colors"
            title="Xem chi tiết"
          >
            <Eye size={18} />
          </button>
        </div>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      {error && (
        <div className="p-4 bg-rose-50 border border-rose-200 text-rose-800 text-sm font-medium rounded-xl">
          {error}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
        <div className="flex items-center gap-2">
          <span className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-800 text-white">
            Giao dịch kho ({transactions.length})
          </span>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-xs font-medium text-slate-500">Loại giao dịch:</span>
          <select
            value={txTypeFilter}
            onChange={(e) => setTxTypeFilter(e.target.value)}
            className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 bg-white focus:outline-none focus:ring-2 focus:ring-amber-500/20"
          >
            <option value="ALL">Tất cả hoạt động</option>
              <option value="IMPORT">Nhập kho</option>
            <option value="DEDUCT">Xuất kho pha chế (FEFO)</option>
            <option value="RESERVE">Giữ chỗ đơn hàng</option>
            <option value="RELEASE">Hoàn trả giữ chỗ</option>
            <option value="ADJUST">Điều chỉnh kiểm kê</option>
            <option value="WASTE">Hủy / Hao hụt</option>
          </select>
        </div>
      </div>

      {transactions.length > 0 && (
        <p className="text-xs leading-relaxed text-[var(--admin-muted)]">
          Các biến động nguyên liệu có cùng chứng từ bán hàng được hiển thị theo sản phẩm.
          Mở mũi tên cạnh tên sản phẩm để xem từng nguyên liệu, lô và số lượng.
          Giữ chỗ, hoàn trả giữ chỗ và tiêu hao thực tế là các nghiệp vụ riêng biệt.
        </p>
      )}
      {transactions.length === 0 ? (
        <EmptyState title="Lịch sử trống" description="Chưa ghi nhận giao dịch nhập xuất kho nào." />
      ) : (
        <DataTable
          columns={columns}
          data={filteredTransactions}
          searchPlaceholder="Tìm theo tên mặt hàng, mã SKU, mã lô, ghi chú..."
          searchValue={search}
          onSearchChange={setSearch}
        />
      )}

      {isModalOpen && selectedTx && (
        <Modal
          isOpen={isModalOpen}
          onClose={() => setIsModalOpen(false)}
          title="Chi tiết giao dịch kho"
        >
          <div className="space-y-4 text-sm min-w-0 [overflow-wrap:anywhere]">
            <div className="grid grid-cols-3 gap-4 border-b border-slate-100 pb-4">
              <div className="col-span-1 text-slate-500">Mặt hàng</div>
              <div className="col-span-2 font-semibold text-slate-800">
                {selectedTx.groupedEntries ? selectedTx.saleProductName : selectedTx.product?.name || selectedTx.productName || "Không xác định"}
              </div>
            </div>
            {selectedTx.groupedEntries && (
              <div className="space-y-2 border-b border-[var(--admin-line)] pb-4">
                <p className="font-semibold text-[var(--admin-ink)]">{getIngredientMovementTitle(selectedTx.type)}</p>
                {selectedTx.groupedEntries.map(entry => (
                  <div key={entry.id} className="flex flex-wrap justify-between gap-2 text-xs text-[var(--admin-ink)]">
                    <span>{entry.productName || "Nguyên liệu"}{entry.batchCode ? " · Lô " + entry.batchCode : ""}</span>
                    <span className="font-semibold">{entry.quantityChange ?? entry.quantity_change ?? 0} {entry.unit || ""}</span>
                  </div>
                ))}
              </div>
            )}
            <div className="grid grid-cols-3 gap-4 border-b border-slate-100 pb-4">
              <div className="col-span-1 text-slate-500">Phân loại & SKU</div>
              <div className="col-span-2 min-w-0 flex flex-wrap items-center gap-2">
                <span className="px-2 py-0.5 rounded text-xs font-medium bg-amber-50 text-amber-800 border border-amber-200">
                  {selectedTx.groupedEntries ? "Sản phẩm pha chế" : selectedTx.itemType === "INGREDIENT" ? "Nguyên liệu pha chế" : "Sản phẩm đóng gói"}
                </span>
                {selectedTx.productSku && (
                  <span className="font-mono text-xs text-slate-500">{selectedTx.productSku}</span>
                )}
              </div>
            </div>
            {!selectedTx.groupedEntries && selectedTx.batchCode && (
              <div className="grid grid-cols-3 gap-4 border-b border-slate-100 pb-4">
                <div className="col-span-1 text-slate-500">Mã lô (FEFO)</div>
                <div className="col-span-2 min-w-0 font-mono text-xs font-semibold text-slate-700">
                  {selectedTx.batchCode}
                </div>
              </div>
            )}
            <div className="grid grid-cols-3 gap-4 border-b border-slate-100 pb-4">
              <div className="col-span-1 text-slate-500">Loại hoạt động</div>
              <div className="col-span-2 min-w-0">
                <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold border ${getTypeBadgeColor(selectedTx.type)}`}>
                  {getTransactionTypeLabel(selectedTx.type)}
                </span>
              </div>
            </div>
            {!selectedTx.groupedEntries && (
            <div className="grid grid-cols-3 gap-4 border-b border-slate-100 pb-4">
              <div className="col-span-1 text-slate-500">Số lượng biến động</div>
              <div className="col-span-2 font-bold">
                {(() => {
                  const qtyChange = selectedTx.quantityChange ?? selectedTx.quantity_change ?? 0;
                  const isPositive = qtyChange > 0;
                  return (
                    <span className={isPositive ? "text-emerald-600" : "text-rose-600"}>
                      {isPositive ? `+${qtyChange}` : `${qtyChange}`}
                      {selectedTx.unit ? ` ${selectedTx.unit}` : ""}
                    </span>
                  );
                })()}
              </div>
            </div>
            )}
            <div className="grid grid-cols-3 gap-4 border-b border-slate-100 pb-4">
              <div className="col-span-1 text-slate-500">Ngày giao dịch</div>
              <div className="col-span-2 font-medium text-slate-700">
                {(selectedTx.createdAt || selectedTx.created_at) ? formatDate(selectedTx.createdAt || selectedTx.created_at || "") : "N/A"}
              </div>
            </div>
            <div className="grid grid-cols-3 gap-4 border-b border-slate-100 pb-4">
              <div className="col-span-1 text-slate-500">Người thực hiện</div>
              <div className="col-span-2">
                {selectedTx.user ? (
                  <div className="flex flex-col">
                    <span className="font-semibold text-slate-800">{selectedTx.user.name}</span>
                    <span className="text-xs text-slate-500">{selectedTx.user.email}</span>
                  </div>
                ) : (
                  <span className="font-medium text-slate-500 italic">Hệ thống / Tự động theo đơn</span>
                )}
              </div>
            </div>
            <div className="grid grid-cols-3 gap-4">
              <div className="col-span-1 text-slate-500">Ghi chú</div>
              <div className="col-span-2 text-slate-700 whitespace-pre-wrap">
                {selectedTx.note || "—"}
              </div>
            </div>
          </div>
          <div className="mt-6 flex justify-end">
            <Button onClick={() => setIsModalOpen(false)}>Đóng</Button>
          </div>
        </Modal>
      )}
    </div>
  );
};
