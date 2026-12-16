import multer from 'multer';
import { HttpError } from './http-error';

const MAX_FILE_SIZE = 10 * 1024 * 1024;
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

export const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
        // Busboy signals the limit when it is reached; allow exactly 10 MB.
        fileSize: MAX_FILE_SIZE + 1,
        files: 1,
        fields: 1,
        fieldSize: 32 * 1024,
        parts: 3
    },
    fileFilter: (_req, file, callback) => {
        if (!IMAGE_TYPES.has(file.mimetype)) {
            callback(new HttpError(400, 'Chỉ chấp nhận ảnh JPG, PNG, WebP hoặc GIF.', 'PRODUCT_IMAGE_INVALID'));
            return;
        }

        callback(null, true);
    }
});

export const validateProductImage = (file: Express.Multer.File): void => {
    const bytes = file.buffer;
    const ascii = (start: number, end: number) => bytes.toString('ascii', start, end);
    const valid = bytes.length > 0 && bytes.length <= MAX_FILE_SIZE && (
        (file.mimetype === 'image/jpeg' && bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))) ||
        (file.mimetype === 'image/png' && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) ||
        (file.mimetype === 'image/webp' && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') ||
        (file.mimetype === 'image/gif' && ['GIF87a', 'GIF89a'].includes(ascii(0, 6)))
    );
    if (!valid) throw new HttpError(400, 'Tệp ảnh không hợp lệ hoặc vượt quá 10 MB.', 'PRODUCT_IMAGE_INVALID');
};
