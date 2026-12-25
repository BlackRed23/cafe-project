import { schedulePageLoad } from "../../utils/schedulePageLoad";
import React, { useState, useEffect, useRef } from "react";
import { Plus, Search, Edit2, Trash2, LayoutGrid, Coffee, Package, Info, AlertCircle, CheckCircle } from "lucide-react";
import { categoriesApi } from "../../api/categories.api";
import type { Category } from "../../types/category.types";
import { Button } from "../../components/common/Button";
import { Input } from "../../components/common/Input";
import { Loading } from "../../components/common/Loading";
import { getErrorMessage } from "../../api/client";
import { useAuth } from "../../contexts/AuthContext";

const normalizeCategorySearch = (value: string): string =>
  value
    .normalize("NFC")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d");

const getCategoryIcon = (name: string) => {
  const normalized = normalizeCategorySearch(name);
  if (normalized.includes("pha che") || normalized.includes("nuoc") || normalized.includes("tra")) {
    return <Coffee size={18} />;
  }
  if (
    normalized.includes("goi") ||
    normalized.includes("dong goi") ||
    normalized.includes("hat") ||
    normalized.includes("bot")
  ) {
    return <Package size={18} />;
  }
  return <LayoutGrid size={18} />;
};

const hasReferences = (category: Category) =>
  (category.productCount ?? 0) > 0 || !!category.products?.length || (category.ingredientCount ?? 0) > 0;

