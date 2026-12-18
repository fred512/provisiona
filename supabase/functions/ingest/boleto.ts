// Cópia de supabase/functions/sync-boletos/boleto.ts (mantenha as duas iguais),
// com os helpers de texto usados pela ingest.
// Leitura de linha digitável de boleto (portado de src/utils/boleto.js; mantenha os dois iguais).
//
// - 47 dígitos: boleto bancário (cobrança). Confere o DV de cada um dos 3 campos
//   (módulo 10), o código de moeda (9) e o DV geral do código de barras (módulo 11).
// - 48 dígitos começando com 8: arrecadação/convênio (contas de consumo, tributos).
//   Confere o DV de cada um dos 4 blocos e o DV geral (módulo 10 quando o 3º dígito
//   é 6 ou 7; módulo 11 quando é 8 ou 9).
//
// Sem essas conferências, qualquer número comprido de um e-mail ou PDF podia ser lido
// como boleto (foi assim que apareceu uma conta de R$ 26 milhões vencida em 2018).

const OLD_BASE = Date.UTC(1997, 9, 7)
const NEW_BASE = Date.UTC(2025, 1, 22)
const DAY = 86400000
const toIso = (ms: number) => new Date(ms).toISOString().slice(0, 10)

// Janela de vencimento aceitável: até 1 ano para trás e 3 anos para frente.
export const DUE_PAST_DAYS = 366
export const DUE_FUTURE_DAYS = 3 * 366

export type ParsedBoleto = {
  kind: 'bancario' | 'arrecadacao'
  amount: number | null
  dueDate: string | null
}

export function mod10(digits: string): number {
  let sum = 0
  let weight = 2
  for (let i = digits.length - 1; i >= 0; i--) {
    let part = Number(digits[i]) * weight
    if (part > 9) part = Math.floor(part / 10) + (part % 10)
    sum += part
    weight = weight === 2 ? 1 : 2
  }
  return (10 - (sum % 10)) % 10
}

function mod11Sum(digits: string): number {
  let sum = 0
  let weight = 2
  for (let i = digits.length - 1; i >= 0; i--) {
    sum += Number(digits[i]) * weight
    weight = weight === 9 ? 2 : weight + 1
  }
  return sum
}

// DV geral do boleto bancário: 11 - resto; resultados 0, 10 e 11 viram 1.
export function mod11Bancario(digits: string): number {
  const dv = 11 - (mod11Sum(digits) % 11)
  return dv === 0 || dv === 10 || dv === 11 ? 1 : dv
}

// DV de arrecadação em módulo 11: resto 0 ou 1 vira 0; senão 11 - resto.
export function mod11Arrecadacao(digits: string): number {
  const rest = mod11Sum(digits) % 11
  return rest === 0 || rest === 1 ? 0 : 11 - rest
}

export function isPlausibleDueDate(iso: string | null, now = Date.now()): iso is string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false
  const ms = Date.parse(`${iso}T12:00:00Z`)
  if (Number.isNaN(ms) || toIso(ms) !== iso) return false
  return ms > now - DUE_PAST_DAYS * DAY && ms < now + DUE_FUTURE_DAYS * DAY
}

// O fator de vencimento recomeçou em 22/02/2025, então um mesmo fator vale para duas
// datas. Fica com a que cai na janela aceitável; se nenhuma cair, não há vencimento.
export function dueDateFromFactor(factor: number, now = Date.now()): string | null {
  if (!factor) return null
  const candidates = [OLD_BASE + factor * DAY, NEW_BASE + (factor - 1000) * DAY]
    .map(toIso)
    .filter((iso) => isPlausibleDueDate(iso, now))
  if (!candidates.length) return null
  const dist = (iso: string) => Math.abs(Date.parse(`${iso}T12:00:00Z`) - now)
  return candidates.sort((a, b) => dist(a) - dist(b))[0]
}

function parseBancario(d: string, now: number): ParsedBoleto | null {
  const fields = [d.slice(0, 10), d.slice(10, 21), d.slice(21, 32)]
  for (const field of fields) {
    if (mod10(field.slice(0, -1)) !== Number(field.slice(-1))) return null
  }
  if (d[3] !== '9') return null // código de moeda: 9 = real
  // Código de barras (44): banco+moeda, DV geral, fator+valor, campo livre.
  const barcode = d.slice(0, 4) + d[32] + d.slice(33, 47) + d.slice(4, 9) + d.slice(10, 20) + d.slice(21, 31)
  if (mod11Bancario(barcode.slice(0, 4) + barcode.slice(5)) !== Number(barcode[4])) return null
  const factor = Number(d.slice(33, 37))
  const cents = Number(d.slice(37))
  return {
    kind: 'bancario',
    amount: cents > 0 ? cents / 100 : null,
    dueDate: factor > 0 ? dueDateFromFactor(factor, now) : null,
  }
}

