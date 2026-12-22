import type { Prisma, SystemSetting } from '@cafe-project/database';
import { prisma } from '@cafe-project/database';

export const internalAgentSettingPrefixes = ['agent.workflow.checkpoint.', 'agent.purchasing.continuation.', 'agent.inventory-alert.', 'agent.inventory-scan.'];

export type SystemSettingRecord = SystemSetting;

export const systemSettingRepository = {
    async findMany(keys: string[]): Promise<SystemSettingRecord[]> {
        return prisma.systemSetting.findMany({
            where: { key: { in: keys } },
            orderBy: { key: 'asc' }
        });
    },

    async findByKey(key: string): Promise<SystemSettingRecord | null> {
        return prisma.systemSetting.findUnique({ where: { key } });
    },

    async withEmailActivationLock<T>(
        work: (tx: Prisma.TransactionClient, hasAccountTable: boolean) => Promise<T>
    ): Promise<T> {
        return prisma.$transaction(async (tx) => {
            await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('po-email-account-activation'))::text`;
            // A missing legacy table would abort the transaction even if P2021 is caught.
            const [table] = await tx.$queryRaw<{ present: boolean }[]>`
                SELECT to_regclass('"PurchaseOrderEmailAccount"') IS NOT NULL AS present
            `;
            return work(tx, table.present);
        });
    },

    async upsert(key: string, value: string, client: Pick<Prisma.TransactionClient, 'systemSetting'> = prisma): Promise<SystemSettingRecord> {
        return client.systemSetting.upsert({
            where: { key },
            update: { value },
            create: { key, value }
        });
    }
};
