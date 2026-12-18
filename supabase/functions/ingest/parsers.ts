// Parsers itemizados de fatura (reaproveitados da v1). Sem categorização —
// isso virou DB-driven em categorize.ts.

export type RawTx = { txDate: string; description: string; amount: number }

// "1.234,56" | "162,66" → 1234.56 | 162.66
const brMoney = (s: string) => Number(String(s).trim().replace(/\./g, '').replace(',', '.'))

// ---------- Nubank: CSV "date,title,amount" (amount BR entre aspas) ----------
function splitCsvLine(line: string): string[] {
  const out: string[] = []
  let cur = ''
  let q = false
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (q) {
      if (c === '"') {
        if (line[i + 1] === '"') { cur += '"'; i++ } else q = false
      } else cur += c
    } else if (c === '"') q = true
    else if (c === ',') { out.push(cur); cur = '' }
    else cur += c
  }
  out.push(cur)
  return out
}

export function parseNubankCsv(csv: string): RawTx[] {
  const lines = csv.replace(/^﻿/, '').trim().split(/\r?\n/)
  const header = splitCsvLine(lines.shift() ?? '').map((h) => h.toLowerCase().trim())
  const di = header.indexOf('date'), ti = header.indexOf('title'), ai = header.indexOf('amount')
  const out: RawTx[] = []
  for (const line of lines) {
    if (!line.trim()) continue
    const cols = splitCsvLine(line)
    const amount = brMoney(cols[ai])
    const description = cols[ti].trim()
    if (!Number.isFinite(amount) || !amount || (amount < 0 && /^Pagamento\b/i.test(description))) continue
    out.push({ txDate: cols[di].trim(), description, amount }) // estorno entra negativo
  }
  return out
}

// ---------- Nubank conta: extrato CSV "Data,Valor,Identificador,Descrição" ----------
// Valor com PONTO e sinal (−=saída, +=entrada). Descrição traz o beneficiário
// após " - ". Descrição é o último campo (pode ter vírgula → junta o resto).
export type ExtratoTx = { txDate: string; valor: number; ident: string; descricao: string; beneficiario: string }

export function beneficiarioFrom(desc: string): string {
  const parts = (desc || '').split(' - ')
  return parts.length > 1 ? parts[1].trim() : ''
}

export function parseNubankExtrato(csv: string): ExtratoTx[] {
  const lines = csv.replace(/^﻿/, '').trim().split(/\r?\n/)
  lines.shift() // cabeçalho Data,Valor,Identificador,Descrição
  const out: ExtratoTx[] = []
  for (const line of lines) {
    if (!line.trim()) continue
    const parts = line.split(',')
    if (parts.length < 4) continue
    const [dd, mm, yy] = (parts[0] || '').split('/')
    const valor = Number(parts[1])
    if (!Number.isFinite(valor) || valor === 0) continue
    const ident = (parts[2] || '').trim()
    const descricao = parts.slice(3).join(',').trim()
    out.push({ txDate: `${yy}-${mm}-${dd}`, valor, ident, descricao, beneficiario: beneficiarioFrom(descricao) })
  }
  return out
}

// ---------- Caixa: extrato "por período" (PDF texto) ----------
// Linha: DD/MM/YYYY - HH:MM:SS  NrDoc  Histórico  Favorecido  CPF/CNPJ  Valor(D/C)  Saldo(C/D).
// D = saída (negativo), C = entrada. Ignora SALDO DIA/ANTERIOR. Robusto a merge
// do unpdf: quebra por data.
const CX_HIST = /^(PAGAMENTO DE BOLETO|PAG BOLETO IBC|PAGAMENTO TELEFONE IBC|PIX ENVIADO|PIX RECEBIDO|SALARIO CAIXA|D[EÉ]BITO EM CONTA|CR[EÉ]DITO EM CONTA)/i
const CX_DOC = /\*{1,3}[\d.]+\/?\d*-?\*{1,3}/

