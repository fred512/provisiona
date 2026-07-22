import { createClient } from 'jsr:@supabase/supabase-js@2'

// A orquestração da ingestão (varre Gmail por origem, roteia parser, grava
// lancamentos) é preenchida na Task 6. Aqui só o esqueleto do endpoint.
async function syncUser(_supabase: any, userId: string, _clientId: string, _clientSecret: string) {
  return { userId, ingested: 0 }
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
