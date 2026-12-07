import type { ScheduledEmailJob } from './email.queue';

export const getScheduleWindow = (now = new Date()) =>
  now.toISOString().slice(0, 10);

export const scheduledEmailJobId = (
  job: ScheduledEmailJob,
  window = getScheduleWindow()
) => `scheduled-${job.kind}-${window}`;
