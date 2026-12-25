import type { Request, Response } from 'express';
import { sendSuccess } from '../../common/response';
import type { AuthenticatedRequest } from '../auth/auth.middleware';
import { userService } from './user.service';
import type { CreateUserInput, UpdateUserInput } from './user.validator';

export const listUsers = async (_req: Request, res: Response): Promise<void> => {
    const users = await userService.getUsers();
    sendSuccess(res, 200, 'Get users successfully.', { users });
};

export const storeUser = async (req: Request, res: Response): Promise<void> => {
    const user = await userService.createUser(req.body as CreateUserInput);
    sendSuccess(res, 201, 'Create user successfully.', { user });
};

export const patchUser = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const user = await userService.updateUser(req.params.id, req.body as UpdateUserInput, req.user?.id);
    sendSuccess(res, 200, 'Update user successfully.', { user });
};

export const removeUser = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    await userService.deleteUser(req.params.id, req.user?.id);
    sendSuccess(res, 200, 'Delete user successfully.', null);
};
