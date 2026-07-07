import { Fila } from '../fila/fila.js';
import { criarRedis } from '../shared/redis/cliente.js';

const USO = `Uso: npm run cli -- <comando> <fila> [args]

Comandos:
  stats <fila>              contadores (prontos, agendados, processando, dlq)
  dlq <fila>                lista os jobs na dead-letter
  reprocessar <fila> <id>   devolve um job da DLQ para a fila
  limpar-dlq <fila>         esvazia a DLQ
`;

async function principal(): Promise<void> {
  const [comando, nomeFila, ...resto] = process.argv.slice(2);

  if (!comando || !nomeFila) {
    console.info(USO);
    process.exitCode = 1;
    return;
  }

  const redis = criarRedis();
  const fila = new Fila(nomeFila, redis);

  try {
    await executar(comando, fila, resto);
  } catch (erro) {
    console.error(erro);
    process.exitCode = 1;
  } finally {
    // disconnect() encerra na hora; quit() pode pendurar a CLI esperando a
    // resposta do QUIT.
    redis.disconnect();
  }
}

async function executar(comando: string, fila: Fila, resto: string[]): Promise<void> {
  switch (comando) {
    case 'stats': {
      const s = await fila.estatisticas();
      console.info(`Fila "${fila.nome}":`);
      console.info(`  prontos:     ${s.prontos}`);
      console.info(`  agendados:   ${s.agendados}`);
      console.info(`  processando: ${s.processando}`);
      console.info(`  dlq:         ${s.dlq}`);
      return;
    }
    case 'dlq': {
      const mortos = await fila.listarDlq();
      if (mortos.length === 0) {
        console.info('DLQ vazia.');
        return;
      }
      console.info(`${mortos.length} job(s) na DLQ:`);
      for (const job of mortos) {
        console.info(
          `  ${job.id}  [${job.tipo}]  tentativas=${job.tentativas}  erro="${job.ultimoErro ?? ''}"`,
        );
      }
      return;
    }
    case 'reprocessar': {
      const id = resto[0];
      if (!id) {
        console.error('Informe o id do job: reprocessar <fila> <id>');
        process.exitCode = 1;
        return;
      }
      const ok = await fila.reprocessar(id);
      console.info(ok ? `Job ${id} devolvido à fila.` : `Job ${id} não estava na DLQ.`);
      return;
    }
    case 'limpar-dlq': {
      const removidos = await fila.limparDlq();
      console.info(`DLQ esvaziada (${removidos} job(s) removidos).`);
      return;
    }
    default:
      console.error(`Comando desconhecido: ${comando}\n\n${USO}`);
      process.exitCode = 1;
  }
}

await principal();
