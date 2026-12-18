import { createClient } from 'jsr:@supabase/supabase-js@2'
import { b64urlToBytes, bytesToText, gmail, googleAccessToken, type Parts, pdfText, subjectQuery, walkParts } from './gmail.ts'
import { boletoFromText } from './boleto.ts'
import { conciliar } from './conciliar.ts'
import { bradescoTotalFatura, bradescoVencimento, type ExtratoTx, nubankTotalFatura, parseBradescoFatura, parseCaixaExtrato, parseNubankCsv, parseNubankExtrato, parseNubankFaturaPdf, type RawTx } from './parsers.ts'
import { type Regra, resolveCategoria } from './categorize.ts'
import { txHash } from './match.ts'

// Upsert de pagamento por linha digitável (índice único é parcial → não dá pra
// usar onConflict do supabase-js; select-then-insert/update resolve).
async function upsertPagamento(supabase: any, row: any): Promise<string | null> {
  const { data: ex } = await supabase.from('lancamentos').select('id')
    .eq('user_id', row.user_id).eq('linha_digitavel', row.linha_digitavel).maybeSingle()
  if (ex) {
    // Releitura não desfaz o "paguei": status só é definido na criação.
    const { status: _status, ...rest } = row
    await supabase.from('lancamentos').update(rest).eq('id', ex.id)
    return ex.id
  }
  const { data: ins } = await supabase.from('lancamentos').insert(row).select('id').maybeSingle()
  return ins?.id ?? null
}

// Fatura lida: a conta do cartão daquele mês deixa a previsão e passa a ter o valor e o
// vencimento reais. Conta já paga não muda.
// ponytail: acha o modelo pelo nome do emissor; vincular origem ao modelo se houver dois cartões do mesmo.
async function atualizarContaCartao(supabase: any, userId: string, o: any, total: number, venc: string, details: string[]) {
  const emissor = String(o.parser).startsWith('nubank') ? /nubank/i : /amazon|bradesc/i
  const { data: tpls, error } = await supabase.from('recurring_templates').select('id, title').eq('user_id', userId).eq('is_card', true)
  if (error) throw error
  const ids = (tpls || []).filter((t: any) => emissor.test(t.title)).map((t: any) => t.id)
  if (ids.length !== 1) return
  const { data: conta, error: erroConta } = await supabase.from('bills').select('id, title, status, amount, due_date')
    .eq('user_id', userId).eq('template_id', ids[0]).eq('period', venc.slice(0, 7)).neq('status', 'paid').maybeSingle()
  if (erroConta) throw erroConta
  if (!conta || (Number(conta.amount) === total && conta.due_date === venc && conta.status !== 'waiting_document')) return
  const { error: erroUpdate } = await supabase.from('bills').update({
    amount: total, nominal_amount: total, due_date: venc,
    status: conta.status === 'waiting_document' ? 'document_found' : conta.status,
  }).eq('id', conta.id).neq('status', 'paid')
  if (erroUpdate) throw erroUpdate
  details.push(`${conta.title} ${venc}: conta atualizada para ${total}`)
}

