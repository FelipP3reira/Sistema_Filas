// Mapa único das chaves no Redis. Tudo que o sistema guarda passa por aqui,
// então dá para auditar o layout inteiro num lugar só.
export interface ChavesFila {
  job(id: string): string;
  prontos: string;
  agendados: string;
  processando: string;
  dlq: string;
  idempotencia(chave: string): string;
}

export function chavesDaFila(nome: string): ChavesFila {
  const base = `fila:{${nome}}`;
  return {
    job: (id) => `${base}:job:${id}`,
    prontos: `${base}:prontos`,
    agendados: `${base}:agendados`,
    processando: `${base}:processando`,
    dlq: `${base}:dlq`,
    idempotencia: (chave) => `${base}:idem:${chave}`,
  };
}
