import React, { useEffect } from "react";
import { BrowserRouter, Routes, Route, Navigate, useLocation } from "react-router-dom";
import { CustomerLayout } from "../layouts/CustomerLayout";
import { AdminLayout } from "../layouts/AdminLayout";
import { ProtectedRoute } from "./ProtectedRoute";
import { AdminRoute } from "./AdminRoute";
import { AdminOnlyRoute } from "./AdminOnlyRoute";
import { StaffOnlyRoute } from "./StaffOnlyRoute";

// Customer pages
import { HomePage } from "../pages/HomePage";
import { LoginPage } from "../pages/LoginPage";
import { RegisterPage } from "../pages/RegisterPage";
import { ForgotPasswordPage } from "../pages/ForgotPasswordPage";
import { ResetPasswordPage } from "../pages/ResetPasswordPage";
import { ProductListPage } from "../pages/ProductListPage";
import { ProductDetailPage } from "../pages/ProductDetailPage";
import { CartPage } from "../pages/CartPage";
import { CheckoutPage } from "../pages/CheckoutPage";
import { PaymentResultPage } from "../pages/PaymentResultPage";
import { MyOrdersPage } from "../pages/MyOrdersPage";
import { ChangePasswordPage } from "../pages/ChangePasswordPage";
import { ProfilePage } from "../pages/ProfilePage";

// Admin pages
import { AdminDashboardPage } from "../pages/admin/AdminDashboardPage";
import { AdminProductsPage } from "../pages/admin/AdminProductsPage";
import { AdminProductFormPage } from "../pages/admin/AdminProductFormPage";
import { AdminIngredientsPage } from "../pages/admin/AdminIngredientsPage";
import { AdminInventoryPage } from "../pages/admin/AdminInventoryPage";
import { AdminInventoryDetailPage } from "../pages/admin/AdminInventoryDetailPage";
import { AdminIngredientDetailPage } from "../pages/admin/AdminIngredientDetailPage";
import { AdminInventoryTransactionsPage } from "../pages/admin/AdminInventoryTransactionsPage";
import { AdminSuppliersPage } from "../pages/admin/AdminSuppliersPage";
import { AdminOrdersPage } from "../pages/admin/AdminOrdersPage";
import { AdminShipmentsPage } from "../pages/admin/AdminShipmentsPage";
import { CourierShipmentsPage } from "../pages/admin/CourierShipmentsPage";
import { AdminReviewsPage } from "../pages/admin/AdminReviewsPage";
import { AdminOrderDetailPage } from "../pages/admin/AdminOrderDetailPage";
import { AdminSimulateSalePage } from "../pages/admin/AdminSimulateSalePage";
import { AdminPurchaseRequestsPage } from "../pages/admin/AdminPurchaseRequestsPage";
import { AdminPurchaseRequestDetailPage } from "../pages/admin/AdminPurchaseRequestDetailPage";
import { AdminAgentLogsPage } from "../pages/admin/AdminAgentLogsPage";
import { AdminUsersPage } from "../pages/admin/AdminUsersPage";
import { AdminNotificationsPage } from "../pages/admin/AdminNotificationsPage";
import { AdminCategoriesPage } from "../pages/admin/AdminCategoriesPage";
import { AdminSystemSettingsPage } from "../pages/admin/AdminSystemSettingsPage";

import { AdminIngredientBatchesPage } from "../pages/admin/AdminIngredientBatchesPage";
const LegacyStocktakeRedirect = () => {
  const { search } = useLocation();
  const params = new URLSearchParams(search);
  params.set("tab", "stocktake-history");
  return <Navigate to={{ pathname: "/admin/inventory", search: params.toString() }} replace />;
};


const ScrollToTop: React.FC = () => {
  const { pathname } = useLocation();

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);

  return null;
};

const PurchasingRedirect: React.FC = () => {
  const { search } = useLocation();
  const params = new URLSearchParams(search);
  params.set('tab', 'orders');
  return <Navigate to={'/admin/purchase-requests?' + params.toString()} replace />;
};

