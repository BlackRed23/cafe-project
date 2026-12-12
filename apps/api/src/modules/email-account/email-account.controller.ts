import type { Response } from 'express';
import { sendSuccess } from '../../common/response';
import type { AuthenticatedRequest } from '../auth/auth.middleware';
import { emailAccountService } from './email-account.service';
import type {
    ActivateEmailAccountInput,
    UpdateEmailCredentialInput,
    VerifyEmailAccountInput
} from './email-account.validator';

export const getEmailAccountStatus = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const status = await emailAccountService.getStatus(req.user!);
    sendSuccess(res, 200, 'Lấy trạng thái tài khoản gửi email đặt hàng thành công.', status);
};

export const verifyEmailAccount = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const result = await emailAccountService.verify(req.body as VerifyEmailAccountInput, req.user!);
    sendSuccess(res, 200, 'Kiểm tra kết nối và xác thực tài khoản SMTP thành công.', result);
};

export const activateEmailAccount = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const account = await emailAccountService.activate(req.body as ActivateEmailAccountInput, req.user!);
    sendSuccess(res, 200, 'Đã lưu và kích hoạt tài khoản gửi email đặt hàng mới.', { account });
};

export const patchEmailAccountCredential = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const account = await emailAccountService.updateCredential(req.body as UpdateEmailCredentialInput, req.user!);
    sendSuccess(res, 200, 'Đã cập nhật thông tin xác thực tài khoản gửi email.', { account });
};

export const listEmailAccountHistory = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const history = await emailAccountService.getHistory(req.user!);
    sendSuccess(res, 200, 'Lấy lịch sử thay đổi tài khoản gửi email thành công.', { history });
};
