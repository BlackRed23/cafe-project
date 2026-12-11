import { CategoryKind, prisma, type Category, type Prisma } from '@cafe-project/database';

export type CategoryRecord = Category;

export const STOREFRONT_ACTIVE_PRODUCT_WHERE = {
    isActive: true,
    deletedAt: null,
    pendingDeleteUntil: null
} satisfies Prisma.ProductWhereInput;

const adminCategoryInclude = {
    products: {
        select: { id: true, name: true, sku: true },
        take: 5,
        orderBy: { name: 'asc' }
    },
    _count: {
        select: { products: true, ingredients: true }
    }
} satisfies Prisma.CategoryInclude;

export type AdminCategoryRecord = Prisma.CategoryGetPayload<{
    include: typeof adminCategoryInclude;
}>;

const storefrontCategoryInclude = {
    _count: {
        select: {
            products: {
                where: STOREFRONT_ACTIVE_PRODUCT_WHERE
            }
        }
    }
} satisfies Prisma.CategoryInclude;

export type StorefrontCategoryRecord = Prisma.CategoryGetPayload<{
    include: typeof storefrontCategoryInclude;
}>;

export type CategoryReferenceCounts = {
    products: number;
    ingredients: number;
    shelfLifeRules: number;
};

export const categoryRepository = {
    async findManyAdmin(kind: CategoryKind): Promise<AdminCategoryRecord[]> {
        return prisma.category.findMany({
            where: { kind },
            orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }],
            include: adminCategoryInclude
        });
    },

    async findManyStorefront(): Promise<StorefrontCategoryRecord[]> {
        return prisma.category.findMany({
            where: {
                kind: CategoryKind.PRODUCT,
                products: {
                    some: STOREFRONT_ACTIVE_PRODUCT_WHERE
                }
            },
            orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }],
            include: storefrontCategoryInclude
        });
    },

    async findById(id: string): Promise<AdminCategoryRecord | null> {
        return prisma.category.findUnique({
            where: { id },
            include: adminCategoryInclude
        });
    },

    async findByNormalizedNameAndKind(
        normalizedKey: string,
        kind: CategoryKind,
        ignoreId?: string
    ): Promise<Pick<CategoryRecord, 'id' | 'name' | 'kind'> | null> {
        const rows = ignoreId
            ? await prisma.$queryRaw<Array<{ id: string; name: string; kind: CategoryKind }>>`
                SELECT "id", "name", "kind"
                FROM "Category"
                WHERE "kind" = ${kind}::"CategoryKind"
                  AND lower(btrim(regexp_replace(normalize("name", NFC), '\s+', ' ', 'g'))) = ${normalizedKey}
                  AND "id" <> ${ignoreId}
                LIMIT 1
            `
            : await prisma.$queryRaw<Array<{ id: string; name: string; kind: CategoryKind }>>`
                SELECT "id", "name", "kind"
                FROM "Category"
                WHERE "kind" = ${kind}::"CategoryKind"
                  AND lower(btrim(regexp_replace(normalize("name", NFC), '\s+', ' ', 'g'))) = ${normalizedKey}
                LIMIT 1
            `;

        return rows[0] ?? null;
    },

    async create(data: Prisma.CategoryCreateInput): Promise<AdminCategoryRecord> {
        return prisma.category.create({
            data,
            include: adminCategoryInclude
        });
    },

    async update(id: string, data: Prisma.CategoryUpdateInput): Promise<AdminCategoryRecord> {
        return prisma.category.update({
            where: { id },
            data,
            include: adminCategoryInclude
        });
    },

    async delete(id: string): Promise<CategoryRecord> {
        return prisma.category.delete({ where: { id } });
    },

    async countReferences(id: string): Promise<CategoryReferenceCounts> {
        const [products, ingredients, shelfLifeRules] = await Promise.all([
            prisma.product.count({ where: { categoryId: id } }),
            prisma.ingredient.count({ where: { categoryId: id } }),
            prisma.purchaseShelfLifeRule.count({ where: { categoryId: id } })
        ]);

        return { products, ingredients, shelfLifeRules };
    }
};
