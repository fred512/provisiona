// Conciliação: conta a pagar (bills) × débito no extrato de conta (lancamentos).
// Uma conta não paga vira paga quando há exatamente UM débito ainda não usado com o
// mesmo valor (±R$ 0,01) entre vencimento−10 e vencimento+5 dias. Ambíguo = não mexe.

export type BillLite = { id: string; amount: number | null; due_date: string }
export type DebitoLite = { hash: string; valor: number; data: string; descricao: string }
export type Conciliacao = { billId: string; hash: string; data: string; valor: number; descricao: string }

const DAY = 86400000
const ms = (iso: string) => Date.parse(`${iso}T12:00:00Z`)

export function conciliar(bills: BillLite[], debitos: DebitoLite[], usados: Set<string>): Conciliacao[] {
  const out: Conciliacao[] = []
  const usadas = new Set(usados)
  // Vencimento mais antigo primeiro: mensalidades iguais em meses seguidos pegam o débito certo.
  for (const b of [...bills].sort((x, y) => x.due_date.localeCompare(y.due_date))) {
    if (!(Number(b.amount) > 0)) continue
    const due = ms(b.due_date)
    const hits = debitos.filter((d) =>
      !usadas.has(d.hash) &&
      Math.abs(d.valor - Number(b.amount)) <= 0.01 &&
      ms(d.data) >= due - 10 * DAY && ms(d.data) <= due + 5 * DAY)
    if (hits.length !== 1) continue
    const d = hits[0]
    usadas.add(d.hash)
    out.push({ billId: b.id, hash: d.hash, data: d.data, valor: d.valor, descricao: d.descricao })
  }
  return out
}
