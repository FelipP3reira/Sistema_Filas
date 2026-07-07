import { describe, expect, it } from 'vitest';

import { Fila } from '../src/fila/fila.js';
import { Worker } from '../src/fila/worker.js';
import { redis } from '../src/shared/redis/cliente.js';

function dormir(ms: number): Promise<void> {
  return new Promise((resolver) => setTimeout(resolver, ms));
}

async function aguardarAte(
  condicao: () => boolean | Promise<boolean>,
  timeoutMs = 3000,
): Promise<void> {
  const fim = Date.now() + timeoutMs;
  while (Date.now() < fim) {
    if (await condicao()) {
      return;
    }
    await dormir(15);
  }
  throw new Error('timeout aguardando a condição');
}

describe('worker', () => {
  it('processa um job com sucesso e o remove da fila', async () => {
    const fila = new Fila('w', redis);
    const worker = new Worker(fila, { intervaloVazioMs: 10 });
    let processados = 0;
    worker.registrar('tarefa', () => {
      processados += 1;
    });

    const job = await fila.enfileirar('tarefa', { x: 1 });
    worker.iniciar();
    await aguardarAte(() => processados === 1);
    await worker.parar();

    expect(processados).toBe(1);
    expect(await fila.buscarJob(job.id)).toBeNull();
  });

  it('faz retry com backoff e acaba processando', async () => {
    const fila = new Fila('w', redis);
    const worker = new Worker(fila, { backoffBaseMs: 10, intervaloVazioMs: 10 });
    let tentativas = 0;
    worker.registrar('instavel', () => {
      tentativas += 1;
      if (tentativas < 3) {
        throw new Error('falhei de propósito');
      }
    });

    const job = await fila.enfileirar('instavel', {}, { maxTentativas: 5 });
    worker.iniciar();
    await aguardarAte(() => tentativas === 3, 5000);
    await aguardarAte(async () => (await fila.buscarJob(job.id)) === null, 5000);
    await worker.parar();

    expect(tentativas).toBe(3);
  });

  it('manda para a DLQ ao esgotar as tentativas', async () => {
    const fila = new Fila('w', redis);
    const worker = new Worker(fila, { backoffBaseMs: 10, intervaloVazioMs: 10 });
    let tentativas = 0;
    worker.registrar('quebrado', () => {
      tentativas += 1;
      throw new Error('sempre falha');
    });

    const job = await fila.enfileirar('quebrado', {}, { maxTentativas: 2 });
    worker.iniciar();
    await aguardarAte(async () => (await redis.llen(fila.chaves.dlq)) === 1, 5000);
    await worker.parar();

    expect(tentativas).toBe(2);
    const morto = await fila.buscarJob(job.id);
    expect(morto?.estado).toBe('morto');
    expect(morto?.ultimoErro).toContain('sempre falha');
  });

  it('processa um job agendado só depois do delay', async () => {
    const fila = new Fila('w', redis);
    const worker = new Worker(fila, { intervaloVazioMs: 10 });
    let processado = false;
    worker.registrar('depois', () => {
      processado = true;
    });

    await fila.enfileirar('depois', {}, { delayMs: 150 });
    worker.iniciar();

    await dormir(60);
    expect(processado).toBe(false);

    await aguardarAte(() => processado, 3000);
    await worker.parar();
    expect(processado).toBe(true);
  });

  it('processa em paralelo com concorrência > 1', async () => {
    const fila = new Fila('w', redis);
    const worker = new Worker(fila, { concorrencia: 4, intervaloVazioMs: 10 });
    let processados = 0;
    worker.registrar('lote', async () => {
      await dormir(20);
      processados += 1;
    });

    for (let i = 0; i < 8; i += 1) {
      await fila.enfileirar('lote', { i });
    }
    worker.iniciar();
    await aguardarAte(() => processados === 8, 5000);
    await worker.parar();

    expect(processados).toBe(8);
  });
});