export function parseCaixaExtrato(text0: string): ExtratoTx[] {
  const text = text0.replace(/(\d{2}\/\d{2}\/\d{4})/g, '\n$1')
  const money = /(-?\d{1,3}(?:\.\d{3})*,\d{2})\s*([DC])\b/g
  const out: ExtratoTx[] = []
  for (const raw of text.split(/\r?\n/)) {
    const l = raw.trim().replace(/\s+/g, ' ')
    // Formato com hora (internet banking) ou sem hora ("Extrato por período" do app:
    // DD/MM/YYYY NrDoc Histórico Valor D/C Saldo C/D).
    const md = l.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:\s*-?\s*\d{2}:\d{2}:\d{2})?\s*(\d{6})?\s*(.*)$/)
    if (!md) continue
    const doc = md[4] || ''
    md[4] = md[5]
    if (/^SALDO (DIA|ANTERIOR)/i.test(md[4])) continue
    const monies = [...md[4].matchAll(money)]
    if (!monies.length) continue
    const [full, valStr, dc] = monies[0] // 1º "money D/C" = valor (2º é o saldo)
    const valor = Number(valStr.replace(/\./g, '').replace(',', '.'))
    if (!Number.isFinite(valor)) continue
    const desc = md[4].slice(0, md[4].indexOf(full)).replace(CX_DOC, '').replace(/\s+/g, ' ').trim()
    const hist = (desc.match(CX_HIST) || [''])[0]
    const benef = desc.slice(hist.length).trim()
    out.push({ txDate: `${md[3]}-${md[2]}-${md[1]}`, valor: dc === 'D' ? -Math.abs(valor) : Math.abs(valor), ident: doc && doc !== '000000' ? doc : '', descricao: desc, beneficiario: benef })
  }
  return out
}

// ---------- Bradesco (Amazon Card) "Lançamentos": texto do PDF ----------
const MONEY = /-?\d{1,3}(?:\.\d{3})*,\d{2}/g
const isDate = (l: string) => /^\d{2}\/\d{2}\b/.test(l)
const isNoise = (l: string) => /^(situa|aplicativo|data\b|xxxx|moeda|origem|us\$|cota)/i.test(l)

// "Total da fatura R$ 885,30" (Fatura mensal do Bradescard). Usado quando a linha
// digitável do boleto vem sem valor (zeros), como nesse PDF.
export function bradescoTotalFatura(text: string): number | null {
  const m = text.match(/Total\s+da\s+fatura\s+R\$\s*(\d{1,3}(?:\.\d{3})*,\d{2})/i)
  return m ? brMoney(m[1]) : null
}

// "Vencimento 25/11/2026" → 2026-11-25 (quando a fatura não traz boleto legível).
export function bradescoVencimento(text: string): string | null {
  const m = text.match(/Vencimento\s+(\d{2})\/(\d{2})\/(\d{4})/i)
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null
}

// "Total a pagar" do resumo. Antes dele o PDF traz outros "Total a pagar", das opções de parcelamento.
export function nubankTotalFatura(text: string): number | null {
  const m = text.match(/RESUMO DA FATURA ATUAL[^]*?Total a pagar\s+R\$\s*(\d{1,3}(?:\.\d{3})*,\d{2})/)
  return m ? brMoney(m[1]) : null
}

