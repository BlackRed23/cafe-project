import React, { useState } from "react";
import { Search, ChevronLeft, ChevronRight } from "lucide-react";

interface Column<T> {
  header: string;
  render: (item: T) => React.ReactNode;
  className?: string;
}

interface DataTableProps<T> {
  columns: Column<T>[];
  data: T[];
  searchPlaceholder?: string;
  searchValue?: string;
  onSearchChange?: (val: string) => void;
  isLoading?: boolean;
  pageSize?: number;
  caption?: string;
  isRowExpanded?: (item: T) => boolean;
  renderExpandedRow?: (item: T) => React.ReactNode;
}

export function DataTable<T extends { id: string | number }>({
  columns,
  data,
  searchPlaceholder = "Tìm kiếm...",
  searchValue,
  onSearchChange,
  isLoading = false,
  pageSize = 6, // 6 items per page by default
  caption = "Danh sách dữ liệu",
  isRowExpanded,
  renderExpandedRow,
}: DataTableProps<T>) {
  const [currentPage, setCurrentPage] = useState(1);
  const [previousInputs, setPreviousInputs] = useState({ searchValue, dataLength: data.length });

  if (previousInputs.searchValue !== searchValue || previousInputs.dataLength !== data.length) {
    setPreviousInputs({ searchValue, dataLength: data.length });
    setCurrentPage(1);
  }

  const totalItems = data.length;
  const totalPages = Math.ceil(totalItems / pageSize);
  const startIndex = (currentPage - 1) * pageSize;
  const endIndex = Math.min(startIndex + pageSize, totalItems);
  const paginatedData = data.slice(startIndex, endIndex);

  const getPageNumbers = () => {
    const pages: (number | string)[] = [];
    if (totalPages <= 7) {
      for (let i = 1; i <= totalPages; i++) {
        pages.push(i);
      }
      return pages;
    }

    pages.push(1);
    if (currentPage > 3) pages.push("...");

    let start = Math.max(2, currentPage - 1);
    let end = Math.min(totalPages - 1, currentPage + 1);

    if (currentPage <= 3) {
      end = 4;
    }
    if (currentPage >= totalPages - 2) {
      start = totalPages - 3;
    }

    for (let i = start; i <= end; i++) {
      pages.push(i);
    }

    if (currentPage < totalPages - 2) pages.push("...");
    pages.push(totalPages);

    return pages;
  };

  return (
    <div className="ds-table rounded-lg border border-slate-200 bg-white overflow-hidden flex flex-col" aria-busy={isLoading}>
      {/* Table search toolbar */}
      {onSearchChange !== undefined && (
        <div className="p-4 border-b border-slate-100 flex items-center justify-between">
          <div className="relative max-w-xs w-full">
            <span className="absolute inset-y-0 left-0 flex items-center pl-3.5 text-slate-400">
              <Search size={18} />
            </span>
            <input
              type="text"
              aria-label={searchPlaceholder}
              placeholder={searchPlaceholder}
              value={searchValue || ""}
              onChange={(e) => onSearchChange(e.target.value)}
              className="w-full rounded-xl border border-slate-200 py-2.5 pl-10 pr-4 text-[15px] outline-none transition focus:border-amber-700 focus:ring-2 focus:ring-amber-50"
            />
          </div>
        </div>
      )}

      {/* Table wrapper */}
      <div className="max-w-full overflow-x-auto flex-1" role="region" aria-label={caption} tabIndex={0}>
        <table className="w-full table-auto">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr className="bg-slate-50 text-left border-b border-slate-100 dark:bg-meta-4">
              {columns.map((col, idx) => (
                <th
                  scope="col"
                  key={idx}
                  className={`py-4 px-6 font-bold text-sm uppercase text-slate-500 tracking-wide ${
                    col.className || ""
                  }`}
                >
                  {col.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-150">
            {isLoading ? (
              <tr>
                <td colSpan={columns.length} className="text-center py-14 text-slate-400 font-medium text-[15px]">
                  Đang tải danh sách...
                </td>
              </tr>
            ) : paginatedData.length === 0 ? (
              <tr>
                <td colSpan={columns.length} className="text-center py-14 text-slate-400 font-medium text-[15px]">
                  Không tìm thấy kết quả nào.
                </td>
              </tr>
            ) : (
              paginatedData.map((item) => (
                <React.Fragment key={item.id}>
                <tr
                  className="hover:bg-slate-50/50 dark:hover:bg-meta-4/30 transition-colors"
                >
                  {columns.map((col, colIdx) => (
                    <td
                      key={colIdx}
                      className={`py-4 px-6 text-[14.5px] text-slate-700 ${
                        col.className || ""
                      }`}
                    >
                      {col.render(item)}
                    </td>
                  ))}
                </tr>
                {renderExpandedRow && isRowExpanded?.(item) && (
                  <tr>
                    <td colSpan={columns.length}>{renderExpandedRow(item)}</td>
                  </tr>
                )}
                </React.Fragment>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination Footer */}
      {!isLoading && totalItems > 0 && (
        <div className="px-6 py-4 border-t border-slate-100 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between bg-slate-50/30 overflow-hidden">
          <div role="status" className="text-sm text-slate-600">
            Hiển thị từ <span className="font-semibold text-slate-800">{totalItems === 0 ? 0 : startIndex + 1}</span> đến{" "}
            <span className="font-semibold text-slate-800">{endIndex}</span> trong tổng số{" "}
            <span className="font-semibold text-slate-800">{totalItems}</span> kết quả
          </div>

          {totalPages > 1 && (
            <div className="flex items-center gap-1.5">
              {/* Previous page button */}
              <button
                onClick={() => setCurrentPage((prev) => Math.max(prev - 1, 1))}
                disabled={currentPage === 1}
                className="p-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 disabled:opacity-40 disabled:hover:bg-white disabled:cursor-not-allowed transition-colors"
                title="Trang trước"
              >
                <ChevronLeft size={16} />
              </button>

              {/* Page numbers */}
              <div className="flex items-center gap-1 flex-wrap justify-center">
                {getPageNumbers().map((page, index) => {
                  const isCurrent = page === currentPage;
                  if (page === "...") {
                    return (
                      <span key={`dots-${index}`} className="px-1 text-slate-400">
                        ...
                      </span>
                    );
                  }
                  return (
                    <button
                      type="button"
                      aria-label={`Trang ${page}`}
                      aria-current={isCurrent ? 'page' : undefined}
                      key={page}
                      onClick={() => setCurrentPage(page as number)}
                      className={`min-w-8 h-8 px-2 rounded-lg text-[14px] font-semibold transition-all ${
                        isCurrent
                          ? "bg-amber-800 text-white shadow-sm"
                          : "border border-slate-200 bg-white hover:bg-slate-50 text-slate-600"
                      }`}
                    >
                      {page}
                    </button>
                  );
                })}
              </div>

              {/* Next page button */}
              <button
                onClick={() => setCurrentPage((prev) => Math.min(prev + 1, totalPages))}
                disabled={currentPage === totalPages}
                className="p-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 disabled:opacity-40 disabled:hover:bg-white disabled:cursor-not-allowed transition-colors"
                title="Trang tiếp"
              >
                <ChevronRight size={16} />
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
