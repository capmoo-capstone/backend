import { Request, Response } from 'express';
import { CronJobKind } from './cron-jobs';
import { toCronResponseBody } from './cron-jobs.util';
import { triggerCron } from './cron-scheduler';

const sendCronResponse = async (kind: CronJobKind, res: Response) => {
  // #swagger.tags = ['Cron']
  // #swagger.security = [{ bearerAuth: [] }]
  const result = await triggerCron(kind);
  return res.status(200).json(toCronResponseBody(result));
};

export const triggerDailySummaryCron = async (_req: Request, res: Response) =>
  sendCronResponse('daily-summary-email', res);

export const triggerContractCommitteeReminderCron = async (
  _req: Request,
  res: Response
) => sendCronResponse('contract-committee-reminders', res);
