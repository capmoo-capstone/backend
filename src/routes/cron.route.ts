import { Router } from 'express';
import * as controller from '../services/cron/cron.controller';
import { protectCron } from '../middlewares/cron-auth';

const router = Router();

router.get(
  '/send-daily-summary-email',
  protectCron,
  controller.triggerDailySummaryCron
);
router.get(
  '/send-contract-committee-reminders',
  protectCron,
  controller.triggerContractCommitteeReminderCron
);

export default router;
