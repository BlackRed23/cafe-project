import { prisma, readVerifiedDemandLedger, DemandHistoryError, type Prisma } from '@cafe-project/database';
import { HttpError } from '../../common/http-error';

export const ingredientInclude = {
    category: {
        select: {
            id: true,
            name: true,
            kind: true
        }
    },
    batches: {
        where: {
            quantityRemaining: { gt: 0 }
        },
        orderBy: [
            { expirationDate: 'asc' },
            { receivedAt: 'asc' }
        ]
    }
} satisfies Prisma.IngredientInclude;

export type IngredientRecord = Prisma.IngredientGetPayload<{ include: typeof ingredientInclude }>;

export const ingredientTransactionInclude = {
    batch: {
        select: {
            id: true,
            batchCode: true,
            expirationDate: true
        }
    },
    performedByUser: {
        select: {
            id: true,
            name: true,
            email: true
        }
    }
} satisfies Prisma.InventoryTransactionInclude;

export type IngredientTransactionRecord = Prisma.InventoryTransactionGetPayload<{
    include: typeof ingredientTransactionInclude;
}>;

export const ingredientRepository = {
    /** Consistent ingredient/batch/physical-demand snapshot; no reservation allocation guessed. */
    async planningSnapshot(id: string, from: Date, to: Date) {
        return prisma.$transaction(async tx => {
            const ingredient = await tx.ingredient.findUnique({ where: { id }, include: { batches: true } });
            if (!ingredient) return null;
            const consumption = await readVerifiedDemandLedger(tx, 'INGREDIENT', id, from, to)
                .catch(error => {
                    if (error instanceof DemandHistoryError) throw new HttpError(409, error.code, 'BLOCKED');
                    throw error;
                });
            return { ingredient, consumption };
        }, { isolationLevel: 'RepeatableRead', timeout: 4000 });
    },
    async findMany(filters: {
        search?: string;
        categoryId?: string;
        includeInactive?: boolean;
    }): Promise<IngredientRecord[]> {
        return prisma.ingredient.findMany({
            where: {
                deletedAt: null,
                ...(filters.includeInactive ? {} : { isActive: true }),
                ...(filters.categoryId ? { categoryId: filters.categoryId } : {}),
                ...(filters.search
                    ? {
                          OR: [
                              { name: { contains: filters.search, mode: 'insensitive' } },
                              { sku: { contains: filters.search, mode: 'insensitive' } }
                          ]
                      }
                    : {})
            },
            include: ingredientInclude,
            orderBy: { name: 'asc' }
        });
    },

    async findById(id: string, tx: Prisma.TransactionClient = prisma): Promise<IngredientRecord | null> {
        return tx.ingredient.findFirst({
            where: { id, deletedAt: null },
            include: ingredientInclude
        });
    },

    async findBySku(sku: string): Promise<{ id: string } | null> {
        return prisma.ingredient.findUnique({
            where: { sku },
            select: { id: true }
        });
    },

    async findTransactions(ingredientId: string): Promise<IngredientTransactionRecord[]> {
        return prisma.inventoryTransaction.findMany({
            where: { ingredientId },
            include: ingredientTransactionInclude,
            orderBy: { createdAt: 'desc' }
        });
    },

    async countActiveRecipeUsage(ingredientId: string): Promise<number> {
        return prisma.recipeIngredient.count({
            where: {
                ingredientId,
                recipe: {
                    isActive: true
                }
            }
        });
    },

    async findCategoryById(
        categoryId: string,
        tx: Prisma.TransactionClient = prisma
    ): Promise<{ id: string; kind: 'PRODUCT' | 'INGREDIENT' } | null> {
        return tx.category.findUnique({
            where: { id: categoryId },
            select: { id: true, kind: true }
        });
    }
};
