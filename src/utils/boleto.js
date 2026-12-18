// Leitura de linha digitável de boleto (mesma lógica de supabase/functions/sync-boletos/boleto.ts; mantenha os dois iguais).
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
const toIso = (ms) => new Date(ms).toISOString().slice(0, 10)

// Janela de vencimento aceitável: até 1 ano para trás e 3 anos para frente.
const DUE_PAST_DAYS = 366
const DUE_FUTURE_DAYS = 3 * 366

function mod10(digits) {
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

function mod11Sum(digits) {
  let sum = 0
  let weight = 2
  for (let i = digits.length - 1; i >= 0; i--) {
    sum += Number(digits[i]) * weight
    weight = weight === 9 ? 2 : weight + 1
  }
  return sum
}

// DV geral do boleto bancário: 11 - resto; resultados 0, 10 e 11 viram 1.
function mod11Bancario(digits) {
  const dv = 11 - (mod11Sum(digits) % 11)
  return dv === 0 || dv === 10 || dv === 11 ? 1 : dv
}

// DV de arrecadação em módulo 11: resto 0 ou 1 vira 0; senão 11 - resto.
function mod11Arrecadacao(digits) {
  const rest = mod11Sum(digits) % 11
  return rest === 0 || rest === 1 ? 0 : 11 - rest
}

function isPlausibleDueDate(iso, now = Date.now()) {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false
  const ms = Date.parse(`${iso}T12:00:00Z`)
  if (Number.isNaN(ms) || toIso(ms) !== iso) return false
  return ms > now - DUE_PAST_DAYS * DAY && ms < now + DUE_FUTURE_DAYS * DAY
}

// O fator de vencimento recomeçou em 22/02/2025, então um mesmo fator vale para duas
// datas. Fica com a que cai na janela aceitável; se nenhuma cair, não há vencimento.
function dueDateFromFactor(factor, now = Date.now()) {
  if (!factor) return null
  const candidates = [OLD_BASE + factor * DAY, NEW_BASE + (factor - 1000) * DAY]
    .map(toIso)
    .filter((iso) => isPlausibleDueDate(iso, now))
  if (!candidates.length) return null
  const dist = (iso) => Math.abs(Date.parse(`${iso}T12:00:00Z`) - now)
  return candidates.sort((a, b) => dist(a) - dist(b))[0]
}

function parseBancario(d, now) {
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

function parseArrecadacao(d) {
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
export function parseBoleto(input, now = Date.now()) {
  const digits = String(input || '').replace(/\D/g, '')
  if (digits.length === 47) return parseBancario(digits, now)
  if (digits.length === 48) return parseArrecadacao(digits)
  return null
}
