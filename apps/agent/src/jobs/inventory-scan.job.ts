import cron from 'node-cron';
import { agentService } from '../services/agent.service';
import { logger } from '../utils/logger';
import { agentRepository } from '../repositories/agent.repository';

import { resolveLlmPlannerConfig } from '../integrations/llm/llm-planner';
import { runtimeEvent } from '../integrations/llm/demo-trace';

const register = async () => {
    const enabled = await agentRepository.getSettingValue('ai.enabled');
    if (enabled === 'false') {
        logger.info('AI Agent is disabled via setting. Skipping inventory scan cron schedule.');
        return;
    }

    let cronExpression = await agentRepository.getSettingValue('ai.scanCron');

    if (!cronExpression || !cron.validate(cronExpression) || cronExpression.trim().split(/\s+/).length !== 5) {
        logger.warn(`Invalid ai.scanCron setting, fallback to default: 5 0 * * *`);
        cronExpression = '5 0 * * *';
    }

    const timezone = 'Asia/Ho_Chi_Minh';
    let llm;
    try {
        const { provider, model } = resolveLlmPlannerConfig();
        llm = { provider, model };
    } catch { llm = { status: 'UNCONFIGURED_OR_INVALID' }; }

    let busy = false;
    const task = cron.schedule(cronExpression, async () => {
        if (busy) return;
        busy = true;
        logger.info('Scheduled inventory scan triggered.');
        try {
            await agentService.runScan('SCHEDULED');
        } catch (err) {
            logger.error('Error running scheduled inventory scan:', err);
        } finally {
            busy = false;
        }
    }, { timezone });
    runtimeEvent('SYSTEM', 'CRON_REGISTERED', { cronExpression, timezone, database: 'CONNECTED', llm });
    return task;
};

let registration: ReturnType<typeof register> | undefined;
export const initInventoryScanJob = () => registration ??= register().catch(error => {
    registration = undefined;
    throw error;
});
