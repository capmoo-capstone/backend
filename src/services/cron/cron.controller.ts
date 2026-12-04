import { Request, Response } from 'express';
import { runtimeConfig } from '../../config/runtime';
import { runWithCronLock } from './cron-lock.service';
import { triggerScheduledCronTask } from './cron-task.service';
import { DirectCronJob, runDirectCronTask } from './direct-cron.service';

const sendCronResponse = async (
  job: DirectCronJob,
  queueTask: () => Promise<{
    message: string;
    queued?: boolean;
    skipped?: boolean;
  }>,
  res: Response
) => {
  // #swagger.tags = ['Cron']
  // #swagger.security = [{ bearerAuth: [] }]
  if (runtimeConfig.cronExecutionMode === 'direct') {
    const result = await runDirectCronTask(job);
    return res.status(200).json({
      status: 'success',
      message: result.message,
      direct: true,
      skipped: result.skipped,
    });
  }

  const lock = await runWithCronLock(job, queueTask);
  if (!lock.acquired) {
    return res.status(200).json({
      status: 'success',
      message: `${job} is already being queued`,
      skipped: true,
    });
  }

  return res.status(200).json({
    status: 'success',
    message: lock.value.message,
    queued: lock.value.queued ?? true,
    skipped: lock.value.skipped ?? false,
  });
};

export const sendDailySummaryEmail = async (_req: Request, res: Response) =>
  sendCronResponse(
    'daily-summary-email',
    () => triggerScheduledCronTask({ kind: 'daily-summary-email' }),
    res
  );

export const sendContractCommitteeReminderEmail = async (
  _req: Request,
  res: Response
) =>
  sendCronResponse(
    'contract-committee-reminders',
    () => triggerScheduledCronTask({ kind: 'contract-committee-reminders' }),
    res
  );
