const ONE_DAY_SECONDS = 24 * 60 * 60;

export const scheduledJobOptions = (jobId: string) => ({
  jobId,
  attempts: 3,
  backoff: { type: 'exponential', delay: 5_000 },
  // Keep completed jobs for a full day so the deterministic jobId keeps
  // deduplicating same-window triggers even when the queue is busy.
  removeOnComplete: { age: ONE_DAY_SECONDS, count: 1000 },
  removeOnFail: 1000,
});

export const onceJobOptions = (jobId: string) => ({
  jobId,
  removeOnComplete: 1000,
});

export const repeatJobOptions = (jobId: string, everyMs: number) => ({
  jobId,
  repeat: { every: everyMs },
  removeOnComplete: 1000,
});
