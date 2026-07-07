import { describe, expect, it } from 'vitest';

import { Fila } from '../src/fila/fila.js';
import { redis } from '../src/shared/redis/cliente.js';

async function jogarNaDlq(fila: Fila, tipo = 'x'): Promise<string> {
  const job = await fila.enfileirar(tipo, {}, { maxTentativas: 1 });
  await fila.reservar(1000);
  await fila.falhar(job.id, 0, 'estourou');
  return job.id;
}

describe('observabilidade', () => {
  it('estatísticas refletem cada estado', async () => {
    const fila = new Fila('obs', redis);
    await fila.enfileirar('a', {});
    await fila.enfileirar('c', {});
    await fila.enfileirar('b', {}, { delayMs: 60_000 });
    await fila.reservar(10_000);

    expect(await fila.estatisticas()).toEqual({
      prontos: 1,
      agendados: 1,
      processando: 1,
      dlq: 0,
    });
  });

  it('lista e reprocessa um job da DLQ', async () => {
    const fila = new Fila('obs', redis);
    const id = await jogarNaDlq(fila);

    const mortos = await fila.listarDlq();
    expect(mortos).toHaveLength(1);
    expect(mortos[0]?.id).toBe(id);
    expect(mortos[0]?.estado).toBe('morto');

    expect(await fila.reprocessar(id)).toBe(true);
    const stats = await fila.estatisticas();
    expect(stats.dlq).toBe(0);
    expect(stats.prontos).toBe(1);

    const voltou = await fila.buscarJob(id);
    expect(voltou?.estado).toBe('aguardando');
    expect(voltou?.tentativas).toBe(0);
  });

  it('reprocessar devolve false para id fora da DLQ', async () => {
    const fila = new Fila('obs', redis);
    expect(await fila.reprocessar('nao-existe')).toBe(false);
  });

  it('limpa a DLQ inteira', async () => {
    const fila = new Fila('obs', redis);
    await jogarNaDlq(fila, 'x');
    await jogarNaDlq(fila, 'y');

    expect(await fila.limparDlq()).toBe(2);
    expect((await fila.estatisticas()).dlq).toBe(0);
  });
});
