import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { HttpError } from '../../common/http-error';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH_BYTES = 12;
const AUTH_TAG_LENGTH_BYTES = 16;
const KEY_LENGTH_BYTES = 32;
export const CURRENT_ENCRYPTION_KEY_VERSION = 1;

export type EncryptedCredentialPayload = {
    encryptedCredential: string;
    credentialNonce: string;
    credentialAuthTag: string;
    encryptionKeyVersion: number;
};

export type CredentialAadContext = {
    provider: string;
    email: string;
    keyVersion: number;
};

const parseEncryptionKey = (raw: string | undefined): Buffer | null => {
    if (!raw) return null;
    const trimmed = raw.trim();
    if (!trimmed) return null;

    if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
        const buf = Buffer.from(trimmed, 'hex');
        return buf.length === KEY_LENGTH_BYTES ? buf : null;
    }

    const base64Buf = Buffer.from(trimmed, 'base64');
    if (base64Buf.length === KEY_LENGTH_BYTES && base64Buf.toString('base64').replace(/=+$/, '') === trimmed.replace(/=+$/, '')) {
        return base64Buf;
    }

    return null;
};

export const isCredentialEncryptionKeyConfigured = (): boolean =>
    parseEncryptionKey(process.env.PO_EMAIL_CREDENTIAL_ENCRYPTION_KEY) !== null;

const requireEncryptionKey = (): Buffer => {
    const key = parseEncryptionKey(process.env.PO_EMAIL_CREDENTIAL_ENCRYPTION_KEY);
    if (!key) {
        throw new HttpError(
            500,
            'Máy chủ chưa cấu hình khóa mã hóa thông tin xác thực email đặt hàng (PO_EMAIL_CREDENTIAL_ENCRYPTION_KEY).',
            'PO_EMAIL_ENCRYPTION_KEY_MISSING'
        );
    }
    return key;
};

const buildAad = (context: CredentialAadContext): Buffer =>
    Buffer.from(
        `po-email-account:v${context.keyVersion}:${context.provider.toUpperCase()}:${context.email.trim().toLowerCase()}`,
        'utf8'
    );

export const encryptEmailCredential = (
    plaintext: string,
    context: Omit<CredentialAadContext, 'keyVersion'>
): EncryptedCredentialPayload => {
    if (!plaintext) {
        throw new HttpError(400, 'Thông tin xác thực không được để trống.', 'PO_EMAIL_INVALID_CREDENTIAL');
    }

    const key = requireEncryptionKey();
    const iv = randomBytes(IV_LENGTH_BYTES);
    const keyVersion = CURRENT_ENCRYPTION_KEY_VERSION;
    const cipher = createCipheriv(ALGORITHM, key, iv, { authTagLength: AUTH_TAG_LENGTH_BYTES });
    cipher.setAAD(buildAad({ ...context, keyVersion }));

    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const authTag = cipher.getAuthTag();

    return {
        encryptedCredential: encrypted.toString('base64'),
        credentialNonce: iv.toString('base64'),
        credentialAuthTag: authTag.toString('base64'),
        encryptionKeyVersion: keyVersion
    };
};

export const decryptEmailCredential = (
    payload: EncryptedCredentialPayload,
    context: Omit<CredentialAadContext, 'keyVersion'>
): string => {
    const key = requireEncryptionKey();
    try {
        const iv = Buffer.from(payload.credentialNonce, 'base64');
        const authTag = Buffer.from(payload.credentialAuthTag, 'base64');
        const ciphertext = Buffer.from(payload.encryptedCredential, 'base64');

        if (iv.length !== IV_LENGTH_BYTES || authTag.length !== AUTH_TAG_LENGTH_BYTES || ciphertext.length === 0) {
            throw new Error('Malformed encrypted payload');
        }

        const decipher = createDecipheriv(ALGORITHM, key, iv, { authTagLength: AUTH_TAG_LENGTH_BYTES });
        decipher.setAAD(buildAad({ ...context, keyVersion: payload.encryptionKeyVersion }));
        decipher.setAuthTag(authTag);

        const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
        return decrypted.toString('utf8');
    } catch {
        throw new HttpError(
            500,
            'Không thể giải mã thông tin xác thực tài khoản gửi email. Vui lòng kiểm tra khóa mã hóa hoặc cập nhật lại thông tin xác thực.',
            'PO_EMAIL_CREDENTIAL_DECRYPT_FAILED'
        );
    }
};