export const AppRoutes: React.FC = () => {
  return (
    <BrowserRouter>
      <ScrollToTop />
      <Routes>
        {/* Customer Flow (using CustomerLayout) */}
        <Route path="/" element={<CustomerLayout />}>
          <Route index element={<HomePage />} />
          <Route path="login" element={<LoginPage />} />
          <Route path="register" element={<RegisterPage />} />
          <Route path="forgot-password" element={<ForgotPasswordPage />} />
          <Route path="reset-password" element={<ResetPasswordPage />} />
          <Route path="products" element={<ProductListPage />} />
          <Route path="products/:id" element={<ProductDetailPage />} />
          <Route path="cart" element={<CartPage />} />
          
          {/* Protected Customer Routes */}
          <Route
            path="checkout"
            element={
              <ProtectedRoute>
                <CheckoutPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="payment/result"
            element={
              <ProtectedRoute>
                <PaymentResultPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="my-orders"
            element={
              <ProtectedRoute>
                <MyOrdersPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="change-password"
            element={
              <ProtectedRoute>
                <ChangePasswordPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="profile"
            element={
              <ProtectedRoute>
                <ProfilePage />
              </ProtectedRoute>
            }
          />
        </Route>

        {/* Admin Flow (using AdminLayout wrapped in AdminRoute) */}
        <Route
          path="/admin"
          element={
            <AdminRoute>
              <AdminLayout />
            </AdminRoute>
          }
        >
          {/* Redirect /admin to /admin/dashboard */}
          <Route index element={<Navigate to="/admin/dashboard" replace />} />
          <Route path="dashboard" element={<AdminDashboardPage />} />
          <Route path="products" element={<AdminProductsPage />} />
          <Route path="recipes" element={<AdminProductsPage view="recipes" />} />
          <Route path="products/create" element={<AdminOnlyRoute><AdminProductFormPage /></AdminOnlyRoute>} />
          <Route path="products/:id/edit" element={<AdminOnlyRoute><AdminProductFormPage /></AdminOnlyRoute>} />
          <Route path="ingredients" element={<AdminIngredientsPage />} />
          <Route path="ingredients/:id" element={<AdminIngredientDetailPage />} />
          <Route path="stocktakes" element={<LegacyStocktakeRedirect />} />

          <Route
            path="ingredient-batches"
            element={<AdminIngredientBatchesPage />}
          />

          <Route path="categories" element={<AdminCategoriesPage />} />
          <Route path="inventory" element={<AdminInventoryPage />} />
          <Route path="inventory/transactions" element={<AdminInventoryTransactionsPage />} />
          <Route path="inventory/:inventoryId" element={<AdminInventoryDetailPage />} />
          <Route path="suppliers" element={<AdminOnlyRoute><AdminSuppliersPage /></AdminOnlyRoute>} />
          <Route path="orders" element={<AdminOrdersPage />} />
          <Route path="orders/:id" element={<AdminOrderDetailPage />} />
          <Route path="shipments" element={<AdminOnlyRoute><AdminShipmentsPage /></AdminOnlyRoute>} />
          <Route path="my-shipments" element={<StaffOnlyRoute><CourierShipmentsPage /></StaffOnlyRoute>} />
          <Route path="reviews" element={<AdminReviewsPage />} />
          <Route path="simulate-sale" element={<AdminOnlyRoute><AdminSimulateSalePage /></AdminOnlyRoute>} />
          <Route path="purchase-requests" element={<AdminPurchaseRequestsPage />} />
          <Route path="purchase-requests/:id" element={<AdminPurchaseRequestDetailPage />} />
          <Route path="purchasing" element={<PurchasingRedirect />} />
          <Route path="agent-logs" element={<AdminAgentLogsPage />} />
          <Route path="agent" element={<Navigate to="/admin/agent-logs" replace />} />
          <Route path="agent/*" element={<Navigate to="/admin/agent-logs" replace />} />
          <Route path="users" element={<AdminOnlyRoute><AdminUsersPage /></AdminOnlyRoute>} />
          <Route path="change-password" element={<ChangePasswordPage />} />
          <Route path="system-settings" element={<AdminOnlyRoute><AdminSystemSettingsPage /></AdminOnlyRoute>} />
          <Route path="notifications" element={<AdminNotificationsPage />} />
        </Route>

        {/* Fallback route */}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
};
