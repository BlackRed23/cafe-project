import { prisma } from '@cafe-project/database';
import type { Prisma, ReviewStatus } from '@cafe-project/database';

const reviewDetailInclude = {
    user: {
        select: {
            id: true,
            name: true,
            avatar: true
        }
    },
    product: {
        select: {
            id: true,
            name: true,
            imageUrl: true
        }
    },
    repliedBy: {
        select: {
            id: true,
            name: true
        }
    }
} as const;

export const findProductById = (productId: string) =>
    prisma.product.findUnique({
        where: { id: productId },
        select: { id: true, name: true }
    });

export const findOrderItemForReview = (orderItemId: string) =>
    prisma.orderItem.findUnique({
        where: { id: orderItemId },
        include: {
            order: {
                select: {
                    id: true,
                    userId: true,
                    status: true,
                    shipments: {
                        select: {
                            status: true
                        }
                    }
                }
            },
            product: {
                select: {
                    id: true,
                    name: true,
                    imageUrl: true
                }
            },
            review: {
                select: {
                    id: true
                }
            }
        }
    });

export const findReviewById = (id: string) =>
    prisma.productReview.findUnique({
        where: { id },
        include: reviewDetailInclude
    });

export const createProductReviewRecord = (data: {
    productId: string;
    orderId: string;
    orderItemId: string;
    userId: string;
    rating: number;
    comment: string | null;
    status?: ReviewStatus;
    isVerifiedPurchase?: boolean;
}) =>
    prisma.productReview.create({
        data: {
            productId: data.productId,
            orderId: data.orderId,
            orderItemId: data.orderItemId,
            userId: data.userId,
            rating: data.rating,
            comment: data.comment,
            status: data.status ?? 'PUBLISHED',
            isVerifiedPurchase: data.isVerifiedPurchase ?? true
        },
        include: reviewDetailInclude
    });

export const updateProductReviewRecord = (
    id: string,
    data: {
        rating?: number;
        comment?: string | null;
        editedAt: Date;
    }
) =>
    prisma.productReview.update({
        where: { id },
        data,
        include: reviewDetailInclude
    });

export const findPublishedProductReviews = async (
    productId: string,
    options: { rating?: number; page: number; limit: number }
) => {
    const where = {
        productId,
        status: 'PUBLISHED' as const,
        ...(options.rating !== undefined ? { rating: options.rating } : {})
    };

    const [reviews, total] = await Promise.all([
        prisma.productReview.findMany({
            where,
            orderBy: { createdAt: 'desc' },
            skip: (options.page - 1) * options.limit,
            take: options.limit,
            include: reviewDetailInclude
        }),
        prisma.productReview.count({ where })
    ]);

    return { reviews, total };
};

export const getPublishedProductReviewSummary = async (productId: string) => {
    const grouped = await prisma.productReview.groupBy({
        by: ['rating'],
        where: {
            productId,
            status: 'PUBLISHED'
        },
        _count: {
            _all: true
        }
    });

    const distribution: Record<1 | 2 | 3 | 4 | 5, number> = {
        1: 0,
        2: 0,
        3: 0,
        4: 0,
        5: 0
    };

    let totalReviews = 0;
    let ratingSum = 0;

    for (const row of grouped) {
        const count = row._count._all;
        const rating = row.rating;
        if (rating >= 1 && rating <= 5) {
            distribution[rating as 1 | 2 | 3 | 4 | 5] = count;
        }
        totalReviews += count;
        ratingSum += rating * count;
    }

    const averageRating = totalReviews > 0 ? Number((ratingSum / totalReviews).toFixed(2)) : 0;

    return {
        averageRating,
        totalReviews,
        distribution
    };
};

export const findReviewableOrderItemsByUser = (userId: string) =>
    prisma.orderItem.findMany({
        where: {
            review: null,
            order: {
                userId,
                OR: [
                    { status: 'COMPLETED' },
                    {
                        status: { not: 'CANCELLED' },
                        shipments: {
                            some: {
                                status: 'DELIVERED'
                            }
                        }
                    }
                ]
            }
        },
        orderBy: { createdAt: 'desc' },
        include: {
            product: {
                select: {
                    id: true,
                    name: true,
                    imageUrl: true,
                    price: true
                }
            },
            order: {
                select: {
                    id: true,
                    status: true,
                    createdAt: true
                }
            }
        }
    });

const adminReviewInclude = {
    ...reviewDetailInclude,
    moderationLogs: {
        orderBy: { createdAt: 'desc' as const }
    }
} as const;

export const findAdminReviews = async (filters: {
    status?: ReviewStatus;
    rating?: number;
    productId?: string;
    hasReply?: boolean;
    search?: string;
    page: number;
    limit: number;
}) => {
    const where: Prisma.ProductReviewWhereInput = {
        ...(filters.status ? { status: filters.status } : {}),
        ...(filters.rating !== undefined ? { rating: filters.rating } : {}),
        ...(filters.productId ? { productId: filters.productId } : {}),
        ...(filters.hasReply !== undefined
            ? { shopReply: filters.hasReply ? { not: null } : null }
            : {})
    };

    const keyword = filters.search?.trim();
    if (keyword) {
        where.OR = [
            { comment: { contains: keyword, mode: 'insensitive' } },
            { shopReply: { contains: keyword, mode: 'insensitive' } },
            { orderId: { contains: keyword, mode: 'insensitive' } },
            { product: { name: { contains: keyword, mode: 'insensitive' } } },
            { user: { name: { contains: keyword, mode: 'insensitive' } } },
            { user: { email: { contains: keyword, mode: 'insensitive' } } }
        ];
    }

    const [reviews, total] = await Promise.all([
        prisma.productReview.findMany({
            where,
            orderBy: { createdAt: 'desc' },
            skip: (filters.page - 1) * filters.limit,
            take: filters.limit,
            include: adminReviewInclude
        }),
        prisma.productReview.count({ where })
    ]);

    return { reviews, total };
};

export const moderateReviewStatusTransaction = (params: {
    reviewId: string;
    actorId: string;
    toStatus: 'PUBLISHED' | 'HIDDEN';
    reason: string | null;
}) =>
    prisma.$transaction(async (tx) => {
        const existing = await tx.productReview.findUnique({
            where: { id: params.reviewId },
            select: { id: true, status: true }
        });

        if (!existing) {
            return { found: false as const };
        }

        if (existing.status === params.toStatus) {
            return { found: true as const, unchanged: true as const, currentStatus: existing.status };
        }

        const moderationLog = await tx.reviewModerationLog.create({
            data: {
                reviewId: existing.id,
                actorId: params.actorId,
                fromStatus: existing.status,
                toStatus: params.toStatus,
                reason: params.reason
            }
        });

        const updatedReview = await tx.productReview.update({
            where: { id: existing.id },
            data: {
                status: params.toStatus,
                hiddenReason: params.toStatus === 'HIDDEN' ? params.reason : null
            },
            include: adminReviewInclude
        });

        return {
            found: true as const,
            unchanged: false as const,
            review: updatedReview,
            moderationLog
        };
    });

export const replyToReviewRecord = (params: {
    reviewId: string;
    shopReply: string;
    repliedById: string;
    repliedAt: Date;
}) =>
    prisma.productReview.update({
        where: { id: params.reviewId },
        data: {
            shopReply: params.shopReply,
            repliedById: params.repliedById,
            repliedAt: params.repliedAt
        },
        include: adminReviewInclude
    });