async function ingestMessage(
  supabase: any, userId: string, o: any, regras: Regra[], messageId: string, token: string, details: string[], titular: string,
): Promise<number> {
  const msg = await gmail(`messages/${messageId}?format=full`, token)
  const acc: Parts = { bodies: [], pdfs: [], csvs: [] }
  walkParts(msg.payload, acc)
  // Documento recebido depois do vencimento (fatura antiga reenviada) entra como pago.
  const recebidoEm = new Date(Number(msg.internalDate) || Date.now()).toISOString().slice(0, 10)
  const statusInicial = (venc: string) => (venc < recebidoEm ? 'pago' : 'pendente')

  // ---------- boleto: 1 pagamento ----------
  if (o.tipo === 'boleto') {
    let found = null as ReturnType<typeof boletoFromText>
    for (const body of acc.bodies) { found = boletoFromText(body); if (found?.dueDate) break }
    if (!found?.dueDate) {
      for (const pdf of acc.pdfs) {
        const att = await gmail(`messages/${messageId}/attachments/${pdf.attachmentId}`, token)
        if (att.data) { found = boletoFromText(await pdfText(b64urlToBytes(att.data))); if (found?.dueDate) break }
      }
    }
    if (!found?.dueDate || !found.raw) return 0
    const periodo = found.dueDate.slice(0, 7)
    await upsertPagamento(supabase, {
      user_id: userId, origem_id: o.id, conta_id: o.conta_id,
      kind: 'pagamento', sentido: 'saida', natureza: o.natureza_default || 'despesa',
      valor: found.amount ?? 0, data: found.dueDate, vencimento: found.dueDate,
      status: statusInicial(found.dueDate), linha_digitavel: found.raw,
      descricao: o.nome, categoria_id: o.categoria_default, periodo,
    })
    details.push(`${o.nome} ${periodo}: ${found.amount ?? '—'}`)
    return 1
  }

  // ---------- fatura_cartao: pagamento (só pagto) + N detalhes ----------
  if (o.tipo === 'fatura_cartao') {
    let txs: RawTx[] = []
    let period: string | null = null
    let fatTotal: number | null = null, fatDue: string | null = null, fatRaw: string | null = null

    if (o.parser === 'nubank_csv_cartao') {
      for (const c of acc.csvs) {
        const att = await gmail(`messages/${messageId}/attachments/${c.attachmentId}`, token)
        if (!att.data) continue
        txs = parseNubankCsv(bytesToText(b64urlToBytes(att.data)))
        const mm = c.name.match(/(\d{4})-(\d{2})-\d{2}\.csv$/)
        if (mm) period = `${mm[1]}-${mm[2]}`
      }
    } else if (o.parser === 'nubank_pdf_cartao') {
      for (const pdf of acc.pdfs) {
        const mm = (pdf.name || '').match(/(\d{4})-(\d{2})-\d{2}\.pdf$/)
        if (!mm) continue
        const att = await gmail(`messages/${messageId}/attachments/${pdf.attachmentId}`, token)
        if (!att.data) continue
        const text = await pdfText(b64urlToBytes(att.data))
        txs = parseNubankFaturaPdf(text, Number(mm[1]), Number(mm[2]))
        period = `${mm[1]}-${mm[2]}`
        fatTotal = nubankTotalFatura(text)
        fatDue = (pdf.name || '').match(/(\d{4}-\d{2}-\d{2})\.pdf$/)![1]
      }
    } else { // bradesco_pdf
      for (const pdf of acc.pdfs) {
        const att = await gmail(`messages/${messageId}/attachments/${pdf.attachmentId}`, token)
        if (!att.data) continue
        const text = await pdfText(b64urlToBytes(att.data))
        const t = parseBradescoFatura(text, new Date().getUTCFullYear())
        if (t.length) {
          txs = t
          // Competência = mês do fechamento (última compra da fatura), não o do vencimento.
          period = t.map((x) => x.txDate).sort().at(-1)!.slice(0, 7)
        }
        const b = boletoFromText(text)
        if (b?.dueDate) { fatTotal = b.amount ?? bradescoTotalFatura(text); fatDue = b.dueDate; fatRaw = b.raw; period = period || b.dueDate.slice(0, 7) }
        else if (t.length) { fatTotal = bradescoTotalFatura(text); fatDue = bradescoVencimento(text) }
      }
    }
    if (!period || !txs.length) return 0

    // pagamento da fatura (apenas_pagamento) só se houver boleto
    let pagamentoId: string | null = null
    if (fatRaw && fatDue) {
      pagamentoId = await upsertPagamento(supabase, {
        user_id: userId, origem_id: o.id, conta_id: o.conta_id,
        kind: 'pagamento', sentido: 'saida', natureza: 'apenas_pagamento',
        valor: fatTotal ?? 0, data: fatDue, vencimento: fatDue, status: statusInicial(fatDue),
        linha_digitavel: fatRaw, descricao: `${o.nome} (fatura)`, periodo: period,
      })
    }

    if (fatTotal && fatDue) await atualizarContaCartao(supabase, userId, o, fatTotal, fatDue, details)

    // detalhes: dedup por hash em JS, replace-by-(origem,período), insert
    const seen = new Set<string>()
    const rows: any[] = []
    for (const t of txs) {
      // Mesma compra repetida no mesmo dia (ex.: duas corridas de R$ 17,50) não é duplicata.
      let hash = await txHash(userId, o.conta_id || '', t.txDate, t.amount, t.description)
      for (let n = 2; seen.has(hash); n++) hash = await txHash(userId, o.conta_id || '', t.txDate, t.amount, `${t.description} #${n}`)
      seen.add(hash)
      rows.push({
        user_id: userId, origem_id: o.id, conta_id: o.conta_id, pagamento_id: pagamentoId,
        // Estorno: despesa com valor negativo, para abater do total e da categoria.
        kind: 'detalhe', sentido: t.amount < 0 ? 'entrada' : 'saida', natureza: 'despesa',
        valor: t.amount, data: t.txDate, descricao: t.description,
        categoria_id: resolveCategoria(t.description, regras) || o.categoria_default,
        periodo: period, hash,
      })
    }
    // A releitura recria os itens: mantém a categoria que o usuário ajustou à mão.
    const { data: travados, error: erroTravados } = await supabase.from('lancamentos').select('hash, categoria_id')
      .eq('user_id', userId).eq('origem_id', o.id).eq('periodo', period).eq('kind', 'detalhe').eq('categoria_travada', true)
    if (erroTravados) throw erroTravados
    const ajustes = new Map((travados || []).map((t: any) => [t.hash, t.categoria_id]))
    for (const r of rows) {
      r.categoria_travada = ajustes.has(r.hash)
      if (r.categoria_travada) r.categoria_id = ajustes.get(r.hash)
    }
    await supabase.from('lancamentos').delete()
      .eq('user_id', userId).eq('origem_id', o.id).eq('periodo', period).eq('kind', 'detalhe')
    if (rows.length) await supabase.from('lancamentos').insert(rows)
    details.push(`${o.nome} ${period}: ${rows.length} itens`)
    return rows.length
  }

  // ---------- extrato_conta: N detalhes (débito=despesa / crédito=receita) ----------
  if (o.tipo === 'extrato_conta') {
    let txs: ExtratoTx[] = []
    if (o.parser === 'nubank_extrato') {
      for (const c of acc.csvs) {
        const att = await gmail(`messages/${messageId}/attachments/${c.attachmentId}`, token)
        if (att.data) txs = txs.concat(parseNubankExtrato(bytesToText(b64urlToBytes(att.data))))
      }
    } else if (o.parser === 'caixa_extrato') {
      for (const p of acc.pdfs) {
        const att = await gmail(`messages/${messageId}/attachments/${p.attachmentId}`, token)
        if (att.data) txs = txs.concat(parseCaixaExtrato(await pdfText(b64urlToBytes(att.data))))
      }
    }
    if (!txs.length) return 0

    const seen = new Set<string>()
    const rows: any[] = []
    for (const t of txs) {
      // Caixa: o nº do documento distingue dois Pix iguais no mesmo dia.
      const chave = o.parser === 'caixa_extrato' && t.ident ? `${t.descricao} #${t.ident}` : t.descricao
      const hash = await txHash(userId, o.conta_id || '', t.txDate, t.valor, chave)
      if (seen.has(hash)) continue
      seen.add(hash)
      const saida = t.valor < 0
      // Conciliação #3: transferência pra/da própria conta (beneficiário = titular) → movimentação.
      const ownerKey = titular.split(/\s+/).slice(0, 2).join(' ').toUpperCase()
      const proprio = ownerKey.length > 2 && (t.beneficiario || '').toUpperCase().startsWith(ownerKey)
      rows.push({
        user_id: userId, origem_id: o.id, conta_id: o.conta_id,
        kind: 'detalhe', sentido: saida ? 'saida' : 'entrada',
        natureza: proprio ? 'apenas_movimentacao' : (saida ? 'despesa' : 'receita'),
        valor: Math.abs(t.valor), data: t.txDate, descricao: t.descricao, beneficiario: t.beneficiario,
        categoria_id: resolveCategoria(`${t.descricao} ${t.beneficiario}`, regras) || o.categoria_default,
        periodo: t.txDate.slice(0, 7), hash,
      })
    }
    // dedup por hash contra o que já existe (extratos podem se sobrepor).
    const { data: existing } = await supabase.from('lancamentos').select('hash').in('hash', rows.map((r) => r.hash))
    const have = new Set((existing || []).map((e: any) => e.hash))
    const novos = rows.filter((r) => !have.has(r.hash))
    if (novos.length) await supabase.from('lancamentos').insert(novos)
    details.push(`${o.nome}: ${novos.length} novos / ${rows.length}`)
    return novos.length
  }

  return 0
}

