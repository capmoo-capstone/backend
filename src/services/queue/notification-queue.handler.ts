import { publishPendingNotificationOutbox } from '../notification/notification-core.service';
import { deleteExpiredNotifications } from '../notification/notification-query.service';
import type { NotificationQueueJob } from './notification-queue.service';

export const processNotificationQueueJob = async (
  job: NotificationQueueJob
) => {
  switch (job.kind) {
    case 'outbox-flush':
      await publishPendingNotificationOutbox();
      return;
    case 'cleanup':
      await deleteExpiredNotifications();
      return;
  }
};
