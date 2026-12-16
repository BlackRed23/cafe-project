import React from 'react';
import { ToastProvider } from '../../src/contexts/ToastContext';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { MockLogin, MockWorkspace, MockLayout } from './mock/MockWorkspace';
import { AuthProvider } from './contexts/AuthProvider';
import { AdminRoute } from '../../src/routes/AdminRoute';
import { AdminOnlyRoute } from '../../src/routes/AdminOnlyRoute';
const AdminProductsPage = () => <MockWorkspace area="menu" />;
const AdminProductFormPage = () => <MockWorkspace area="menu" />;
function MockRoutes() {
  return <BrowserRouter><Routes>
    <Route path="/login" element={<MockLogin />} />
    <Route path="/admin" element={<AdminRoute><MockLayout /></AdminRoute>}>
      <Route index element={<Navigate to="/admin/dashboard" replace />} />
      <Route path="dashboard" element={<MockWorkspace key="dashboard" area="inventory" />} />
      <Route path="products" element={<AdminProductsPage />} />
      <Route path="products/create" element={<AdminOnlyRoute><AdminProductFormPage /></AdminOnlyRoute>} />
      <Route path="products/:id/edit" element={<AdminOnlyRoute><AdminProductFormPage /></AdminOnlyRoute>} />
      <Route path="inventory" element={<MockWorkspace key="inventory" area="inventory" />} />
      <Route path="inventory/transactions" element={<MockWorkspace key="inventory/transactions" area="inventory" />} />
      <Route path="inventory/:inventoryId" element={<MockWorkspace key="inventory/:inventoryId" area="inventory" />} />
      <Route path="orders" element={<MockWorkspace key="orders" area="orders" />} />
      <Route path="orders/:id" element={<MockWorkspace key="orders/:id" area="orders" />} />
      <Route path="purchase-requests" element={<MockWorkspace key="purchase-requests" area="purchases" />} />
      <Route path="purchase-requests/:id" element={<MockWorkspace key="purchase-requests/:id" area="purchases" />} />
      <Route path="agent-logs" element={<MockWorkspace key="agent-logs" area="agent" />} />
      <Route path="stock-counts" element={<MockWorkspace key="counts" area="counts" />} />
      <Route path="payments" element={<MockWorkspace key="payments" area="payments" />} />
      <Route path="*" element={<p role="alert">This page has no mock workflow. Use business navigation above.</p>} />
    </Route>
    <Route path="/products" element={<p role="alert">Unauthorized: customer fixture has no mock business permissions. <a href="/login">Sign in</a></p>} />
    <Route path="*" element={<Navigate to="/admin/dashboard" replace />} />
  </Routes></BrowserRouter>;
}

createRoot(document.getElementById('root')!).render(<AuthProvider><ToastProvider><MockRoutes /></ToastProvider></AuthProvider>);
