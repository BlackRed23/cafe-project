import type { Request, Response } from 'express';
import { sendSuccess, sendError } from '../../common/response';
import { emailService } from './email.service';

export const getEmailPreview = async (req: Request, res: Response): Promise<void> => {
    const preview = await emailService.getPreview(req.params.id!);
    sendSuccess(res, 200, 'Đã tải nội dung email tham khảo của PR.', preview);
};

// Keep retired endpoints fail-closed for older clients. Only PO can send.
export const sendEmail = async (_req: Request, res: Response): Promise<void> => {
    sendError(res, 409, 'Không gửi email từ PR. Hãy mở đơn mua (PO) để xem và gửi.');
};
export const retryEmail = sendEmail;
