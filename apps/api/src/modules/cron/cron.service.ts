import { errorMessage, errorStatus } from '../../common/error-fields';
import * as cron from 'node-cron';
import { productRepository } from '../product/product.repository';
import { purge } from '../product/product.service';
import { runProductImageCleanup } from '../product/product-image.service';
import { scanInventoryViaAgentService } from '../agent/agent.client';

// Inventory scan is now owned by apps/agent worker only.
// This function is kept for manual/startup triggers via RUN_CRON_ON_START.
export const runInventoryScan = async () => {
  console.log('Running inventory scan (manual trigger from API)...');
  try {
    await scanInventoryViaAgentService({ triggerType: "SCHEDULED_CRON_SCAN" });
    console.log('Inventory scan completed.');
  } catch (error) {
    console.error(`Inventory scan failed: ${errorMessage(error)}`);
  }
};

export const runProductPurge = async () => {
  try {
    const productsToPurge = await productRepository.findExpiredPendingDeleteProducts(new Date());

    let purgedCount = 0;
    let blockedCount = 0;
    let failedCount = 0;
    const blockedIds: string[] = [];

    for (const product of productsToPurge) {
      try {
        await purge(product.id);
        purgedCount++;
      } catch (error) {
        if (errorStatus(error, 'statusCode') === 409 || errorStatus(error, 'status') === 409 || errorMessage(error)?.includes('đã phát sinh')) {
          blockedCount++;
          blockedIds.push(product.id);
        } else {
          failedCount++;
        }
      }
    }

    console.log(`Product purge cron summary:
- Expired pending delete: ${productsToPurge.length}
- Purged: ${purgedCount}
- Blocked by related data: ${blockedCount}
- Failed by unexpected error: ${failedCount}`);

    if (blockedIds.length > 0) {
      console.log(`Blocked product ids: ${blockedIds.join(', ')}`);
    }
  } catch (error) {
    console.error(`Product purge cron failed unexpectedly: ${errorMessage(error)}`);
  }
};

export const scheduleProductPurgeCron = () => {
  const enabled = process.env.ENABLE_PRODUCT_PURGE_CRON !== 'false';
  const schedule = process.env.PRODUCT_PURGE_CRON_SCHEDULE || '0 0 * * *';

  if (enabled) {
    cron.schedule(schedule, runProductPurge);
    console.log(`Scheduled product purge cron: ${schedule}`);
  }
};

export const scheduleJobs = async () => {
  // Inventory scan cron is now handled exclusively by apps/agent worker.
  // API schedules product purge cron and product image cleanup cron.
  scheduleProductPurgeCron();
  cron.schedule('*/5 * * * *', runProductImageCleanup, { noOverlap: true });

  if (process.env.RUN_CRON_ON_START === 'true') {
    console.log('RUN_CRON_ON_START=true, executing crons immediately...');
    runProductPurge();
    runInventoryScan();
  }
};
