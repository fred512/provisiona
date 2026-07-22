import { createClient } from 'jsr:@supabase/supabase-js@2'
import { b64urlToBytes, bytesToText, gmail, googleAccessToken, type Parts, pdfText, subjectQuery, walkParts } from './gmail.ts'
import { boletoFromText } from './boleto.ts'
import { type ExtratoTx, parseBradescoFatura, parseCaixaExtrato, parseNubankCsv, parseNubankExtrato, type RawTx } from './parsers.ts'
import { type Regra, resolveCategoria } from './categorize.ts'
import { txHash } from './match.ts'

// Upsert de pagamento por linha digitável (índice único é parcial → não dá pra
// usar onConflict do supabase-js; select-then-insert/update resolve).
async function upsertPagamento(supabase: any, row: any): Promise<string | null> {
  const { data: ex } = await supabase.from('lancamentos').select('id')
    .eq('user_id', row.user_id).eq('linha_digitavel', row.linha_digitavel).maybeSingle()
  if (ex) { await supabase.from('lancamentos').update(row).eq('id', ex.id); return ex.id }
  const { data: ins } = await supabase.from('lancamentos').insert(row).select('id').maybeSingle()
  return ins?.id ?? null
}

async function ingestMessage(
  supabase: any, userId: string, o: any, regras: Regra[], messageId: string, token: string, details: string[], titular: string,
): Promise<number> {
  const msg = await gmail(`messages/${messageId}?format=full`, token)
  const acc: Parts = { bodies: [], pdfs: [], csvs: [] }
  walkParts(msg.payload, acc)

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
      status: 'pendente', linha_digitavel: found.raw,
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
    } else { // bradesco_pdf
      for (const pdf of acc.pdfs) {
        const att = await gmail(`messages/${messageId}/attachments/${pdf.attachmentId}`, token)
        if (!att.data) continue
        const text = await pdfText(b64urlToBytes(att.data))
        const t = parseBradescoFatura(text, new Date().getUTCFullYear())
        if (t.length) {
          txs = t
          const maxd = t.map((x) => x.txDate).sort().at(-1)!
          const d = new Date(`${maxd}T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + 1)
          period = d.toISOString().slice(0, 7)
        }
        const b = boletoFromText(text)
        if (b?.dueDate) { fatTotal = b.amount; fatDue = b.dueDate; fatRaw = b.raw; period = period || b.dueDate.slice(0, 7) }
      }
    }
    if (!period || !txs.length) return 0

    // pagamento da fatura (apenas_pagamento) só se houver boleto
    let pagamentoId: string | null = null
    if (fatRaw && fatDue) {
      pagamentoId = await upsertPagamento(supabase, {
        user_id: userId, origem_id: o.id, conta_id: o.conta_id,
        kind: 'pagamento', sentido: 'saida', natureza: 'apenas_pagamento',
        valor: fatTotal ?? 0, data: fatDue, vencimento: fatDue, status: 'pendente',
        linha_digitavel: fatRaw, descricao: `${o.nome} (fatura)`, periodo: period,
      })
    }

    // detalhes: dedup por hash em JS, replace-by-(origem,período), insert
    const seen = new Set<string>()
    const rows: any[] = []
    for (const t of txs) {
      const hash = await txHash(userId, o.conta_id || '', t.txDate, t.amount, t.description)
      if (seen.has(hash)) continue
      seen.add(hash)
      rows.push({
        user_id: userId, origem_id: o.id, conta_id: o.conta_id, pagamento_id: pagamentoId,
        kind: 'detalhe', sentido: 'saida', natureza: 'despesa',
        valor: t.amount, data: t.txDate, descricao: t.description,
        categoria_id: resolveCategoria(t.description, regras) || o.categoria_default,
        periodo: period, hash,
      })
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
      const hash = await txHash(userId, o.conta_id || '', t.txDate, t.valor, t.descricao)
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
  return { userId, ingested, details }
}

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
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
  const authHeader = req.headers.get('Authorization')?.replace('Bearer ', '') || ''
  let targetUserId: string | null = null
  if (authHeader && authHeader !== serviceKey) {
    const { data } = await admin.auth.getUser(authHeader)
    targetUserId = data?.user?.id || null
  }

  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

  // Diagnóstico: { debug_message_id, user_id } → dumpa o texto extraído do(s)
  // anexo(s) e o nº de transações que o parser Bradesco acha.
  let payload: any = {}
  try { payload = await req.json() } catch { /* sem corpo */ }
  if (payload?.debug_message_id) {
    const { data: integ } = await admin.from('user_integrations').select('google_refresh_token').eq('user_id', payload.user_id).maybeSingle()
    const token = await googleAccessToken(integ.google_refresh_token, clientId, clientSecret)
    const msg = await gmail(`messages/${payload.debug_message_id}?format=full`, token)
    const acc: Parts = { bodies: [], pdfs: [], csvs: [] }
    walkParts(msg.payload, acc)
    const out: any = { pdfs: acc.pdfs.map((p) => p.name), csvs: acc.csvs.map((c) => c.name), dump: [] }
    for (const pdf of acc.pdfs.slice(0, 1)) {
      const att = await gmail(`messages/${payload.debug_message_id}/attachments/${pdf.attachmentId}`, token)
      const text = att.data ? await pdfText(b64urlToBytes(att.data)) : ''
      out.dump.push({ name: pdf.name, len: text.length, parsedBradesco: parseBradescoFatura(text, 2026).length, snippet: text.slice(0, 2800) })
    }
    for (const c of acc.csvs.slice(0, 1)) {
      const att = await gmail(`messages/${payload.debug_message_id}/attachments/${c.attachmentId}`, token)
      const text = att.data ? bytesToText(b64urlToBytes(att.data)) : ''
      out.csvDump = { name: c.name, len: text.length, snippet: text.slice(0, 2800) }
    }
    return json(out)
  }

  try {
    if (targetUserId) return json(await syncUser(admin, targetUserId, clientId, clientSecret))
    const { data: rows } = await admin.from('user_integrations').select('user_id')
    const results = []
    for (const r of rows || []) results.push(await syncUser(admin, r.user_id, clientId, clientSecret))
    return json({ results })
  } catch (e) {
    return json({ error: String(e) }, 500)
  }
})
