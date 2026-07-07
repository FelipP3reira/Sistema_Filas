import { afterAll, beforeEach } from 'vitest';

import { redis } from '../src/shared/redis/cliente.js';

beforeEach(async () => {
  await redis.flushdb();
});

afterAll(async () => {
  await redis.quit();
});
