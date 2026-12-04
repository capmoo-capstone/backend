import { publishPendingNotificationOutbox } from '../notification/notification-outbox.service';
import { deleteExpiredNotifications } from '../notification/notification-read.service';
import type { NotificationQueueJob } from './notification.queue';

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
