import { describe, expect, it } from 'vitest';

import { Fila } from '../src/fila/fila.js';
import { redis } from '../src/shared/redis/cliente.js';

const fila = new Fila('testes', redis);

describe('núcleo da fila', () => {
  it('enfileira e reserva um job', async () => {
    const enfileirado = await fila.enfileirar('enviar-email', { para: 'a@b.com' });
    expect(enfileirado.estado).toBe('aguardando');

    const reservado = await fila.reservar(5000);
    expect(reservado).not.toBeNull();
    expect(reservado?.id).toBe(enfileirado.id);
    expect(reservado?.estado).toBe('processando');
    expect(reservado?.tentativas).toBe(1);
    expect(reservado?.payload).toEqual({ para: 'a@b.com' });
  });

  it('reservar devolve null quando a fila está vazia', async () => {
    expect(await fila.reservar(5000)).toBeNull();
  });

  it('idempotência: a mesma chave não gera dois jobs', async () => {
    const primeiroEnvio = await fila.enfileirar('x', { n: 1 }, { idempotencia: 'k1' });
    const segundoEnvio = await fila.enfileirar('x', { n: 2 }, { idempotencia: 'k1' });

    expect(segundoEnvio.id).toBe(primeiroEnvio.id);
    expect(segundoEnvio.payload).toEqual({ n: 1 });

    expect(await fila.reservar(5000)).not.toBeNull();
    expect(await fila.reservar(5000)).toBeNull();
  });

  it('respeita a prioridade (menor número primeiro)', async () => {
    await fila.enfileirar('x', { qual: 'baixa' }, { prioridade: 20 });
    await fila.enfileirar('x', { qual: 'alta' }, { prioridade: 5 });

    const primeiro = await fila.reservar(5000);
    expect(primeiro?.payload).toEqual({ qual: 'alta' });
  });

  it('job agendado (delay) não fica disponível na hora', async () => {
    await fila.enfileirar('x', {}, { delayMs: 60_000 });

    expect(await fila.reservar(5000)).toBeNull();
    expect(await redis.zcard(fila.chaves.agendados)).toBe(1);
    expect(await redis.zcard(fila.chaves.prontos)).toBe(0);
  });
});
