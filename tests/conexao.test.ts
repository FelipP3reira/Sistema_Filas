import { describe, expect, it } from 'vitest';

import { criarRedis } from '../src/shared/redis/cliente.js';

describe('conexão com o Redis', () => {
  it('responde ao ping', async () => {
    const redis = criarRedis();
    expect(await redis.ping()).toBe('PONG');
    await redis.quit();
  });
});
