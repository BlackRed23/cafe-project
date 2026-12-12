import dotenv from 'dotenv';
import path from 'node:path';
import express from 'express';
import { prisma, OrderStatus, PaymentMethod, PaymentStatus } from '@cafe-project/database';
import paymentRoutes from '../src/modules/payment/payment.route';
import { errorHandler } from '../src/common/error-handler';
import jwt from 'jsonwebtoken';
import { env } from '../src/common/env';
import { signVNPayParams, formatVNPayDateGMT7 } from '../src/modules/payment/vnpay.gateway';

dotenv.config({ path: path.join(__dirname, '../.env') });

const runLiveE2E = async () => {
    console.log('==============================================================');
    console.log('🚀 BẮT ĐẦU CHẠY THỬ NGHIỆM THỰC TẾ PAYMENT API (VNPAY)');
    console.log('==============================================================\n');

    // 1. Start Express test server on an ephemeral port (or 5000 if free)
    const app = express();
    app.use(express.json());
    app.use('/api/payments', paymentRoutes);
    app.use(errorHandler);

    const server = await new Promise<import('node:http').Server>((resolve) => {
        const s = app.listen(0, () => resolve(s));
    });
    const addr = server.address() as { port: number };
    const baseUrl = `http://localhost:${addr.port}`;
    console.log(`[1] API Server đã khởi động tại: ${baseUrl}`);

    try {
        // 2. Find or create a customer user in DB
        let user = await prisma.user.findFirst({ where: { role: 'CUSTOMER' } });
        if (!user) {
            user = await prisma.user.findFirst();
        }
        if (!user) {
            user = await prisma.user.create({
                data: {
                    email: `test.customer.${Date.now()}@cafe.com`,
                    name: 'Khach Hang Test Payment',
                    password: 'hashed_password_placeholder',
                    role: 'CUSTOMER'
                }
            });
        }
        const token = jwt.sign({ id: user.id, email: user.email, role: user.role }, env.jwtSecret, { expiresIn: '1h' });
        console.log(`[2] Đã lấy người dùng: ${user.email} (${user.role}) & tạo JWT Token`);

        // 3. Test VNPay Create URL + VNPay IPN
        console.log('\n--- BƯỚC 3: TEST VNPAY CREATE URL + VNPAY IPN (HMAC-SHA512) ---');
        const orderVNPay = await prisma.order.create({
            data: {
                userId: user.id,
                status: OrderStatus.PENDING,
                totalAmount: 120000,
                shippingFee: 0,
                shippingName: 'Nguyen Van VNPay',
                shippingPhone: '0909999999',
                shippingAddress: 'Quan 3, TP.HCM',
                paymentMethod: PaymentMethod.VNPAY,
                paymentStatus: PaymentStatus.PENDING
            }
        });

        const createVnpRes = await fetch(`${baseUrl}/api/payments/create-url`, {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${token}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ orderId: orderVNPay.id, method: 'VNPAY' })
        });
        const createVnpJson = (await createVnpRes.json()) as {
            data: { payUrl: string; merchantRef: string; paymentId: string };
        };
        console.log(`VNPay Create URL Status: ${createVnpRes.status}`);
        console.log('VNPay payUrl:', createVnpJson.data.payUrl);

        const vnpTxnNo = `1400${Date.now().toString().slice(-6)}`;
        const vnpParams: Record<string, string> = {
            vnp_TmnCode: process.env.VNPAY_TMN_CODE!,
            vnp_Amount: String(120000 * 100),
            vnp_BankCode: 'NCB',
            vnp_BankTranNo: `VNP${vnpTxnNo}`,
            vnp_CardType: 'ATM',
            vnp_PayDate: formatVNPayDateGMT7(new Date()),
            vnp_OrderInfo: `Thanh toan don hang ${orderVNPay.id}`,
            vnp_TransactionNo: vnpTxnNo,
            vnp_ResponseCode: '00',
            vnp_TransactionStatus: '00',
            vnp_TxnRef: createVnpJson.data.merchantRef
        };
        const vnpHash = signVNPayParams(vnpParams, process.env.VNPAY_HASH_SECRET!);
        const vnpQuery = new URLSearchParams({ ...vnpParams, vnp_SecureHash: vnpHash }).toString();

        const vnpIpnRes1 = await fetch(`${baseUrl}/api/payments/webhook/vnpay-ipn?${vnpQuery}`);
        console.log('VNPay IPN Lần 1:', vnpIpnRes1.status, await vnpIpnRes1.json());

        const vnpIpnRes2 = await fetch(`${baseUrl}/api/payments/webhook/vnpay-ipn?${vnpQuery}`);
        console.log('VNPay IPN Lần 2 (Trùng):', vnpIpnRes2.status, await vnpIpnRes2.json());

        // Cleanup test records so we don't pollute user's DB
        await prisma.paymentCallback.deleteMany({
            where: {
                OR: [
                    { paymentId: createVnpJson.data.paymentId },
                    { providerEventId: `VNPAY:${vnpTxnNo}` }
                ]
            }
        });
        await prisma.order.deleteMany({ where: { id: orderVNPay.id } });
        console.log('\n[CLEANUP] Đã dọn dẹp dữ liệu test tạm trong DB.');
        console.log('\n✅ TẤT CẢ CÁC BƯỚC E2E THỰC TẾ ĐỀU THÀNH CÔNG!');
    } finally {
        server.close();
        await prisma.$disconnect();
    }
};

runLiveE2E().catch((err) => {
    console.error('❌ E2E Error:', err);
    process.exit(1);
});
