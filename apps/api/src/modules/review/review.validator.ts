import { z } from 'zod';
import { MAX_REVIEW_RATING, MIN_REVIEW_RATING, REVIEW_STATUSES } from './review-policy';

const parseOptionalInt = (value: unknown): unknown => {
    if (value === undefined || value === null || value === '') return undefined;
    if (typeof value === 'number') return value;
    if (typeof value === 'string') {
        const trimmed = value.trim();
        if (!trimmed) return undefined;
        return Number(trimmed);
    }
    return value;
};

export const productReviewsQuerySchema = z.object({
    rating: z.preprocess(
        parseOptionalInt,
        z
            .number({ error: `rating phải là số nguyên từ ${MIN_REVIEW_RATING} đến ${MAX_REVIEW_RATING}.` })
            .int(`rating phải là số nguyên từ ${MIN_REVIEW_RATING} đến ${MAX_REVIEW_RATING}.`)
            .min(MIN_REVIEW_RATING, `rating phải từ ${MIN_REVIEW_RATING} đến ${MAX_REVIEW_RATING}.`)
            .max(MAX_REVIEW_RATING, `rating phải từ ${MIN_REVIEW_RATING} đến ${MAX_REVIEW_RATING}.`)
            .optional()
    ),
    page: z.preprocess(
        (value) => parseOptionalInt(value) ?? 1,
        z.number({ error: 'page phải là số nguyên dương.' }).int().min(1, 'page phải >= 1.')
    ),
    limit: z.preprocess(
        (value) => parseOptionalInt(value) ?? 10,
        z
            .number({ error: 'limit phải là số nguyên từ 1 đến 50.' })
            .int()
            .min(1, 'limit phải >= 1.')
            .max(50, 'limit tối đa 50.')
    )
});

export const createReviewSchema = z.object({
    orderItemId: z
        .string({ error: 'orderItemId là bắt buộc.' })
        .trim()
        .min(1, 'orderItemId là bắt buộc.'),
    rating: z
        .number({ error: `Số sao đánh giá phải là số nguyên từ ${MIN_REVIEW_RATING} đến ${MAX_REVIEW_RATING}.` })
        .int(`Số sao đánh giá phải là số nguyên từ ${MIN_REVIEW_RATING} đến ${MAX_REVIEW_RATING}.`)
        .min(MIN_REVIEW_RATING, `Số sao tối thiểu là ${MIN_REVIEW_RATING}.`)
        .max(MAX_REVIEW_RATING, `Số sao tối đa là ${MAX_REVIEW_RATING}.`),
    comment: z.string().trim().max(1000, 'Nội dung đánh giá tối đa 1000 ký tự.').optional().nullable()
});

export const updateReviewSchema = z
    .object({
        rating: z
            .number({ error: `Số sao đánh giá phải là số nguyên từ ${MIN_REVIEW_RATING} đến ${MAX_REVIEW_RATING}.` })
            .int(`Số sao đánh giá phải là số nguyên từ ${MIN_REVIEW_RATING} đến ${MAX_REVIEW_RATING}.`)
            .min(MIN_REVIEW_RATING, `Số sao tối thiểu là ${MIN_REVIEW_RATING}.`)
            .max(MAX_REVIEW_RATING, `Số sao tối đa là ${MAX_REVIEW_RATING}.`)
            .optional(),
        comment: z.string().trim().max(1000, 'Nội dung đánh giá tối đa 1000 ký tự.').optional().nullable()
    })
    .refine((data) => data.rating !== undefined || data.comment !== undefined, {
        message: 'Cần cung cấp ít nhất rating hoặc comment để cập nhật.'
    });

export const adminReviewsQuerySchema = z.object({
    status: z.enum(REVIEW_STATUSES).optional(),
    rating: z.preprocess(
        parseOptionalInt,
        z
            .number({ error: `rating phải là số nguyên từ ${MIN_REVIEW_RATING} đến ${MAX_REVIEW_RATING}.` })
            .int(`rating phải là số nguyên từ ${MIN_REVIEW_RATING} đến ${MAX_REVIEW_RATING}.`)
            .min(MIN_REVIEW_RATING, `rating phải từ ${MIN_REVIEW_RATING} đến ${MAX_REVIEW_RATING}.`)
            .max(MAX_REVIEW_RATING, `rating phải từ ${MIN_REVIEW_RATING} đến ${MAX_REVIEW_RATING}.`)
            .optional()
    ),
    productId: z.string().trim().min(1).optional(),
    hasReply: z
        .enum(['true', 'false'])
        .transform((value) => value === 'true')
        .optional(),
    search: z.string().trim().max(200).optional(),
    page: z.preprocess(
        (value) => parseOptionalInt(value) ?? 1,
        z.number({ error: 'page phải là số nguyên dương.' }).int().min(1, 'page phải >= 1.')
    ),
    limit: z.preprocess(
        (value) => parseOptionalInt(value) ?? 20,
        z
            .number({ error: 'limit phải là số nguyên từ 1 đến 100.' })
            .int()
            .min(1, 'limit phải >= 1.')
            .max(100, 'limit tối đa 100.')
    )
});

export const moderateReviewStatusSchema = z
    .object({
        status: z.enum(['PUBLISHED', 'HIDDEN'], {
            error: 'Trạng thái kiểm duyệt chỉ chấp nhận PUBLISHED hoặc HIDDEN.'
        }),
        reason: z.string().trim().max(500, 'Lý do kiểm duyệt tối đa 500 ký tự.').optional().nullable()
    })
    .refine(
        (data) => {
            if (data.status !== 'HIDDEN') return true;
            return Boolean(data.reason && data.reason.trim().length > 0);
        },
        {
            message: 'Cần cung cấp lý do (reason) khi ẩn đánh giá.',
            path: ['reason']
        }
    );

export const replyReviewSchema = z.object({
    shopReply: z
        .string({ error: 'Nội dung phản hồi là bắt buộc.' })
        .trim()
        .min(1, 'Nội dung phản hồi không được để trống.')
        .max(1000, 'Nội dung phản hồi tối đa 1000 ký tự.')
});

export type ProductReviewsQueryInput = z.infer<typeof productReviewsQuerySchema>;
export type CreateReviewInput = z.infer<typeof createReviewSchema>;
export type UpdateReviewInput = z.infer<typeof updateReviewSchema>;
export type AdminReviewsQueryInput = z.infer<typeof adminReviewsQuerySchema>;
export type ModerateReviewStatusInput = z.infer<typeof moderateReviewStatusSchema>;
export type ReplyReviewInput = z.infer<typeof replyReviewSchema>;