// Reaplica as regras de categoria a todos os detalhes que o usuário não travou
// (reclassificação manual trava). Assim regra nova vale também para o passado.
async function reclassificar(supabase: any, userId: string, regras: Regra[]) {
  if (!regras.length) return 0
  const { data: rows } = await supabase.from('lancamentos')
    .select('id, descricao, beneficiario, categoria_id')
    .eq('user_id', userId).eq('kind', 'detalhe').eq('categoria_travada', false)
  let n = 0
  for (const r of rows || []) {
    const nova = resolveCategoria(`${r.descricao || ''} ${r.beneficiario || ''}`, regras)
    if (!nova || nova === r.categoria_id) continue
    await supabase.from('lancamentos').update({ categoria_id: nova }).eq('id', r.id)
    n++
  }
  return n
}

// Marca como pagas as contas (bills) quitadas por débito no extrato de conta.
async function conciliarContas(supabase: any, userId: string) {
  const ate = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10)
  const { data: bills } = await supabase.from('bills').select('id, title, amount, nominal_amount, discount_until, due_date, payment_method, template_id')
    .eq('user_id', userId).neq('status', 'paid').lte('due_date', ate)
  if (!bills?.length) return []
  // Conta sem valor (ex.: Pix da van, sem documento): usa o valor nominal do modelo.
  const { data: tpls } = await supabase.from('recurring_templates').select('id, nominal_amount').eq('user_id', userId)
  const nominal = new Map((tpls || []).map((t: any) => [t.id, t.nominal_amount]))
  const { data: extratos } = await supabase.from('origens').select('id').eq('user_id', userId).eq('tipo', 'extrato_conta')
  const ids = (extratos || []).map((o: any) => o.id)
  if (!ids.length) return []
  const { data: debitos } = await supabase.from('lancamentos').select('hash, valor, data, descricao')
    .eq('user_id', userId).eq('kind', 'detalhe').eq('sentido', 'saida').in('origem_id', ids)
  const { data: usados } = await supabase.from('bills').select('paid_lancamento_hash')
    .eq('user_id', userId).not('paid_lancamento_hash', 'is', null)
  const feitas = conciliar(
    bills.map((b: any) => {
      const v = b.amount ?? nominal.get(b.template_id) ?? null
      return { id: b.id, amount: v === null ? null : Number(v), due_date: b.due_date, payment_method: b.payment_method, nominal_amount: b.nominal_amount === null ? null : Number(b.nominal_amount), discount_until: b.discount_until }
    }),
    (debitos || []).map((d: any) => ({ ...d, valor: Number(d.valor) })),
    new Set((usados || []).map((u: any) => u.paid_lancamento_hash)),
  )
  const out = []
  for (const c of feitas) {
    const { error } = await supabase.from('bills').update({ status: 'paid', paid_lancamento_hash: c.hash, amount: c.valor })
      .eq('id', c.billId).neq('status', 'paid')
    if (error) continue
    const b = bills.find((x: any) => x.id === c.billId)
    out.push({ conta: b?.title, valor: c.valor, vencimento: b?.due_date, debito: c.data, descricao: c.descricao })
  }
  return out
}

