import { randomUUID } from 'node:crypto';
import { Prisma, prisma } from '@cafe-project/database';
import { deleteCloudinaryImage, extractCloudinaryPublicId, PRODUCT_IMAGE_FOLDER, uploadCloudinaryImage } from '../../common/cloudinary';
import { HttpError } from '../../common/http-error';
import { validateProductImage } from '../../common/upload';

type ImageReference = { imageUrl?: string | null; imagePublicId?: string | null };
const RETRY_DELAY_MS = 5 * 60 * 1000;
// Protect in-flight uploads and ambiguous database commits before retrying cleanup.
const STAGING_DELAY_MS = 30 * 60 * 1000;

export const productImageId = (product: ImageReference): string | null =>
    product.imagePublicId ?? extractCloudinaryPublicId(product.imageUrl);

export const queueProductImageCleanup = async (tx: Prisma.TransactionClient, publicId: string) => {
    const availableAt = new Date();
    await tx.productImageCleanup.upsert({
        where: { publicId },
        create: { publicId, availableAt },
        update: { availableAt }
    });
};

export const stageProductImage = async (file: Express.Multer.File) => {
    validateProductImage(file);
    const imagePublicId = PRODUCT_IMAGE_FOLDER + '/' + randomUUID();
    // Record the cleanup obligation before making any remote write.
    await prisma.productImageCleanup.create({
        data: { publicId: imagePublicId, availableAt: new Date(Date.now() + STAGING_DELAY_MS) }
    });
    const imageUrl = await uploadCloudinaryImage(file.buffer, imagePublicId);
    return { imageUrl, imagePublicId };
};

export const cleanupProductImage = async (publicId: string | null): Promise<void> => {
    if (!publicId) return;
    try {
        const job = await prisma.productImageCleanup.findUnique({ where: { publicId } });
        if (!job || job.availableAt > new Date()) return;

        // Legacy URLs may share an asset; never remove an image still referenced by a product.
        const references = await prisma.product.findMany({
            where: {
                OR: [
                    { imagePublicId: publicId },
                    { imagePublicId: null, imageUrl: { startsWith: 'https://res.cloudinary.com/' } }
                ]
            },
            select: { imageUrl: true, imagePublicId: true }
        });
        if (!references.some(product => productImageId(product) === publicId)) {
            await deleteCloudinaryImage(publicId);
            await prisma.productImageCleanup.deleteMany({ where: { publicId } });
            return;
        }
    } catch {
        // A successful product commit must not be reported as a failure because cleanup failed.
        console.warn('[product-image] Cloudinary cleanup deferred.');
    }
    try {
        await prisma.productImageCleanup.updateMany({
            where: { publicId },
            data: { availableAt: new Date(Date.now() + RETRY_DELAY_MS) }
        });
    } catch {
        console.warn('[product-image] Cleanup remains queued for retry.');
    }
};

export const discardStagedProductImage = async (publicId: string, error: unknown): Promise<void> => {
    // Known business/constraint failures guarantee rollback. Ambiguous failures retain the delay.
    if (!(error instanceof HttpError) &&
        !(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) return;
    try {
        await prisma.productImageCleanup.updateMany({
            where: { publicId }, data: { availableAt: new Date() }
        });
        await cleanupProductImage(publicId);
    } catch {
        console.warn('[product-image] Staged image cleanup remains queued.');
    }
};

export const runProductImageCleanup = async (): Promise<void> => {
    try {
        const jobs = await prisma.productImageCleanup.findMany({
            where: { availableAt: { lte: new Date() } },
            orderBy: { availableAt: 'asc' }, take: 20, select: { publicId: true }
        });
        for (const { publicId } of jobs) await cleanupProductImage(publicId);
    } catch {
        console.warn('[product-image] Cleanup queue temporarily unavailable.');
    }
};
