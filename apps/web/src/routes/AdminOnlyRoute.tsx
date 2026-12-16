import React from "react";
import { Navigate } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import { Loading } from "../components/common/Loading";
import { useToast } from "../contexts/ToastContext";
import { authMessage } from "../api/session";

interface AdminOnlyRouteProps {
  children: React.ReactNode;
}

export const AdminOnlyRoute: React.FC<AdminOnlyRouteProps> = ({ children }) => {
  const { isAuthenticated, isAdmin, loading } = useAuth();
  const toast = useToast();
  const notified = React.useRef(false);
  React.useEffect(() => {
    if (!loading && isAuthenticated && !isAdmin && !notified.current) {
      notified.current = true;
      toast.warning(authMessage.denied);
    }
  }, [isAuthenticated, isAdmin, loading, toast]);

  if (loading) {
    return <Loading message="Đang kiểm tra quyền hạn..." fullPage />;
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }

  if (!isAdmin) {
    return <Navigate to="/admin/dashboard" replace />;
  }

  return <>{children}</>;
};
