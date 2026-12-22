import { apiClient, unwrapApiField, unwrapApiList } from "./client";
import type { User } from "../types/auth.types";

export type UserMutationPayload = {
  name?: string;
  email?: string;
  phone?: string | null;
  role?: "ADMIN" | "STAFF" | "CUSTOMER";
  isActive?: boolean;
  password?: string;
};

export const usersApi = {
  // Lấy toàn bộ danh sách users từ DB
  getUsers: async (): Promise<User[]> => {
    const response = await apiClient.get("/users");
    return unwrapApiList<User>(response.data, "users");
  },

  // Tạo user mới (Admin tạo tài khoản cho nhân viên / khách)
  createUser: async (payload: UserMutationPayload): Promise<User> => {
    const response = await apiClient.post("/users", payload);
    return unwrapApiField<User>(response.data, "user");
  },

  // Cập nhật thông tin user (Admin sửa)
  updateUser: async (id: string, payload: UserMutationPayload): Promise<User> => {
    const response = await apiClient.put(`/users/${id}`, payload);
    return unwrapApiField<User>(response.data, "user");
  },

  // Xóa user
  deleteUser: async (id: string): Promise<void> => {
    await apiClient.delete(`/users/${id}`);
  },

  // Khách hàng tự cập nhật profile của mình
  updateProfile: async (payload: { name?: string; phone?: string }): Promise<User> => {
    const response = await apiClient.patch("/auth/profile", payload);
    return unwrapApiField<User>(response.data, "user");
  },
};
