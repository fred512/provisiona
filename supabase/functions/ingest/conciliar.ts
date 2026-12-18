// Conciliação: conta a pagar (bills) × débito no extrato de conta (lancamentos).
// Uma conta não paga vira paga quando há exatamente UM débito ainda não usado com o
// mesmo valor (±R$ 0,01) entre vencimento−15 e vencimento+5 dias. Ambíguo = não mexe.
// Pix no extrato da Caixa vem sem destinatário ("DEB PIX CH"), então valor e data decidem;
// a forma de pagamento só exclui o óbvio (conta Pix não casa com "PAG BOLETO" e vice-versa).

// Conta com desconto (ex.: UVV): amount = valor com desconto, válido até discount_until;
// depois disso vale nominal_amount (valor cheio).
export type BillLite = {
  id: string; amount: number | null; due_date: string; payment_method?: string | null
  nominal_amount?: number | null; discount_until?: string | null
}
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
    // ponytail: +3 dias cobre dia 1º caindo em fim de semana/feriado; calendário bancário se precisar.
    const descAte = b.discount_until ? ms(b.discount_until) + 3 * DAY : null
    const cheio = Number(b.nominal_amount) > Number(b.amount) ? Number(b.nominal_amount) : null
    const valorEm = (data: string) => (descAte !== null && cheio !== null && ms(data) > descAte ? cheio : Number(b.amount))
    const pix = b.payment_method === 'Pix'
    const boleto = b.payment_method === 'Boleto'
    const hits = debitos.filter((d) =>
      !usadas.has(d.hash) &&
      !(pix && /boleto/i.test(d.descricao)) && !(boleto && /pix/i.test(d.descricao)) &&
      Math.abs(d.valor - valorEm(d.data)) <= 0.01 &&
      ms(d.data) >= due - 15 * DAY && ms(d.data) <= due + 5 * DAY)
    if (hits.length !== 1) continue
    const d = hits[0]
    usadas.add(d.hash)
    out.push({ billId: b.id, hash: d.hash, data: d.data, valor: d.valor, descricao: d.descricao })
  }
  return out
}
