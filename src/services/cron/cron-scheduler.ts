import { runtimeConfig } from '../../config/runtime';
import { CronJobKind } from './cron-jobs';
import { CronTriggerResult } from './cron-jobs.util';
import { enqueueCronJob, executeCronJobDirect } from './cron.service';

// One entry point for both execution modes; callers never branch on mode.
export const triggerCron = async (
  kind: CronJobKind
): Promise<CronTriggerResult> => {
  if (runtimeConfig.cronExecutionMode === 'direct') {
    const result = await executeCronJobDirect(kind);
    return { ...result, direct: true };
  }

  return enqueueCronJob({ kind });
};
