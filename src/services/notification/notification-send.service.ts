import {
  Notification,
  NotificationCategory,
  NotificationChannel,
  NotificationPriority,
  Prisma,
  UserRole,
} from '@prisma/client';
import { OPS_DEPT_ID } from '../../utils/constant';
import { NotFoundError } from '../../utils/errors';
import {
  activeDelegationWhere,
  activeUserWhere,
} from '../../utils/active-state';
import type {
  NotificationDispatchInput,
  PersistedNotificationResult,
  RoleScope,
  TxClient,
} from './notification.type';
import {
  notificationEmailTransport,
  type EmailDeliveryDraft,
} from '../email/email.service';
import {
  publishPendingNotificationOutbox,
  publishPersistedNotifications,
  queueNotificationOutboxEvent,
} from './notification-outbox.service';

const isUniqueConstraintError = (error: unknown) =>
  Boolean(
    error &&
    typeof error === 'object' &&
    'code' in error &&
    (error as { code?: string }).code === 'P2002'
  );

export const normalizePriorityRank = (priority: NotificationPriority) => {
  switch (priority) {
    case NotificationPriority.CRITICAL:
      return 0;
    case NotificationPriority.HIGH:
      return 1;
    case NotificationPriority.MEDIUM:
      return 2;
    case NotificationPriority.LOW:
    default:
      return 3;
  }
};

const toNullableJsonInput = (
  value?: Record<string, unknown> | null
): Prisma.InputJsonValue | Prisma.NullableJsonNullValueInput =>
  value ? (value as Prisma.InputJsonValue) : Prisma.JsonNull;

const buildNotificationMetadata = (input: NotificationDispatchInput) => ({
  ...(input.metadata ?? {}),
  notification_kind: input.kind,
});

export const getRoleRecipients = async (tx: TxClient, scope: RoleScope) => {
  const deptId = scope.dept_id ?? OPS_DEPT_ID;
  const directRoles = await tx.userOrganizationRole.findMany({
    where: {
      role: scope.role,
      dept_id: deptId,
      unit_id: scope.unit_id ?? null,
      user: activeUserWhere(),
    },
    select: {
      user: {
        select: {
          id: true,
          email: true,
          full_name: true,
        },
      },
    },
  });

  const delegatedUsers = await tx.userDelegation.findMany({
    where: {
      role: scope.role,
      unit_id: scope.unit_id ?? null,
      ...activeDelegationWhere(),
      delegatee: activeUserWhere(),
    },
    select: {
      delegatee: {
        select: {
          id: true,
          email: true,
          full_name: true,
        },
      },
    },
  });

  const merged = new Map<
    string,
    { id: string; email: string | null; full_name: string }
  >();

  directRoles?.forEach(({ user }) => merged.set(user.id, user));
  delegatedUsers?.forEach(({ delegatee }) =>
    merged.set(delegatee.id, delegatee)
  );

  return Array.from(merged.values());
};

export const getProjectContext = async (tx: TxClient, projectId: string) => {
  const project = await tx.project.findUnique({
    where: { id: projectId },
    select: {
      id: true,
      title: true,
      responsible_unit_id: true,
      created_by: true,
      assignee_procurement: {
        select: { id: true, full_name: true, email: true },
      },
      assignee_contract: {
        select: { id: true, full_name: true, email: true },
      },
      creator: {
        select: { id: true, full_name: true, email: true },
      },
    },
  });

  if (!project) {
    throw new NotFoundError('Project not found');
  }

  return project;
};

export const queueEmailDelivery = async (
  tx: TxClient,
  draft: EmailDeliveryDraft
) => {
  if (draft.dedupeKey) {
    const existing = await tx.notificationDelivery.findFirst({
      where: {
        user_id: draft.userId,
        channel: draft.channel,
        dedupe_key: draft.dedupeKey,
      },
      select: { id: true },
    });

    if (existing) {
      return existing;
    }
  }

  const result = await notificationEmailTransport.queue(draft);

  try {
    if (result.notificationDeliveryId) {
      return await tx.notificationDelivery.update({
        where: { id: result.notificationDeliveryId },
        data: { notification_id: draft.notificationId ?? null },
      });
    }

    return await tx.notificationDelivery.create({
      data: {
        notification_id: draft.notificationId ?? null,
        user_id: draft.userId,
        recipient_email: draft.recipientEmail || '',
        channel: draft.channel,
        email_type: draft.emailKind ?? 'NOTIFICATION',
        subject: draft.subject,
        body: draft.body,
        dedupe_key: draft.dedupeKey ?? null,
        status: result.status,
        status_at: result.sentAt ?? new Date(),
        provider_message_id: result.providerMessageId ?? null,
        error_message: result.errorMessage ?? null,
        sent_at: result.sentAt ?? null,
      },
    });
  } catch (error) {
    if (!draft.dedupeKey || !isUniqueConstraintError(error)) {
      throw error;
    }

    return tx.notificationDelivery.findFirst({
      where: {
        user_id: draft.userId,
        channel: draft.channel,
        dedupe_key: draft.dedupeKey,
      },
    });
  }
};

