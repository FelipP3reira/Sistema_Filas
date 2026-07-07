import { randomUUID } from 'node:crypto';

import type { Redis } from 'ioredis';

import { chavesDaFila, type ChavesFila } from './chaves.js';
import { registrarScripts, type RedisComScripts } from './scripts.js';
import {
  MAX_TENTATIVAS_PADRAO,
  PRIORIDADE_PADRAO,
  type Job,
  type OpcoesEnfileirar,
} from './tipos.js';

export class Fila {
  readonly nome: string;
  readonly chaves: ChavesFila;
  private readonly redis: RedisComScripts;

  constructor(nome: string, redis: Redis) {
    this.nome = nome;
    this.chaves = chavesDaFila(nome);
    this.redis = registrarScripts(redis);
  }

  async enfileirar<TPayload>(
    tipo: string,
    payload: TPayload,
    opcoes: OpcoesEnfileirar = {},
  ): Promise<Job<TPayload>> {
    const agora = Date.now();
    const job: Job<TPayload> = {
      id: randomUUID(),
      tipo,
      payload,
      prioridade: opcoes.prioridade ?? PRIORIDADE_PADRAO,
      tentativas: 0,
      maxTentativas: opcoes.maxTentativas ?? MAX_TENTATIVAS_PADRAO,
      estado: opcoes.delayMs ? 'agendado' : 'aguardando',
      criadoEm: agora,
      processarApos: agora + (opcoes.delayMs ?? 0),
      ultimoErro: null,
    };

    // Sem chave de idempotência, cada enfileiramento é um job próprio.
    const chaveIdem = this.chaves.idempotencia(opcoes.idempotencia ?? job.id);

    const idEfetivo = await this.redis.filaEnfileirar(
      chaveIdem,
      this.chaves.job(job.id),
      this.chaves.prontos,
      this.chaves.agendados,
      job.id,
      JSON.stringify(job),
      String(calcularScore(job.prioridade, agora)),
      String(job.processarApos),
      String(agora),
    );

    if (idEfetivo !== job.id) {
      // A chave de idempotência já tinha dono: devolve o job original.
      return (await this.buscarJob<TPayload>(idEfetivo))!;
    }
    return job;
  }

  async reservar<TPayload = unknown>(leaseMs: number): Promise<Job<TPayload> | null> {
    const cru = await this.redis.filaReservar(
      this.chaves.prontos,
      this.chaves.processando,
      this.chaves.job(''),
      String(Date.now() + leaseMs),
    );
    return cru ? (JSON.parse(cru) as Job<TPayload>) : null;
  }

  /** Move os agendados vencidos de volta para prontos. Devolve quantos moveu. */
  async promover(limite = 100): Promise<number> {
    return this.redis.filaPromover(
      this.chaves.agendados,
      this.chaves.prontos,
      this.chaves.job(''),
      String(Date.now()),
      String(limite),
    );
  }

  async completar(id: string): Promise<void> {
    await this.redis.filaCompletar(this.chaves.processando, this.chaves.job(id), id);
  }

  /** Devolve à fila os jobs cujo lease venceu (worker caiu). Retorna a contagem. */
  async recuperarExpirados(limite = 100): Promise<number> {
    return this.redis.filaRecuperar(
      this.chaves.processando,
      this.chaves.prontos,
      this.chaves.dlq,
      this.chaves.job(''),
      String(Date.now()),
      String(limite),
    );
  }

  /** Reagenda com backoff se ainda houver tentativa; senão manda para a DLQ. */
  async falhar(id: string, backoffMs: number, erro: string): Promise<'reagendado' | 'morto'> {
    const resultado = await this.redis.filaFalhar(
      this.chaves.processando,
      this.chaves.job(id),
      this.chaves.agendados,
      this.chaves.dlq,
      id,
      String(Date.now() + backoffMs),
      erro,
    );
    return resultado === 'morto' ? 'morto' : 'reagendado';
  }

  async buscarJob<TPayload = unknown>(id: string): Promise<Job<TPayload> | null> {
    const cru = await this.redis.get(this.chaves.job(id));
    return cru ? (JSON.parse(cru) as Job<TPayload>) : null;
  }
}

// Score de "prontos": prioridade domina, timestamp desempata (FIFO dentro da
// mesma prioridade). 1e13 > qualquer Date.now() atual, e prioridades usuais
// (< 900) mantêm o score dentro da precisão inteira do double.
function calcularScore(prioridade: number, criadoEm: number): number {
  return prioridade * 1e13 + criadoEm;
}