async function syncUser(supabase: any, userId: string, clientId: string, clientSecret: string) {
  const { data: integ } = await supabase.from('user_integrations').select('google_refresh_token').eq('user_id', userId).maybeSingle()
  if (!integ?.google_refresh_token) return { userId, error: 'sem_gmail_conectado' }
  const token = await googleAccessToken(integ.google_refresh_token, clientId, clientSecret)

  const { data: origens } = await supabase.from('origens').select('*').eq('user_id', userId).eq('ativo', true)
  const { data: regras } = await supabase.from('regras_categoria').select('padrao,categoria_id,ordem').eq('user_id', userId)
  let titular = ''
  try {
    const { data: au } = await supabase.auth.admin.getUserById(userId)
    titular = (au?.user?.user_metadata?.full_name || au?.user?.user_metadata?.name || '').trim()
  } catch { /* sem nome → conciliação por nome desligada */ }

  let ingested = 0
  const details: string[] = []
  for (const o of origens || []) {
    let q = 'has:attachment newer_than:400d'
    if (o.remetente) q += ` from:${o.remetente}`
    const subj = subjectQuery(o.assunto_contem || '')
    if (subj) q += ` subject:(${subj})`
    const list = await gmail(`messages?q=${encodeURIComponent(q)}&maxResults=12`, token)
    for (const m of list.messages || []) {
      ingested += await ingestMessage(supabase, userId, o, (regras || []) as Regra[], m.id, token, details, titular)
    }
  }
  await supabase.from('user_integrations').update({ last_sync_at: new Date().toISOString() }).eq('user_id', userId)
  const reclassificados = await reclassificar(supabase, userId, (regras || []) as Regra[])
  const pagas = await conciliarContas(supabase, userId)
  return { userId, ingested, reclassificados, pagas, details }
}

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

