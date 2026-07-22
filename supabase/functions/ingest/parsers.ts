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
    if (!Number.isFinite(amount) || amount <= 0) continue // ignora estorno/crédito
    out.push({ txDate: cols[di].trim(), description: cols[ti].trim(), amount })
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

// ---------- Bradesco (Amazon Card) "Lançamentos": texto do PDF ----------
const MONEY = /-?\d{1,3}(?:\.\d{3})*,\d{2}/g
const isDate = (l: string) => /^\d{2}\/\d{2}\b/.test(l)
const isNoise = (l: string) => /^(situa|aplicativo|data\b|xxxx|moeda|origem|us\$|cota)/i.test(l)

export function parseBradescoFatura(text0: string, faturaYear: number): RawTx[] {
  // O unpdf costuma juntar a fatura inteira numa linha só. Corta os totais do
  // fim e insere quebra antes de cada data de transação (DD/MM seguido de
  // espaço — não casa a data do cabeçalho "21/07/2026", que vem seguida de "/").
  const cut = text0.replace(/\bTotal\s+(para|da\s+Fatura)\b[\s\S]*$/i, '')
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
    const amount = brMoney(valueStr)
    if (amount <= 0) continue // pagamento/crédito
    const desc = rest.slice(0, rest.lastIndexOf(valueStr)).replace(/\s+/g, ' ').trim()
    if (/SALDO ANTERIOR|PAGAMENTO RECEBIDO/i.test(desc)) continue
    out.push({ txDate: `${faturaYear}-${mm}-${dd}`, description: desc, amount })
  }
  return out
}
