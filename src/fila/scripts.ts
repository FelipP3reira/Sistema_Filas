import type { Redis } from 'ioredis';

// Cada operação do mecanismo é um script Lua: roda atômico no Redis, então
// dois workers nunca enxergam o mesmo job "livre" ao mesmo tempo e o produtor
// nunca meio-grava um job.

// KEYS: [idempotencia, job, prontos, agendados]
// ARGV: [id, jobJson, score, processarApos, agora]
// Devolve o id efetivo: o novo, ou o do job já existente para a mesma chave.
const ENFILEIRAR = `
local existente = redis.call('GET', KEYS[1])
if existente then
  return existente
end
redis.call('SET', KEYS[1], ARGV[1])
redis.call('SET', KEYS[2], ARGV[2])
if tonumber(ARGV[4]) > tonumber(ARGV[5]) then
  redis.call('ZADD', KEYS[4], ARGV[4], ARGV[1])
else
  redis.call('ZADD', KEYS[3], ARGV[3], ARGV[1])
end
return ARGV[1]
`;

// KEYS: [prontos, processando, prefixoJob]
// ARGV: [leaseDeadline]
// Tira o job mais prioritário de prontos e o põe em processando com deadline
// de lease. Devolve o JSON do job (atualizado) ou nil se a fila está vazia.
const RESERVAR = `
local pop = redis.call('ZPOPMIN', KEYS[1])
if #pop == 0 then
  return nil
end
local id = pop[1]
local chaveJob = KEYS[3] .. id
local cru = redis.call('GET', chaveJob)
if not cru then
  return nil
end
local job = cjson.decode(cru)
job['estado'] = 'processando'
job['tentativas'] = job['tentativas'] + 1
local atualizado = cjson.encode(job)
redis.call('SET', chaveJob, atualizado)
redis.call('ZADD', KEYS[2], ARGV[1], id)
return atualizado
`;

export interface RedisComScripts extends Redis {
  filaEnfileirar(
    chaveIdem: string,
    chaveJob: string,
    prontos: string,
    agendados: string,
    id: string,
    jobJson: string,
    score: string,
    processarApos: string,
    agora: string,
  ): Promise<string>;
  filaReservar(
    prontos: string,
    processando: string,
    prefixoJob: string,
    leaseDeadline: string,
  ): Promise<string | null>;
}

export function registrarScripts(redis: Redis): RedisComScripts {
  redis.defineCommand('filaEnfileirar', { numberOfKeys: 4, lua: ENFILEIRAR });
  redis.defineCommand('filaReservar', { numberOfKeys: 3, lua: RESERVAR });
  return redis as RedisComScripts;
}