const upsertInAppNotification = async (
  tx: TxClient,
  userId: string,
  input: NotificationDispatchInput
) => {
  if (!tx.notification) {
    return null;
  }

  const updateExistingNotification = async () => {
    const existing = await tx.notification.findFirst({
      where: {
        user_id: userId,
        dedupe_key: input.dedupe_key,
      },
      orderBy: {
        created_at: 'desc',
      },
      select: { id: true, is_read: true },
    });

    if (!existing) {
      return null;
    }

    const notification = await tx.notification.update({
      where: { id: existing.id },
      data: {
        title: input.title,
        body: input.body,
        priority: input.priority,
        target_path: input.target_path ?? null,
        action_label: input.action_label ?? null,
        requires_action: input.requires_action ?? false,
        metadata: toNullableJsonInput(buildNotificationMetadata(input)),
        read_at: existing.is_read ? undefined : null,
        is_read: existing.is_read ? undefined : false,
      },
    });

    return {
      action: 'updated' as const,
      notification,
    };
  };

  if (input.dedupe_key) {
    const existing = await updateExistingNotification();
    if (existing) {
      return existing;
    }
  }

  let notification: Notification;
  try {
    notification = await tx.notification.create({
      data: {
        user_id: userId,
        actor_id: input.actor_id ?? null,
        project_id: input.project_id ?? null,
        category: input.category,
        priority: input.priority,
        title: input.title,
        body: input.body,
        target_path: input.target_path ?? null,
        action_label: input.action_label ?? null,
        requires_action: input.requires_action ?? false,
        dedupe_key: input.dedupe_key ?? null,
        metadata: toNullableJsonInput(buildNotificationMetadata(input)),
      },
    });
  } catch (error) {
    if (!input.dedupe_key || !isUniqueConstraintError(error)) {
      throw error;
    }

    const existing = await updateExistingNotification();
    if (!existing) {
      throw error;
    }

    return existing;
  }

  return {
    action: 'created' as const,
    notification,
  };
};

export const dispatchNotification = async (
  tx: TxClient,
  input: NotificationDispatchInput
): Promise<PersistedNotificationResult[]> => {
  const recipientIds = Array.from(new Set(input.recipient_ids)).filter(Boolean);
  if (recipientIds.length === 0) {
    return [];
  }

  const recipients =
    (await tx.user.findMany({
      where: { id: { in: recipientIds } },
      select: { id: true },
    })) ?? [];

  const persisted = await Promise.all(
    (recipients ?? []).map(async (recipient) => {
      const result = await upsertInAppNotification(tx, recipient.id, input);
      if (!result) return null;

      return {
        userId: recipient.id,
        action: result.action,
        notification: result.notification,
        unreadCount: 0,
      } satisfies PersistedNotificationResult;
    })
  );

  const finalResults = persisted.filter(
    (item): item is PersistedNotificationResult => Boolean(item)
  );

  if (finalResults.length === 0) {
    return [];
  }

  const unreadCounts = await tx.notification.groupBy({
    by: ['user_id'],
    where: {
      user_id: {
        in: finalResults.map((item) => item.userId),
      },
      is_read: false,
    },
    _count: {
      _all: true,
    },
  });

  const unreadCountByUserId = new Map(
    unreadCounts.map((item) => [item.user_id, item._count._all])
  );

  for (const item of finalResults) {
    item.unreadCount = unreadCountByUserId.get(item.userId) ?? 0;
    await queueNotificationOutboxEvent(tx, item);
  }

  return finalResults;
};