export const AdminCategoriesPage: React.FC = () => {
  const { isStaff } = useAuth();
  const [categories, setCategories] = useState<Category[]>([]);
  const [search, setSearch] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Modal states
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingCategory, setEditingCategory] = useState<Category | null>(null);

  // Form states
  const [formData, setFormData] = useState({
    name: "",
    description: "",
  });
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Delete modal states
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [categoryToDelete, setCategoryToDelete] = useState<string | null>(null);

  const mutationPending = useRef(false);
  const toastTimer = useRef<number | undefined>(undefined);
  const [toast, setToast] = useState<{ message: string; type: "success" | "error" | "info" } | null>(null);
  const showToast = (message: string, type: "success" | "error" | "info" = "info") => {
    window.clearTimeout(toastTimer.current);
    setToast({ message, type });
    toastTimer.current = window.setTimeout(() => setToast(null), 4000);
  };

  const fetchCategories = async () => {
    try {
      setIsLoading(true);
      setError(null);
      const data = await categoriesApi.getCategories({ kind: "PRODUCT" });
      setCategories(data);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    const cancel = schedulePageLoad(fetchCategories);
    return () => {
      cancel();
      window.clearTimeout(toastTimer.current);
    };
  }, []);

  const handleOpenModal = (category?: Category) => {
    if (category) {
      setEditingCategory(category);
      setFormData({
        name: category.name,
        description: category.description || "",
      });
    } else {
      setEditingCategory(null);
      setFormData({
        name: "",
        description: "",
      });
    }
    setIsModalOpen(true);
  };

  const handleCloseModal = () => {
    setIsModalOpen(false);
    setEditingCategory(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mutationPending.current) return;

    const normalizedName = formData.name.normalize("NFC").trim().replace(/\s+/g, " ");
    if (!normalizedName) {
      showToast("Tên danh mục không được để trống.", "error");
      return;
    }

    const trimmedDescription = formData.description.normalize("NFC").trim();
    const normalizedDescription = trimmedDescription === "" ? null : trimmedDescription;

    mutationPending.current = true;
    try {
      setIsSubmitting(true);
      if (editingCategory) {
        await categoriesApi.updateCategory(editingCategory.id, {
          name: normalizedName,
          description: normalizedDescription,
        });
        showToast("Cập nhật danh mục thành công.", "success");
      } else {
        await categoriesApi.createCategory({
          name: normalizedName,
          kind: "PRODUCT",
          description: normalizedDescription,
        });
        showToast("Đã thêm danh mục mới thành công.", "success");
      }
      handleCloseModal();
      fetchCategories();
    } catch (err) {
      showToast(getErrorMessage(err), "error");
    } finally {
      mutationPending.current = false;
      setIsSubmitting(false);
    }
  };

  const handleOpenDeleteModal = (id: string) => {
    setCategoryToDelete(id);
    setIsDeleteModalOpen(true);
  };

  const handleCloseDeleteModal = () => {
    setIsDeleteModalOpen(false);
    setCategoryToDelete(null);
  };

  const handleDelete = async () => {
    if (!categoryToDelete || mutationPending.current) return;
    mutationPending.current = true;
    try {
      setIsSubmitting(true);
      await categoriesApi.deleteCategory(categoryToDelete);
      showToast("Xoá danh mục thành công.", "success");
      handleCloseDeleteModal();
      fetchCategories();
    } catch (err) {
      showToast(getErrorMessage(err), "error");
    } finally {
      mutationPending.current = false;
      setIsSubmitting(false);
    }
  };

  const normalizedSearch = normalizeCategorySearch(search);
  const filteredCategories = normalizedSearch
    ? categories.filter((c) => normalizeCategorySearch(c.name).includes(normalizedSearch))
    : categories;

  if (isLoading) return <Loading message="Đang tải danh sách danh mục..." />;
  if (error) return (
    <div role="alert" className="p-4 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl text-sm flex items-center gap-2">
      <AlertCircle size={18} />
      {error}
      <button className="font-semibold underline" onClick={fetchCategories}>Tải lại</button>
    </div>
  );

  return (
    <>
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-800">Danh mục sản phẩm</h1>
            <p className="text-sm text-slate-500 mt-1">Quản lý phân loại các sản phẩm trong hệ thống</p>
          </div>
          {!isStaff && (
            <Button onClick={() => handleOpenModal()} className="flex items-center gap-2 px-4 py-2 bg-amber-800 hover:bg-amber-900 text-white rounded-xl shadow-sm">
              <Plus size={18} /> Thêm danh mục
            </Button>
          )}
        </div>

        {/* Toolbar */}
        <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-sm flex flex-col sm:flex-row gap-4 items-center">
          <div className="relative flex-1">
            <Search size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              placeholder="Tìm kiếm danh mục..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-10 pr-4 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-amber-800/20 focus:border-amber-800 transition-all"
            />
          </div>
          <div className="flex items-center gap-2">
            <LayoutGrid size={16} className="text-amber-800" />
            <span className="text-sm font-semibold text-slate-600">
              {categories.length} danh mục
            </span>
          </div>
        </div>

        {/* Table */}
        <div className="bg-white border border-slate-200/80 rounded-2xl shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm whitespace-nowrap">
              <thead className="bg-slate-50 border-b border-slate-100 text-slate-600 font-medium">
                <tr>
                  <th className="px-6 py-4">Tên danh mục</th>
                  <th className="px-6 py-4">Mô tả</th>
                  <th className="px-6 py-4">Sản phẩm thuộc danh mục</th>
                  {!isStaff && <th className="px-6 py-4 text-right">Thao tác</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredCategories.length > 0 ? (
                  filteredCategories.map((cat) => (
                      <tr key={cat.id} className="hover:bg-white/[0.04] transition-colors">
                        <td className="px-6 py-4">
                          <div className="flex items-center gap-3">
                              <div className="w-10 h-10 rounded-full bg-amber-500/15 border border-amber-500/25 text-amber-400 flex items-center justify-center flex-shrink-0">
                                {getCategoryIcon(cat.name)}
                              </div>
                              <span className="font-semibold text-slate-800">{cat.name}</span>
                            </div>
                        </td>
                        <td className="px-6 py-4 text-slate-600 whitespace-normal min-w-[200px]">
                          {cat.description || <span className="text-slate-400 italic">Không có mô tả</span>}
                        </td>
                        <td className="px-6 py-4 min-w-[250px]">
                          {!cat.products || cat.products.length === 0 ? (
                            <span className="text-slate-400 italic text-sm">Chưa có sản phẩm</span>
                          ) : (
                            <div className="flex flex-col gap-1.5">
                                <span className="text-xs font-semibold text-amber-300 bg-amber-500/15 border border-amber-500/20 px-2 py-0.5 rounded-md w-fit">
                                  {cat.productCount} sản phẩm
                                </span>
                                <div className="flex flex-wrap gap-1.5 mt-0.5">
                                  {cat.products.map(p => (
                                    <span key={p.id} className="text-xs text-slate-600 bg-slate-100 border border-slate-200 px-2 py-1 rounded-md truncate max-w-[150px]" title={p.name}>
                                      {p.name}
                                    </span>
                                  ))}
                                  {(cat.productCount || 0) > cat.products.length && (
                                    <span className="text-xs text-slate-500 bg-slate-50 border border-slate-200 px-2 py-1 rounded-md">
                                      +{(cat.productCount || 0) - cat.products.length} khác
                                    </span>
                                  )}
                                </div>
                            </div>
                          )}
                        </td>
                        {!isStaff && (
                          <td className="px-6 py-4 text-right">
                              <div className="flex flex-col items-end gap-1">
                                <div className="flex items-center justify-end gap-2">
                                  <button
                                    onClick={() => handleOpenModal(cat)}
                                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-400 border border-white/10 rounded-lg hover:text-amber-300 hover:bg-white/[0.06] hover:border-white/20 transition-colors"
                                    title="Chỉnh sửa"
                                  >
                                    <Edit2 size={14} />
                                    Sửa
                                  </button>
                                  <button
                                    onClick={() => handleOpenDeleteModal(cat.id)}
                                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-400 border border-white/10 rounded-lg transition-colors disabled:cursor-not-allowed disabled:opacity-40 enabled:hover:text-rose-400 enabled:hover:bg-rose-500/10 enabled:hover:border-rose-500/30"
                                    disabled={hasReferences(cat)}
                                    title={hasReferences(cat) ? "Danh mục đang được sử dụng" : "Xóa"}
                                  >
                                    <Trash2 size={14} />
                                    Xóa
                                  </button>
                                </div>
                                {hasReferences(cat) && <span className="text-xs text-slate-500">Đang được sử dụng</span>}
                              </div>
                          </td>
                        )}
                      </tr>
                      ))
                      ) : (
                      <tr>
                        <td colSpan={isStaff ? 3 : 4} className="px-6 py-8 text-center text-slate-500">
                          Không tìm thấy danh mục nào
                        </td>
                      </tr>
              )}
                    </tbody>
          </table>
          </div>
        </div>

        {/* Create/Edit Modal */}
        {isModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm">
            <div className="bg-white rounded-2xl shadow-xl w-full max-w-md overflow-hidden animate-in fade-in zoom-in-95 duration-200">
              <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/50">
                <h3 className="text-lg font-bold text-slate-800">
                  {editingCategory ? "Cập nhật danh mục" : "Thêm danh mục mới"}
                </h3>
              </div>

              <form onSubmit={handleSubmit} className="p-6 space-y-4">
                <Input
                  label="Tên danh mục"
                  placeholder="Ví dụ: Cà phê đóng chai"
                  maxLength={255}
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                />

                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">
                    Mô tả
                  </label>
                  <textarea
                    rows={3}
                    maxLength={1000}
                    placeholder="Nhập mô tả cho danh mục này..."
                    value={formData.description}
                    onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                    className="block w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm transition-colors duration-200 outline-none focus:ring-2 focus:ring-amber-700/20 focus:border-amber-700 placeholder-slate-400 text-slate-900 resize-none"
                  />
                </div>

                <div className="pt-4 flex gap-3">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={handleCloseModal}
                    className="flex-1 border-slate-200 text-slate-600 hover:bg-slate-50"
                    disabled={isSubmitting}
                  >
                    Hủy
                  </Button>
                  <Button
                    type="submit"
                    disabled={isSubmitting || !formData.name.trim()}
                    className="flex-1 bg-amber-800 hover:bg-amber-900 text-white border-none"
                  >
                    {isSubmitting ? "Đang lưu..." : (editingCategory ? "Cập nhật" : "Thêm mới")}
                  </Button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* Delete Confirmation Modal */}
        {isDeleteModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm">
            <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm p-6 animate-in fade-in zoom-in-95 duration-200">
              <div className="w-12 h-12 rounded-full bg-rose-100 text-rose-600 flex items-center justify-center mb-4 mx-auto">
                <Trash2 size={24} />
              </div>
              <h3 className="text-lg font-bold text-slate-800 text-center mb-2">Xóa danh mục này?</h3>
              <p className="text-sm text-slate-500 text-center mb-4">
                Lưu ý: Nếu danh mục còn sản phẩm, hệ thống sẽ không cho phép xoá.
              </p>

              <div className="flex gap-3">
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleCloseDeleteModal}
                  className="flex-1"
                  disabled={isSubmitting}
                >
                  Hủy
                </Button>
                <Button
                  type="button"
                  onClick={handleDelete}
                  disabled={isSubmitting}
                  className="flex-1 bg-rose-600 hover:bg-rose-700 text-white border-none"
                >
                  {isSubmitting ? "Đang xóa..." : "Xóa ngay"}
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Toast Notification Container */}
      {toast && (
        <div
          className={`fixed top-4 right-4 z-[9999] px-4 py-3 rounded-xl border shadow-lg flex items-start gap-2.5 max-w-sm animate-in slide-in-from-right-8 duration-300 ${toast.type === "error"
              ? "bg-rose-50 border-rose-300 text-rose-900"
              : toast.type === "success"
                ? "bg-emerald-50 border-emerald-300 text-emerald-900"
                : "bg-sky-50 border-sky-300 text-sky-900"
            }`}
        >
          <div
            className={`mt-0.5 ${toast.type === "error"
                ? "text-rose-600"
                : toast.type === "success"
                  ? "text-emerald-600"
                  : "text-sky-600"
              }`}
          >
            {toast.type === "error" ? <AlertCircle size={18} /> : toast.type === "success" ? <CheckCircle size={18} /> : <Info size={18} />}
          </div>
          <span className="flex-1 text-sm font-medium leading-snug">{toast.message}</span>
        </div>
      )}
    </>
  );
};
