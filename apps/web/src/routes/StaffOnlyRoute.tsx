import React from "react";
import { Navigate } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import { Loading } from "../components/common/Loading";

interface StaffOnlyRouteProps {
  children: React.ReactNode;
}

export const StaffOnlyRoute: React.FC<StaffOnlyRouteProps> = ({ children }) => {
  const { isAuthenticated, isStaff, loading } = useAuth();

  if (loading) {
    return <Loading message="Đang kiểm tra quyền hạn..." fullPage />;
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }

  if (!isStaff) {
    return <Navigate to="/admin/shipments" replace />;
  }

  return <>{children}</>;
};
