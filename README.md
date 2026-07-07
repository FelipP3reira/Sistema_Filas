# Sistema de Filas (job queue)

Uma fila de jobs escrita do zero sobre Redis — o objetivo foi **entender o
mecanismo**, não plugar uma lib pronta. Enfileiramento com prioridade, workers
concorrentes, retry com backoff, dead-letter, jobs agendados e recuperação de
crash são todos implementados aqui. O Redis entra só como storage; a lógica é
minha.

## Stack

- **Node + TypeScript** (ESM, modo estrito)
- **Redis** (`ioredis`) como storage
- **Scripts Lua** para atomicidade (é como as libs sérias garantem que dois
  workers não peguem o mesmo job)
- **Vitest** para os testes

## Como funciona (o desenho no Redis)

Cada fila usa estas chaves (com hash tag `{nome}` para o Redis Cluster manter
tudo no mesmo slot):

| Chave          | Estrutura   | Papel                                                                             |
| -------------- | ----------- | --------------------------------------------------------------------------------- |
| `prontos`      | ZSET        | jobs a processar; score = prioridade (menor primeiro), timestamp desempata (FIFO) |
| `agendados`    | ZSET        | delayed jobs e retries; score = quando ficam elegíveis                            |
| `processando`  | ZSET        | jobs reservados; score = deadline do **lease** (visibility timeout)               |
| `dlq`          | lista       | dead-letter: jobs que esgotaram as tentativas                                     |
| `job:{id}`     | string JSON | o job em si                                                                       |
| `idem:{chave}` | string      | dedup de enfileiramento por idempotência                                          |

**Toda operação é um script Lua atômico**: enfileirar, reservar (`ZPOPMIN` →
processando), promover (agendados vencidos → prontos), completar, falhar
(reagenda com backoff ou manda pra DLQ) e recuperar (lease vencido → volta pra
fila). Isso garante que dois workers nunca reservem o mesmo job e que nada fique
meio-gravado.

### Ciclo de um job

```
enfileirar → prontos ──reservar──> processando ──sucesso──> (apagado)
                 ▲                       │
                 │                       └──falha──> agendados (backoff) ──promove──> prontos
   promove       │                                      │
agendados ───────┘                                      └──sem tentativa──> DLQ

lease vencido (worker caiu): processando ──recupera──> prontos (ou DLQ)
```

## Semântica

**At-least-once com visibility timeout**, igual a filas gerenciadas (SQS):

- O enfileiramento é **idempotente por chave** — a mesma `idempotencia` nunca
  gera dois jobs.
- A reserva é atômica, então em operação normal um job não roda em duplicidade.
- Mas se um worker **cai** com o job em mãos, o lease expira e o job é
  reprocessado — pode rodar de novo. Por isso, **handlers idealmente
  idempotentes** (a fila garante a entrega, o efeito colateral é com você).

## Como rodar

Pré-requisitos: Node 20+ e Docker.

```bash
cp .env.example .env
docker compose up -d        # Redis na porta 6382
npm install
npm test                    # a suíte roda contra o Redis
```

### Usando como biblioteca

```ts
import { criarRedis } from './src/shared/redis/cliente.js';
import { Fila } from './src/fila/fila.js';
import { Worker } from './src/fila/worker.js';

const redis = criarRedis();
const fila = new Fila('emails', redis);

// produtor (payload tipado, prioridade, delay, idempotência)
await fila.enfileirar('boas-vindas', { usuarioId: 42 }, { prioridade: 5 });
await fila.enfileirar('lembrete', { usuarioId: 42 }, { delayMs: 60_000 });

// worker
const worker = new Worker(fila, { concorrencia: 4, backoffBaseMs: 1000 });
worker.registrar<{ usuarioId: number }>('boas-vindas', async (job) => {
  await enviarEmail(job.payload.usuarioId);
});
worker.iniciar();
```

### CLI de observabilidade

```bash
npm run cli -- stats emails             # contadores por estado
npm run cli -- dlq emails               # lista os jobs mortos
npm run cli -- reprocessar emails <id>  # devolve um job da DLQ para a fila
npm run cli -- limpar-dlq emails        # esvazia a DLQ
```

## Essa implementação vs BullMQ vs SQS

A pergunta certa não é "qual é melhor", é "o que o projeto precisa".

**Esta implementação caseira** existe para _aprender_. Ela tem o essencial —
prioridade, retry com backoff, DLQ, delayed, idempotência, recuperação de lease
— e mostra que a mágica é ZSET + scripts Lua. **Em produção eu não usaria**: falta
o que uma lib madura já resolveu (rate limiting, jobs repetíveis via cron,
métricas, painel pronto, testes de anos em produção, tratamento de mil edge
cases de Redis).

**BullMQ** — se o stack é Node + Redis, é a escolha de produção. Por baixo faz
exatamente o que fiz aqui (Redis + Lua para atomicidade), mas com muito mais:
grupos, rate limiting, repeatable jobs, flows (dependências entre jobs),
eventos, e o Bull Board de dashboard. Escolho quando já tenho Redis e quero
controle fino sobre a fila dentro da aplicação.

**Amazon SQS** — quando eu **não quero gerenciar infraestrutura**. É totalmente
gerenciado, escala sem eu pensar, é durável e multi-linguagem. O custo: menos
recursos (não tem prioridade nativa; ordenação só nas filas FIFO, com throughput
menor), latência de rede a cada operação, e você paga por requisição. Escolho em
ambientes serverless/AWS, quando a fila cruza serviços/times, ou quando "não ter
um Redis pra cuidar" vale mais que os recursos extras.

Resumo: **SQS** para não gerenciar nada e escala elástica; **BullMQ** para
controle e recursos ricos com Redis próprio; **esta aqui** para entender como
os dois funcionam por dentro.

## Qualidade

- **Payload tipado** com generics; opções validáveis.
- **Atomicidade** via Lua — sem race entre workers, sem comando montado por
  concatenação insegura.
- **Config em `.env`** (`REDIS_URL`), com `.env.example` versionado.
- **Testes** cobrindo idempotência, prioridade, delayed, retry com backoff, ida
  para a DLQ, concorrência e recuperação por lease expirado.

## Estrutura

```
src/
  fila/
    tipos.ts     Job, opções de enfileiramento
    chaves.ts    mapa único das chaves no Redis
    scripts.ts   os scripts Lua atômicos (o coração)
    fila.ts      produtor + operações da fila
    worker.ts    workers concorrentes com o ciclo completo
  cli/index.ts   CLI de observabilidade
  shared/redis/  client
  config/        env validado
tests/           integração contra o Redis
```
