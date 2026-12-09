import { v2 as cloudinary } from 'cloudinary';
import { HttpError } from './http-error';

const PRODUCT_IMAGE_FOLDER = 'cafe-products';

const configureCloudinary = () => {
    const cloud_name = process.env.CLOUDINARY_CLOUD_NAME || process.env.Cloud_Name;
    const api_key = process.env.CLOUDINARY_API_KEY || process.env.API_Key;
    const api_secret = process.env.CLOUDINARY_API_SECRET || process.env.API_Secret;
    if (!cloud_name || !api_key || !api_secret) {
        throw new HttpError(503, 'Dịch vụ lưu ảnh chưa được cấu hình.', 'PRODUCT_IMAGE_UNAVAILABLE');
    }
    cloudinary.config({ cloud_name, api_key, api_secret, secure: true });
};

const isProductImageId = (publicId: string) =>
    publicId.startsWith(PRODUCT_IMAGE_FOLDER + '/') &&
    publicId.length > PRODUCT_IMAGE_FOLDER.length + 1 &&
    !publicId.split('/').some(part => !part || part === '.' || part === '..') &&
    !/[?#\\]/.test(publicId) && !Array.from(publicId).some(char => char.charCodeAt(0) <= 31);

export const extractCloudinaryPublicId = (imageUrl: string | null | undefined): string | null => {
    if (!imageUrl) return null;

    const cloudName = process.env.CLOUDINARY_CLOUD_NAME || process.env.Cloud_Name;
    if (!cloudName) {
        console.warn('[cloudinary] Cannot extract public_id because Cloudinary cloud name is not configured.');
        return null;
    }

    try {
        const parsedUrl = new URL(imageUrl);

        if (parsedUrl.protocol !== 'https:' || parsedUrl.hostname !== 'res.cloudinary.com') {
            return null;
        }

        const pathParts = parsedUrl.pathname.split('/').filter(Boolean);
        const uploadIndex = pathParts.findIndex((segment) => segment === 'upload');

        if (pathParts[0] !== cloudName || pathParts[1] !== 'image' || uploadIndex === -1) {
            return null;
        }

        const afterUploadParts = pathParts.slice(uploadIndex + 1);
        const versionIndex = afterUploadParts.findIndex((segment) => /^v\d+$/.test(segment));
        const publicIdParts = versionIndex >= 0 ? afterUploadParts.slice(versionIndex + 1) : afterUploadParts;
        const publicIdWithExtension = publicIdParts.join('/');
        const publicId = decodeURIComponent(publicIdWithExtension.replace(/\.[^/.]+$/, ''));

        if (!isProductImageId(publicId)) {
            return null;
        }

        return publicId;
    } catch {
        return null;
    }
};

export const uploadCloudinaryImage = async (buffer: Buffer, publicId: string): Promise<string> => {
    configureCloudinary();
    if (!isProductImageId(publicId)) throw new Error('Invalid product image id.');
    return new Promise((resolve, reject) => {
        const stream = cloudinary.uploader.upload_stream({
            public_id: publicId,
            resource_type: 'image',
            type: 'upload',
            overwrite: false,
            allowed_formats: ['jpg', 'jpeg', 'png', 'webp', 'gif'],
            timeout: 60000
        }, (error, result) => {
            if (error || !result?.secure_url || result.public_id !== publicId) {
                reject(new HttpError(502, 'Không thể lưu hình ảnh sản phẩm. Vui lòng thử lại.', 'PRODUCT_IMAGE_UPLOAD_FAILED'));
                return;
            }
            resolve(result.secure_url);
        });
        stream.on('error', () => reject(new HttpError(502, 'Không thể lưu hình ảnh sản phẩm. Vui lòng thử lại.', 'PRODUCT_IMAGE_UPLOAD_FAILED')));
        stream.end(buffer);
    });
};

export const deleteCloudinaryImage = async (publicId: string): Promise<{ result: string }> => {
    if (!isProductImageId(publicId)) throw new Error('Invalid product image id.');
    configureCloudinary();
    const result = await cloudinary.uploader.destroy(publicId, {
        resource_type: 'image', type: 'upload', invalidate: true
    });
    if (result.result !== 'ok' && result.result !== 'not found') {
        throw new Error('Cloudinary image cleanup not confirmed.');
    }
    return { result: result.result };
};

export { PRODUCT_IMAGE_FOLDER };
