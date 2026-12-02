import { prisma } from '@cafe-project/database';
async function isolatedCrashAfterCommit(seam: 'BEFORE_PROPOSAL' | 'PROPOSAL' | 'PR'): Promise<void> {
    const beforeProposal = seam === 'BEFORE_PROPOSAL' &&
        process.env.AGENT_GRAPH_E2E_KILL_BEFORE_PROPOSAL === 'YES';
    if (seam === 'BEFORE_PROPOSAL' ? !beforeProposal :
        process.env.AGENT_GRAPH_E2E_KILL_AFTER_COMMIT !== seam) return;
    const expectedName = process.env.AGENT130_GRAPH_PR_DB ?? '';
    const expectedOid = process.env.AGENT130_GRAPH_PR_OID ?? '';
    let dbName = '';
    try { dbName = decodeURIComponent(new URL(process.env.DATABASE_URL ?? '').pathname.slice(1)); }
    catch { throw new Error('GRAPH_CRASH_TEST_ISOLATION_UNVERIFIED'); }
    if (process.env.NODE_ENV !== 'test' ||
        process.env.AGENT130_SEVEN_STRICT !== 'YES' ||
        process.env.AGENT130_FULL_FLOW_ISOLATED !== 'YES' ||
        process.env.AGENT130_GRAPH_PR_CONFIRMED !== 'YES' ||
        !/^agent130_graph_pr_[a-f0-9]{12}$/.test(expectedName) ||
        dbName !== expectedName || !/^\d+$/.test(expectedOid)) {
        throw new Error('GRAPH_CRASH_TEST_ISOLATION_UNVERIFIED');
    }
    const [identity] = await prisma.$queryRaw<Array<{
        name: string; oid: string; role: string; owner: string; schema: string
    }>>`SELECT current_database() AS name,
        (SELECT oid::text FROM pg_database WHERE datname=current_database()) AS oid,
        current_user AS role, current_schema() AS schema,
        (SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname=current_database()) AS owner`;
    if (!identity || identity.name !== expectedName || identity.oid !== expectedOid ||
        identity.role !== 'agent130_graph_owner' ||
        identity.owner !== 'agent130_graph_owner' || identity.schema !== 'public') {
        throw new Error('GRAPH_CRASH_TEST_ISOLATION_UNVERIFIED');
    }
    process.kill(process.pid, 'SIGKILL');
    throw new Error('GRAPH_TEST_PROCESS_KILL_FAILED');
}

export function installPurchaseCrashHarness() {
    const client = require('../src/integrations/backend/purchase-proposal-client.ts');
    const submit = client.submitPurchaseProposal;
    const execute = client.executeApprovedPurchaseProposal;
    client.submitPurchaseProposal = async (...args: unknown[]) => {
        await isolatedCrashAfterCommit('BEFORE_PROPOSAL');
        const result = await submit(...args);
        await isolatedCrashAfterCommit('PROPOSAL');
        return result;
    };
    client.executeApprovedPurchaseProposal = async (...args: unknown[]) => {
        const result = await execute(...args);
        await isolatedCrashAfterCommit('PR');
        return result;
    };
}