export function parseBradescoFatura(text0: string, faturaYear: number): RawTx[] {
  // O unpdf costuma juntar a fatura inteira numa linha só. Corta os totais do
  // fim e insere quebra antes de cada data de transação (DD/MM seguido de
  // espaço — não casa a data do cabeçalho "21/07/2026", que vem seguida de "/").
  // Na "Fatura mensal" (PDF baixado do app) o "Total da fatura" vem no topo: começa
  // na tabela "Data Descrição Valor" e corta no bloco de parcelados/totais depois dela.
  const head = text0.search(/Data\s+Descri[çc][ãa]o\s+Valor/i)
  const body = head >= 0 ? text0.slice(head) : text0
  const cut = body.replace(/\b(Total\s+(para|da\s+Fatura)|Lan[çc]amentos\s+Total\s+parcelado)\b[\s\S]*$/i, '')
  const text = cut.replace(/(\d{2}\/\d{2})(?=\s)/g, '\n$1')

  const records: string[] = []
  let cur = ''
  for (const raw of text.split(/\r?\n/)) {
    const l = raw.trim()
    if (!l) continue
    if (/^total\b/i.test(l)) break
    if (isDate(l)) { if (cur) records.push(cur); cur = l }
    else if (cur && !isNoise(l)) cur += ' ' + l
  }
  if (cur) records.push(cur)

  const out: RawTx[] = []
  for (const rec of records) {
    const m = rec.match(/^(\d{2})\/(\d{2})\s+(.*)$/)
    if (!m) continue
    const [, dd, mm, rest] = m
    const monies = rest.match(MONEY)
    if (!monies) continue
    const valueStr = monies[monies.length - 1]
    const at = rest.lastIndexOf(valueStr)
    // Crédito vem com "-" antes (Lançamentos) ou depois do valor (Fatura mensal).
    const credito = valueStr.startsWith('-') || /^\s*-/.test(rest.slice(at + valueStr.length))
    const amount = credito ? -Math.abs(brMoney(valueStr)) : brMoney(valueStr)
    const desc = rest.slice(0, at).replace(/\s+/g, ' ').trim()
    if (!amount || /SALDO ANTERIOR|PAGAMENTO RECEBIDO/i.test(desc)) continue
    out.push({ txDate: `${faturaYear}-${mm}-${dd}`, description: desc, amount })
  }
  return out
}

// ---------- Nubank: fatura do cartão em PDF (anexo "Nubank_AAAA-MM-DD.pdf") ----------
// O unpdf junta tudo numa linha: "15 SET •••• 5840 Dl*99 Ride R$ 17,50 16 SET ...".
// Lê a partir de "TRANSAÇÕES DE", tira as quebras de página e ignora pagamentos.
// Estorno (valor com sinal "−") entra negativo, para a soma bater com o total da fatura. O ano sai do vencimento (dez → jan vira ano anterior).
const NU_MES: Record<string, number> = { JAN: 1, FEV: 2, MAR: 3, ABR: 4, MAI: 5, JUN: 6, JUL: 7, AGO: 8, SET: 9, OUT: 10, NOV: 11, DEZ: 12 }
export function parseNubankFaturaPdf(text0: string, dueYear: number, dueMonth: number): RawTx[] {
  const start = text0.search(/TRANSAÇÕES DE \d{2} [A-Z]{3} A \d{2} [A-Z]{3}/)
  if (start < 0) return []
  let text = text0.slice(start).replace(/\s+/g, ' ')
  text = text.replace(/\d+ de \d+ [^]*?TRANSAÇÕES DE \d{2} [A-Z]{3} A \d{2} [A-Z]{3}/g, ' ')
  // Compra internacional: "... Conversão: USD 1 = R$ 5,29 R$ 52,95" → tira a cotação.
  text = text.replace(/Conversão: [^]*?= R\$ \d{1,3}(?:\.\d{3})*,\d{2}/g, ' ')
  text = text.replace(/^TRANSAÇÕES DE \d{2} [A-Z]{3} A \d{2} [A-Z]{3}/, ' ')
  const re = /(\d{2}) (JAN|FEV|MAR|ABR|MAI|JUN|JUL|AGO|SET|OUT|NOV|DEZ) (?:•••• \d{4} )?(.+?) (−|-)?R\$ (\d{1,3}(?:\.\d{3})*,\d{2})/g
  const out: RawTx[] = []
  for (const m of text.matchAll(re)) {
    const [, dd, mon, desc, neg, val] = m
    if (/^Pagamento em\b/i.test(desc) || (neg && /^Pagamento\b/i.test(desc))) continue
    const mes = NU_MES[mon]
    const ano = mes > dueMonth ? dueYear - 1 : dueYear
    out.push({ txDate: `${ano}-${String(mes).padStart(2, '0')}-${dd}`, description: desc.trim(), amount: neg ? -brMoney(val) : brMoney(val) })
  }
  return out
}
