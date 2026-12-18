export type Regra = { padrao: string; categoria_id: string; ordem: number }

export function resolveCategoria(descricao: string, regras: Regra[]): string | null {
  for (const r of [...regras].sort((a, b) => a.ordem - b.ordem)) {
    try { if (new RegExp(r.padrao, 'i').test(descricao)) return r.categoria_id } catch { /* padrão inválido ignora */ }
  }
  return null
}
