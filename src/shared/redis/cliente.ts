import { Redis } from 'ioredis';

import { config } from '../../config/env.js';

// maxRetriesPerRequest: null deixa comandos bloqueantes (BZPOPMIN) esperarem
// sem serem cortados — os workers dependem disso.
export function criarRedis(url: string = config.REDIS_URL): Redis {
  return new Redis(url, { maxRetriesPerRequest: null });
}

export const redis = criarRedis();