// ---------- Quem está chamando ----------
// "service": o cron (pg_cron) ou você, com a chave secreta do projeto.
// "user": um usuário logado no app, identificado pelo JWT da sessão.
// Qualquer outra coisa (sem token, chave pública/anon, token inválido) é recusada.
type Caller = { kind: 'service' } | { kind: 'user'; userId: string }

function bearerToken(req: Request): string {
  const header = req.headers.get('Authorization') || ''
  return header.startsWith('Bearer ') ? header.slice(7).trim() : ''
}

function serviceKeys(): string[] {
  const keys: unknown[] = [Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')]
  // Chaves secretas no formato novo (sb_secret_...), quando o projeto as usa.
  try {
    const raw = Deno.env.get('SUPABASE_SECRET_KEYS')
    if (raw) keys.push(...Object.values(JSON.parse(raw)))
  } catch { /* formato inesperado: ignora */ }
  return keys.filter((k): k is string => typeof k === 'string' && k.length > 0)
}

function sameString(a: string, b: string) {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

// JWT com role service_role do próprio projeto. A assinatura já foi conferida pelo
// gateway (verify_jwt ligado, o padrão do deploy): não publique com --no-verify-jwt.
// Necessário porque o SUPABASE_SERVICE_ROLE_KEY do runtime pode diferir da chave
// legada guardada no vault que o cron envia.
function isServiceRoleJwt(token: string): boolean {
  const parts = token.split('.')
  if (parts.length !== 3) return false
  try {
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/')
    const claims = JSON.parse(atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4)))
    if (claims?.role !== 'service_role') return false
    if (typeof claims.exp === 'number' && claims.exp * 1000 < Date.now()) return false
    const ref = new URL(Deno.env.get('SUPABASE_URL') || 'http://x').hostname.split('.')[0]
    return !claims.ref || claims.ref === ref
  } catch {
    return false
  }
}

