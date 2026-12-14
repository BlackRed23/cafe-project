import dotenv from 'dotenv';
import { signVNPayParams, formatVNPayDateGMT7 } from '../src/modules/payment/vnpay.gateway';

dotenv.config();

type CliArgs = {
    merchantRef: string;
    amount: number;
    resultCode: string;
    transId: string;
    apiUrl: string;
};

const parseArgs = (): CliArgs => {
    const args = process.argv.slice(2);
    const map: Record<string, string> = {};
    for (const arg of args) {
        const [k, v] = arg.replace(/^--/, '').split('=');
        if (k && v !== undefined) {
            map[k] = v;
        }
    }

    const merchantRef = map.merchantRef || map.orderId || 'order_demo_1';
    const amount = Number(map.amount || 50000);
    const resultCode = map.resultCode ?? '00';
    const transId = map.transId || `${Date.now()}`;
    const port = process.env.PORT || '5000';
    const apiUrl = (map.apiUrl || `http://localhost:${port}`).replace(/\/+$/, '');

    return { merchantRef, amount, resultCode, transId, apiUrl };
};

const run = async () => {
    if (process.env.NODE_ENV === 'production') {
        console.error('Refusing to run webhook simulation in production environment.');
        process.exit(1);
    }

    const cli = parseArgs();

    // VNPay IPN simulation
    const tmnCode = process.env.VNPAY_TMN_CODE || 'VNPAY_TEST';
    const hashSecret = process.env.VNPAY_HASH_SECRET;
    if (!hashSecret) {
        console.error('Missing VNPAY_HASH_SECRET in .env');
        process.exit(1);
    }

    const params: Record<string, string> = {
        vnp_TmnCode: tmnCode,
        vnp_Amount: String(Math.round(cli.amount * 100)),
        vnp_BankCode: 'NCB',
        vnp_BankTranNo: `VNP${cli.transId}`,
        vnp_CardType: 'ATM',
        vnp_PayDate: formatVNPayDateGMT7(new Date()),
        vnp_OrderInfo: `Thanh toan don hang ${cli.merchantRef}`,
        vnp_TransactionNo: cli.transId,
        vnp_ResponseCode: cli.resultCode,
        vnp_TransactionStatus: cli.resultCode,
        vnp_TxnRef: cli.merchantRef
    };

    const secureHash = signVNPayParams(params, hashSecret);
    const query = new URLSearchParams({ ...params, vnp_SecureHash: secureHash }).toString();
    const endpoint = `${cli.apiUrl}/api/payments/webhook/vnpay-ipn?${query}`;

    console.log(`[SIMULATE][VNPAY] GET ${endpoint}`);
    const res = await fetch(endpoint, { method: 'GET' });
    const body = await res.text();
    console.log(`[SIMULATE][VNPAY] Status: ${res.status}`, body);
};

run().catch((err) => {
    console.error('[SIMULATE] Error:', err);
    process.exit(1);
});
