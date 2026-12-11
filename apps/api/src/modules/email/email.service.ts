import { PurchaseRequestStatus } from '@cafe-project/database';
import { prisma } from '@cafe-project/database';
import { HttpError } from '../../common/http-error';
import { getHistoricalPurchaseEmail } from '../purchase/purchase.service';
import { getOptionalSettingValue } from '../system-setting/system-setting.service';


export const emailService = {
    async getSmtpConfig() {
        const host = process.env.SMTP_HOST;
        const port = Number(process.env.SMTP_PORT) || 587;
        const user = process.env.SMTP_USER;
        const pass = process.env.SMTP_PASS;
        const storeName = await getOptionalSettingValue('store.name') || 'Cafe Admin';
        const from = process.env.SMTP_FROM || `"${storeName}" <${user}>`;

        if (!host || !user || !pass) {
            throw new HttpError(
                500,
                'SMTP configuration is missing. Please set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM.'
            );
        }

        return { host, port, user, pass, from };
    },

    async getPreview(id: string) {
        const request = await prisma.purchaseRequest.findUnique({
            where: { id },
            select: { status: true, emailContent: true, emailSentAt: true,
                retryCount: true, lastEmailError: true }
        });
        if (!request) throw new HttpError(404, 'Không tìm thấy yêu cầu nhập hàng.');
        if (request.status !== PurchaseRequestStatus.APPROVED && request.status !== PurchaseRequestStatus.SENT)
            throw new HttpError(400, 'Chỉ tra cứu email của yêu cầu đã duyệt hoặc đã ghi nhận gửi.');
        const history = getHistoricalPurchaseEmail(request);
        return {
            to: history.to, subject: history.subject, body: history.body,
            canSend: false, emailStatus: request.emailSentAt ? 'SENT' :
                (request.retryCount > 0 ? 'FAILED' : 'PENDING'),
            retryCount: request.retryCount, lastEmailError: request.lastEmailError,
            sentAt: request.emailSentAt
        };
    }
};
