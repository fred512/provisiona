const centavos = (v) => Math.round(v * 100)
const maisDias = (data, n) => new Date(Date.parse(data) + n * 864e5).toISOString().slice(0, 10)

// Ids dos débitos da conta que pagaram uma fatura de cartão cujas compras já foram lidas.
// As compras já contam como despesa; somar também o pagamento contaria o gasto duas vezes.
// Fatura não lida não entra aqui: o pagamento dela continua contando.
// ponytail: casa por valor igual (1 centavo de folga) até 30 dias após a última compra. Se a
// fatura teve estorno ou pagamento parcial, o valor difere e o débito segue como despesa.
export function pagamentosDeFaturaLida(lancamentos, origens) {
  const tipo = new Map(origens.map((o) => [o.id, o.tipo]))
  const faturas = new Map()
  const debitos = []
  for (const l of lancamentos) {
    if (l.kind !== 'detalhe' || l.natureza !== 'despesa') continue
    if (tipo.get(l.origemId) === 'extrato_conta') { debitos.push(l); continue }
    if (tipo.get(l.origemId) !== 'fatura_cartao') continue
    const chave = `${l.origemId} ${l.periodo}`
    const f = faturas.get(chave) || { total: 0, fim: '' }
    f.total += l.valor
    if (l.data > f.fim) f.fim = l.data
    faturas.set(chave, f)
  }
  debitos.sort((a, b) => a.data.localeCompare(b.data))
  const ids = new Set()
  for (const f of faturas.values()) {
    const pago = debitos.find((d) => !ids.has(d.id) && Math.abs(centavos(d.valor) - centavos(f.total)) <= 1
      && d.data >= f.fim && d.data <= maisDias(f.fim, 30))
    if (pago) ids.add(pago.id)
  }
  return ids
}