async function identifyCaller(req: Request, admin: any): Promise<Caller | null> {
  const token = bearerToken(req)
  if (!token) return null
  if (serviceKeys().some((k) => sameString(k, token))) return { kind: 'service' }
  if (isServiceRoleJwt(token)) return { kind: 'service' }
  const { data, error } = await admin.auth.getUser(token)
  if (error || !data?.user?.id) return null
  return { kind: 'user', userId: data.user.id }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  const clientId = Deno.env.get('GOOGLE_CLIENT_ID')
  const clientSecret = Deno.env.get('GOOGLE_CLIENT_SECRET')
  if (!clientId || !clientSecret) {
    return new Response(JSON.stringify({ error: 'missing_google_secrets' }), { status: 500, headers: { ...cors, 'Content-Type': 'application/json' } })
  }

  const admin = createClient(supabaseUrl, serviceKey)
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

  // Usuário logado lê só a própria conta; o cron (chave secreta) lê todas.
  const caller = await identifyCaller(req, admin)
  if (!caller) return json({ error: 'unauthorized' }, 401)

  // Diagnóstico: { debug_message_id } → dumpa o texto extraído do(s) anexo(s).
  // Usuário logado: só do próprio Gmail. Chave secreta: informe também user_id.
  let payload: any = {}
  try { payload = await req.json() } catch { /* sem corpo */ }
  if (payload?.debug_message_id) {
    const messageId = String(payload.debug_message_id)
    if (!/^[A-Za-z0-9]{8,64}$/.test(messageId)) return json({ error: 'invalid_message_id' }, 400)
    let userId: string
    if (caller.kind === 'user') {
      if (payload.user_id && payload.user_id !== caller.userId) return json({ error: 'forbidden' }, 403)
      userId = caller.userId
    } else {
      if (!payload.user_id) return json({ error: 'user_id_required' }, 400)
      userId = String(payload.user_id)
    }
    const { data: integ } = await admin.from('user_integrations').select('google_refresh_token').eq('user_id', userId).maybeSingle()
    if (!integ?.google_refresh_token) return json({ error: 'sem_gmail_conectado' }, 404)
    const token = await googleAccessToken(integ.google_refresh_token, clientId, clientSecret)
    const msg = await gmail(`messages/${messageId}?format=full`, token)
    const acc: Parts = { bodies: [], pdfs: [], csvs: [] }
    walkParts(msg.payload, acc)
    const out: any = { pdfs: acc.pdfs.map((p) => p.name), csvs: acc.csvs.map((c) => c.name), dump: [] }
    for (const pdf of acc.pdfs.slice(0, 1)) {
      const att = await gmail(`messages/${messageId}/attachments/${pdf.attachmentId}`, token)
      const text = att.data ? await pdfText(b64urlToBytes(att.data)) : ''
      out.dump.push({ name: pdf.name, len: text.length, parsedBradesco: parseBradescoFatura(text, 2026).length, snippet: text.slice(0, 2800) })
    }
    for (const c of acc.csvs.slice(0, 1)) {
      const att = await gmail(`messages/${messageId}/attachments/${c.attachmentId}`, token)
      const text = att.data ? bytesToText(b64urlToBytes(att.data)) : ''
      out.csvDump = { name: c.name, len: text.length, snippet: text.slice(0, 2800) }
    }
    return json(out)
  }

  try {
    if (caller.kind === 'user') return json(await syncUser(admin, caller.userId, clientId, clientSecret))
    const { data: rows } = await admin.from('user_integrations').select('user_id')
    const results = []
    for (const r of rows || []) results.push(await syncUser(admin, r.user_id, clientId, clientSecret))
    return json({ results })
  } catch (e) {
    return json({ error: String(e) }, 500)
  }
})
