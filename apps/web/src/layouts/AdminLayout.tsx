import "./admin.css";
import React, { useState, useEffect } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { Sidebar } from "../components/admin/Sidebar";
import { Header } from "../components/admin/Header";
import { systemSettingsApi } from "../api/systemSettings.api";

const TITLE_MAP: Record<string, string> = {
  "/admin/dashboard": "Dashboard",
  "/admin/products": "Quản lý sản phẩm",
  "/admin/recipes": "Thực đơn pha chế",
  "/admin/products/create": "Thêm sản phẩm mới",
  "/admin/ingredients": "Nguyên liệu & Giá vốn",
  "/admin/stocktakes": "Phiên kiểm kê nguyên liệu",
  "/admin/inventory": "Kho hàng",
  "/admin/inventory/transactions": "Lịch sử giao dịch kho nguyên liệu",
  "/admin/suppliers": "Nhà cung cấp nguyên liệu",
  "/admin/orders": "Quản lý đơn hàng",
  "/admin/shipments": "Điều phối giao hàng",
  "/admin/my-shipments": "Đơn giao của tôi",
  "/admin/reviews": "Quản lý đánh giá",
  "/admin/simulate-sale": "Mô phỏng bán hàng",
  "/admin/purchase-requests": "Quản lý mua hàng",
  "/admin/purchasing": "Mua hàng & đối soát chứng từ",
  "/admin/agent-logs": "Nhật ký AI Agent",
  "/admin/system-settings": "Cài đặt hệ thống",
};

function getTitle(pathname: string): string {
  if (TITLE_MAP[pathname]) return TITLE_MAP[pathname];
  if (pathname.startsWith("/admin/products/") && pathname.includes("/edit")) return "Chỉnh sửa sản phẩm";
  if (pathname.startsWith("/admin/ingredients/")) return "Chi tiết nguyên liệu & Giá vốn";
  if (pathname.startsWith("/admin/inventory/") && pathname !== "/admin/inventory/transactions") return "Chi tiết kho sản phẩm";
  if (pathname.startsWith("/admin/orders/")) return "Chi tiết đơn hàng";
  if (pathname.startsWith("/admin/purchase-requests/")) return "Chi tiết yêu cầu mua hàng";
  return "Quản trị hệ thống";
}

import { ToastProvider } from "../contexts/ToastContext";
import { useAuth } from "../contexts/AuthContext";

export const AdminLayout: React.FC = () => {
  const { user, isStaff } = useAuth();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const location = useLocation();
  const currentTitle = getTitle(location.pathname);
  const [storeName, setStoreName] = useState("Cafe Admin");

  useEffect(() => {
    let mounted = true;
    
    // Only fetch settings if the user is an admin (not staff) to prevent 403 errors
    if (!isStaff) {
      systemSettingsApi.getSetting('store.name').then(setting => {
        if (mounted && setting && setting.value) {
          setStoreName(setting.value);
        }
      }).catch(() => {
        if (mounted) setStoreName("Cafe Admin");
      });
    }

    const handleSettingsUpdated = (event: Event) => {
      const customEvent = event as CustomEvent<{ key: string; value: string }>;
      if (customEvent.detail?.key === "store.name") {
        setStoreName(customEvent.detail.value || "Cafe Admin");
      }
    };

    window.addEventListener("system-settings-updated", handleSettingsUpdated);

    return () => {
      mounted = false;
      window.removeEventListener("system-settings-updated", handleSettingsUpdated);
    };
  }, [isStaff]);

  return (
    <ToastProvider key={`${user?.role}:${user?.id}`}>
    <div className="admin-root flex h-screen overflow-hidden">
      <a className="admin-skip" href="#admin-content">Đến nội dung chính</a>
      {/* Mobile backdrop */}
      {sidebarOpen && (
        <div
          onClick={() => setSidebarOpen(false)}
          className="fixed inset-0 bg-black/60 backdrop-blur-sm z-40 lg:hidden"
        />
      )}

      {/* Dark sidebar */}
      <Sidebar sidebarOpen={sidebarOpen} setSidebarOpen={setSidebarOpen} />

      {/* Right column */}
      <div className="admin-column relative flex flex-1 flex-col overflow-y-auto overflow-x-hidden min-w-0">
        {/* Sticky header */}
        <Header
          sidebarOpen={sidebarOpen}
          setSidebarOpen={setSidebarOpen}
          title={currentTitle}
        />

        {/* Page content */}
        <main id="admin-content" className="admin-main flex-1">
          <div className="admin-content mx-auto max-w-screen-2xl">
            <Outlet />
          </div>
        </main>

        {/* Mini footer */}
        <footer className="admin-footer px-8 py-3 border-t border-slate-200 bg-white">
          <p className="text-[11px] text-slate-400 text-center">
            © {new Date().getFullYear()} {storeName} — Quản lý cửa hàng thông minh
          </p>
        </footer>
      </div>
    </div>
    </ToastProvider>
  );
};