function parseArrecadacao(d: string): ParsedBoleto | null {
  if (d[0] !== '8' || d[1] === '0') return null
  const indicator = d[2]
  if (!['6', '7', '8', '9'].includes(indicator)) return null
  const dv = indicator === '6' || indicator === '7' ? mod10 : mod11Arrecadacao
  const blocks = [d.slice(0, 12), d.slice(12, 24), d.slice(24, 36), d.slice(36, 48)]
  for (const block of blocks) {
    if (dv(block.slice(0, 11)) !== Number(block[11])) return null
  }
  const barcode = blocks.map((b) => b.slice(0, 11)).join('')
  if (dv(barcode.slice(0, 3) + barcode.slice(4)) !== Number(barcode[3])) return null
  const cents = Number(barcode.slice(4, 15))
  // 6 e 8 = valor efetivo em reais; 7 e 9 = valor de referência (não é o valor a pagar).
  const isEffective = indicator === '6' || indicator === '8'
  return { kind: 'arrecadacao', amount: isEffective && cents > 0 ? cents / 100 : null, dueDate: null }
}

// Retorna { kind, amount, dueDate } ou null quando o código não é uma linha válida.
export function parseBoleto(input: string, now = Date.now()): ParsedBoleto | null {
  const digits = String(input || '').replace(/\D/g, '')
  if (digits.length === 47) return parseBancario(digits, now)
  if (digits.length === 48) return parseArrecadacao(digits)
  return null
}

// ---------- Extração de candidatos e datas de um texto ----------
export function candidateLines(text: string): string[] {
  const out = new Set<string>()
  const runs = [...(text.match(/\d[\d.\s\-/]{40,90}\d/g) || []), ...(text.match(/\d{44,60}/g) || [])]
  for (const m of runs) {
    const d = m.replace(/\D/g, '')
    // A extração de PDF às vezes gruda um dígito vizinho na linha digitável;
    // testamos os recortes de 47 e 48 dígitos das duas pontas. Os dígitos
    // verificadores (parseBoleto) descartam os recortes que não são linha de verdade.
    for (const len of [47, 48]) {
      if (d.length < len) continue
      out.add(d.slice(0, len))
      out.add(d.slice(d.length - len))
    }
  }
  return [...out]
}

// "Vencimento: 01/12/2026", "Data de vencimento 01.12.2026" ou, em PDFs de conta,
// "VENCIMENTO VALOR A PAGAR (R$) 01/12/2026". Só aceita data válida dentro da janela.
export function dueDateFromText(text: string, now = Date.now()): string | null {
  const re = /vencimento[^\d]{0,40}?([0-3]?\d)[/.]([01]?\d)[/.](\d{4})/gi
  for (const m of text.matchAll(re)) {
    const [, d, mo, y] = m
    const iso = `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`
    if (isPlausibleDueDate(iso, now)) return iso
  }
  return null
}

// Teto para valor de boleto lido automaticamente. Acima disso, ou muito acima do
// valor nominal do modelo, é quase certo que o número lido não é o valor da conta.
export const MAX_AUTO_AMOUNT = 100000
export const MAX_TIMES_NOMINAL = 10

export function isPlausibleAmount(amount: number | null, nominal?: number | null): boolean {
  if (amount === null) return true // sem valor: a conta entra e o usuário completa
  if (!(amount > 0) || amount > MAX_AUTO_AMOUNT) return false
  const ref = Number(nominal)
  if (ref > 0 && amount > ref * MAX_TIMES_NOMINAL) return false
  return true
}

export function normalizeText(text: string) {
  return text
    .replace(/&#47;/g, '/').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[ \t]+/g, ' ')
}

// Extrai o primeiro boleto válido de um texto (corpo ou PDF já normalizado).
// Descarta leituras absurdas (vencimento fora da janela ou valor acima do teto).
export function boletoFromText(raw0: string): { amount: number | null; dueDate: string | null; raw: string } | null {
  const text = normalizeText(raw0)
  const textDue = dueDateFromText(text)
  for (const raw of candidateLines(text)) {
    const p = parseBoleto(raw)
    if (!p) continue
    const dueDate = p.dueDate || textDue
    if (dueDate && !isPlausibleDueDate(dueDate)) continue
    if (!isPlausibleAmount(p.amount)) continue
    return { amount: p.amount, dueDate, raw }
  }
  return null
}
