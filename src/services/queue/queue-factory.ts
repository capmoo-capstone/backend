import {
  createBullQueue,
  createBullWorker,
  QueueInstance,
} from '../../config/bullmq';

export const defineQueue = <T>(name: string) => {
  let queue: QueueInstance<T> | null = null;

  return {
    name,
    getQueue: () => {
      queue ??= createBullQueue<T>(name);
      return queue;
    },
    startWorker: (processor: (data: T) => Promise<unknown>) =>
      createBullWorker<T>(name, async (job) => {
        await processor(job.data);
      }),
  };
};
