import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    setupFiles: ['tests/setup.ts'],
    // Os testes compartilham o Redis; rodar arquivos em paralelo geraria corrida
    // na limpeza entre eles.
    fileParallelism: false,
    env: {
      NODE_ENV: 'test',
      // DB 1 do Redis, separado do dev (DB 0).
      REDIS_URL: 'redis://localhost:6382/1',
    },
  },
});
