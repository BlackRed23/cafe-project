import { PurchaseRequestStatus } from '@cafe-project/database';
import { prisma } from '@cafe-project/database';
import { HttpError } from '../../common/http-error';
import { buildPurchaseRequestEmailDraft } from '../purchase/purchase.service';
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
            include: {
                supplier: { include: { products: true } },
                items: {
                    include: {
                        product: true,
                        inventory: {
                            include: {
                                product: {
                                    include: { category: true }
                                }
                            }
                        }
                    }
                }
            }
        });

        if (!request) {
            throw new HttpError(404, 'Purchase request not found.');
        }

        if (request.status !== PurchaseRequestStatus.APPROVED && request.status !== PurchaseRequestStatus.SENT) {
            throw new HttpError(400, 'Purchase request must be APPROVED or SENT to preview email.');
        }

        const supplierEmail = request.supplier?.email || '';
        const emailDraft = await buildPurchaseRequestEmailDraft(request);

        return {
            to: supplierEmail,
            subject: emailDraft.subject,
            body: emailDraft.body,
            canSend: false, // PR preview is historical/reference only.
            emailStatus: request.emailSentAt ? 'SENT' : (request.retryCount > 0 ? 'FAILED' : 'PENDING'),
            retryCount: request.retryCount,
            lastEmailError: request.lastEmailError
        };
    }
};
