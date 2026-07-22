export async function txHash(userId: string, contaId: string, data: string, valor: number, descricao: string): Promise<string> {
  const s = `${userId}|${contaId}|${data}|${valor.toFixed(2)}|${descricao.trim().toLowerCase()}`
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export type OrigemLite = { id: string; remetente: string | null; assunto_contem: string | null; anexo: string | null }

const words = (s: string) => (s || '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3)

export function matchOrigem(
  msg: { from: string; subject: string; anexos: string[] }, origens: OrigemLite[],
): OrigemLite | null {
  const from = (msg.from || '').toLowerCase()
  const subj = (msg.subject || '').toLowerCase()
  const exts = msg.anexos.map((a) => a.toLowerCase().split('.').pop() || '')
  for (const o of origens) {
    if (o.remetente && !from.includes(o.remetente.toLowerCase())) continue
    if (o.assunto_contem && !words(o.assunto_contem).every((w) => subj.includes(w))) continue
    if (o.anexo && o.anexo !== 'qualquer' && !exts.includes(o.anexo.toLowerCase())) continue
    return o
  }
  return null
}
