import Redis, { RedisOptions } from 'ioredis';
import { runtimeConfig } from '../config/runtime';

let publisherClient: Redis | null = null;
let subscriberClient: Redis | null = null;

/**
 * Creates a standalone ioredis client configured from REDIS_URL, or null when unset.
 */
export const createRedisClient = (options: RedisOptions = {}): Redis | null => {
  if (!runtimeConfig.redisUrl) return null;

  return new Redis(runtimeConfig.redisUrl, {
    lazyConnect: true,
    ...options,
  });
};

export const getRedisPublisher = () => {
  publisherClient ??= createRedisClient({
    maxRetriesPerRequest: 1,
    enableOfflineQueue: true,
  });
  return publisherClient;
};

export const getRedisSubscriber = () => {
  subscriberClient ??= createRedisClient({
    maxRetriesPerRequest: null,
    enableOfflineQueue: false,
  });
  return subscriberClient;
};

export const closeRedisClients = async () => {
  await Promise.allSettled([publisherClient?.quit(), subscriberClient?.quit()]);
  publisherClient = null;
  subscriberClient = null;
};
