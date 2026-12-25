import { Prisma, UserRole, prisma } from '@cafe-project/database';
import bcrypt from 'bcrypt';
import { HttpError } from '../../common/http-error';
import { retryAbortedPgTransaction } from '../../common/pg-transaction-retry';
import type { CreateUserInput, UpdateUserInput } from './user.validator';

const isPrismaError = (error: unknown, code: string): boolean =>
    error instanceof Prisma.PrismaClientKnownRequestError && error.code === code;

const userPublicSelect = {
    id: true,
    email: true,
    name: true,
    phone: true,
    role: true,
    isActive: true,
    createdAt: true,
    updatedAt: true,
} satisfies Prisma.UserSelect;

export const userService = {
    async getUsers() {
        return prisma.user.findMany({
            orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
            select: userPublicSelect,
        });
    },

    async createUser(data: CreateUserInput) {
        if (typeof data.password !== 'string' || !data.password.trim()) {
            throw new HttpError(400, 'Mật khẩu là bắt buộc.');
        }

        const existingEmail = await prisma.user.findUnique({
            where: { email: data.email },
            select: { id: true },
        });
        if (existingEmail) {
            throw new HttpError(409, 'Email đã tồn tại.');
        }

        const hashedPassword = await bcrypt.hash(data.password, 10);

        try {
            return await prisma.user.create({
                data: {
                    ...data,
                    password: hashedPassword,
                    provider: 'local',
                },
                select: userPublicSelect,
            });
        } catch (error) {
            if (isPrismaError(error, 'P2002')) {
                throw new HttpError(409, 'Email đã tồn tại.');
            }
            throw error;
        }
    },

    async updateUser(id: string, data: UpdateUserInput, currentUserId?: string) {
        const updateData: Prisma.UserUpdateInput = { ...data };
        if (data.password && typeof data.password === 'string') {
            updateData.password = await bcrypt.hash(data.password, 10);
        }

        return retryAbortedPgTransaction(() =>
            prisma.$transaction(
                async (tx) => {
                    const existing = await tx.user.findUnique({
                        where: { id },
                        select: { id: true, role: true, isActive: true },
                    });

                    if (!existing) {
                        throw new HttpError(404, 'Không tìm thấy thành viên.');
                    }

                    if (currentUserId && id === currentUserId) {
                        if ((data.role !== undefined && data.role !== existing.role) || data.isActive === false) {
                            throw new HttpError(400, 'Không thể tự thay đổi quyền hoặc tự khóa tài khoản đang đăng nhập.');
                        }
                    }

                    const demotingAdmin = data.role !== undefined && data.role !== UserRole.ADMIN;
                    const deactivatingAdmin = data.isActive === false;
                    if (existing.role === UserRole.ADMIN && existing.isActive && (demotingAdmin || deactivatingAdmin)) {
                        const otherActiveAdmins = await tx.user.count({
                            where: {
                                role: UserRole.ADMIN,
                                isActive: true,
                                id: { not: id },
                            },
                        });
                        if (otherActiveAdmins === 0) {
                            throw new HttpError(400, 'Không thể hạ quyền hoặc khóa quản trị viên (ADMIN) cuối cùng đang hoạt động.');
                        }
                    }

                    try {
                        return await tx.user.update({
                            where: { id },
                            data: updateData,
                            select: userPublicSelect,
                        });
                    } catch (error) {
                        if (isPrismaError(error, 'P2002')) {
                            throw new HttpError(409, 'Email đã tồn tại.');
                        }
                        throw error;
                    }
                },
                { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }
            )
        );
    },

    async deleteUser(id: string, currentUserId?: string) {
        if (currentUserId && id === currentUserId) {
            throw new HttpError(400, 'Không thể tự xóa tài khoản đang đăng nhập.');
        }

        return retryAbortedPgTransaction(() =>
            prisma.$transaction(
                async (tx) => {
                    const existing = await tx.user.findUnique({
                        where: { id },
                        select: { id: true, role: true },
                    });

                    if (!existing) {
                        throw new HttpError(404, 'Không tìm thấy thành viên.');
                    }

                    if (existing.role === UserRole.ADMIN) {
                        const otherActiveAdmins = await tx.user.count({
                            where: {
                                role: UserRole.ADMIN,
                                isActive: true,
                                id: { not: id },
                            },
                        });
                        if (otherActiveAdmins === 0) {
                            throw new HttpError(400, 'Không thể xóa quản trị viên (ADMIN) cuối cùng của hệ thống.');
                        }
                    }

                    try {
                        return await tx.user.delete({
                            where: { id },
                            select: { id: true },
                        });
                    } catch (error) {
                        if (isPrismaError(error, 'P2003')) {
                            throw new HttpError(
                                409,
                                'Không thể xóa tài khoản đã phát sinh dữ liệu nghiệp vụ. Vui lòng khóa tài khoản thay thế.'
                            );
                        }
                        throw error;
                    }
                },
                { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }
            )
        );
    },
};
