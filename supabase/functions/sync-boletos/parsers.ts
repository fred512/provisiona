// Parsers puros das faturas de cartão + categorização por regra.
// Sem imports externos → funcionam no Deno (Edge Function) e no Node (testes).

export type RawTx = { txDate: string; description: string; amount: number }

// "1.234,56" | "162,66" → 1234.56 | 162.66
const brMoney = (s: string) => Number(String(s).trim().replace(/\./g, '').replace(',', '.'))

// ---------- Categorização ----------
// Primeira regra que casar vence; balde padrão 'Compras'. IOF antes de tudo
// (ex.: "IOF de Yoga-Go" é tarifa, não assinatura). Extensível: acrescente pares.
const RULES: [RegExp, string][] = [
  [/\biof\b|anuidade|\bjuros\b|tarifa/i, 'Tarifas'],
  [/kindle|amazon prime|prime canais|\bhbo\b|spotify|netflix|google one|microsoft|deepseek|yoga-?go|disney|youtube premium|\bassinatura\b/i, 'Assinaturas'],
  [/drogaria|drogasil|farm[aá]cia|farmaciaeficacia|panvel|pacheco/i, 'Saúde'],
  [/uber|99 ?ride|99app|\bposto\b|shell|ipiranga|combust/i, 'Transporte'],
  [/carone|extrabom|extraplus|hortomerc|padaria|confeitaria|cacau show|nescafe|dolce gusto|mister cook|restaurante|salsa|boteco|bar do|barril|churrasqu|hefebier|marreco|supermerc|mercad|a[cç]ougue|ifood/i, 'Alimentação'],
]

export function categorize(description: string): string {
  for (const [re, cat] of RULES) if (re.test(description)) return cat
  return 'Compras'
}

// ---------- Nubank: CSV "date,title,amount" ----------
// amount vem BR e entre aspas ("162,66"); títulos podem ter vírgula e aspas
// duplicadas escapadas ("IOF de ""Yoga-Go"""). Precisa parse de CSV de verdade.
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

// ---------- Bradesco (Amazon Card) "Lançamentos": texto do PDF ----------
// Linha de transação: DD/MM  descrição  <valor R$>. A descrição pode quebrar em
// linhas (a continuação vem antes do valor). Ignora SALDO ANTERIOR e PAGAMENTO
// (negativo). O ano não está na linha → vem do parâmetro faturaYear.
const MONEY = /-?\d{1,3}(?:\.\d{3})*,\d{2}/g
const isDate = (l: string) => /^\d{2}\/\d{2}\b/.test(l)
// Cabeçalhos/colunas que não fazem parte da descrição de uma transação.
const isNoise = (l: string) => /^(situa|aplicativo|data\b|xxxx|moeda|origem|us\$|cota)/i.test(l)

export function parseBradescoFatura(text: string, faturaYear: number): RawTx[] {
  const records: string[] = []
  let cur = ''
  for (const raw of text.split(/\r?\n/)) {
    const l = raw.trim()
    if (!l) continue
    if (/^total\b/i.test(l)) break // fim das transações (totais)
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
    const valueStr = monies[monies.length - 1] // R$ é o último número da linha
    const amount = brMoney(valueStr)
    if (amount <= 0) continue // pagamento/crédito
    const desc = rest.slice(0, rest.lastIndexOf(valueStr)).replace(/\s+/g, ' ').trim()
    if (/SALDO ANTERIOR|PAGAMENTO RECEBIDO/i.test(desc)) continue
    out.push({ txDate: `${faturaYear}-${mm}-${dd}`, description: desc, amount })
  }
  return out
}
