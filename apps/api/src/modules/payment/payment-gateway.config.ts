import { HttpError } from '../../common/http-error';
import { env } from '../../common/env';

export type VNPayConfig = {
    tmnCode: string;
    hashSecret: string;
    url: string;
    returnUrl: string;
};

const requireGatewayEnv = (key: string): string => {
    const value = process.env[key]?.trim();
    if (!value) {
        throw new HttpError(500, `Cấu hình cổng thanh toán thiếu biến môi trường: ${key}`, 'PAYMENT_CONFIG_ERROR');
    }
    return value;
};

export const getVNPayConfig = (): VNPayConfig => {
    const clientUrl = (process.env.CLIENT_URL || env.clientUrl).replace(/\/+$/, '');
    const returnUrl = process.env.VNPAY_RETURN_URL?.trim() || new URL('/payment/result', clientUrl).toString();

    return {
        tmnCode: requireGatewayEnv('VNPAY_TMN_CODE'),
        hashSecret: requireGatewayEnv('VNPAY_HASH_SECRET'),
        url: requireGatewayEnv('VNPAY_URL'),
        returnUrl
    };
};
