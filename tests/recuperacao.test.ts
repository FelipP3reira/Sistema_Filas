import { describe, expect, it } from 'vitest';

import { Fila } from '../src/fila/fila.js';
import { redis } from '../src/shared/redis/cliente.js';

function dormir(ms: number): Promise<void> {
  return new Promise((resolver) => setTimeout(resolver, ms));
}

describe('recuperação por lease expirado', () => {
  it('devolve para a fila um job cujo worker "caiu" (lease vencido)', async () => {
    const fila = new Fila('r', redis);
    const enfileirado = await fila.enfileirar('tarefa', { x: 1 }, { maxTentativas: 5 });

    // Reserva com lease curto e NÃO conclui — simula o worker morrendo.
    const reservado = await fila.reservar(30);
    expect(reservado?.id).toBe(enfileirado.id);
    expect(await redis.zcard(fila.chaves.processando)).toBe(1);

    await dormir(50); // lease vence

    const recuperados = await fila.recuperarExpirados();
    expect(recuperados).toBe(1);
    expect(await redis.zcard(fila.chaves.processando)).toBe(0);
    expect(await redis.zcard(fila.chaves.prontos)).toBe(1);

    // Volta a ser reservável, agora na 2ª tentativa.
    const denovo = await fila.reservar(30);
    expect(denovo?.id).toBe(enfileirado.id);
    expect(denovo?.tentativas).toBe(2);
  });

  it('não mexe em jobs cujo lease ainda está válido', async () => {
    const fila = new Fila('r', redis);
    await fila.enfileirar('tarefa', {});
    await fila.reservar(10_000); // lease longo

    expect(await fila.recuperarExpirados()).toBe(0);
    expect(await redis.zcard(fila.chaves.processando)).toBe(1);
  });

  it('manda para a DLQ quando o lease vence e as tentativas se esgotaram', async () => {
    const fila = new Fila('r', redis);
    const job = await fila.enfileirar('tarefa', {}, { maxTentativas: 1 });

    await fila.reservar(30); // tentativas = 1 (== max)
    await dormir(50);

    expect(await fila.recuperarExpirados()).toBe(1);
    expect(await redis.llen(fila.chaves.dlq)).toBe(1);
    const morto = await fila.buscarJob(job.id);
    expect(morto?.estado).toBe('morto');
  });
});
