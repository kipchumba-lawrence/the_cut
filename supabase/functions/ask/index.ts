// the_cut "Ask": answers questions about the signed-in user's money with an AI model.
//
// The function reads only the caller's own rows (their access token, row-level security), turns
// them into a compact summary plus the transaction list, and sends that with the question to
// the model. Provider: Gemini when GEMINI_API_KEY is set, else Claude when ANTHROPIC_API_KEY is
// set. Without either it answers 503 {code:'no-ai'} and the app falls back to its own parser.
import { createClient } from 'npm:@supabase/supabase-js@2'

const URL_ = Deno.env.get('SUPABASE_URL')!
const ANON = Deno.env.get('SUPABASE_ANON_KEY')!
const GEMINI = Deno.env.get('GEMINI_API_KEY')
const GEMINI_MODEL = Deno.env.get('GEMINI_MODEL') || 'gemini-2.5-flash'
const ANTHROPIC = Deno.env.get('ANTHROPIC_API_KEY')
const ANTHROPIC_MODEL = Deno.env.get('ANTHROPIC_MODEL') || 'claude-haiku-5-5'
const DAILY_LIMIT = 60

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

const TZ = 'Africa/Nairobi'
const day = (d: string | number | Date) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(d))
const time = (d: string) => new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }).format(new Date(d))
const MOVED = new Set(['Investments', 'Savings'])
const INCOME = new Set(['Income', 'PayPal', 'Received'])
const r0 = (n: number) => Math.round(n)

function context(tx: any[], budgets: any[], inv: any, run: any) {
  const months: Record<string, any> = {}
  for (const t of tx) {
    const m = day(t.occurred_at).slice(0, 7)
    const s = months[m] ||= { spent: 0, income: 0, saved_or_invested: 0, loans_in: 0, other_in: 0, fees: 0, by_category: {} as Record<string, number> }
    const a = Number(t.amount)
    if (t.direction === 'out') {
      s.fees += Number(t.fee) || 0
      if (MOVED.has(t.category)) s.saved_or_invested += a
      else { s.spent += a; s.by_category[t.category] = (s.by_category[t.category] || 0) + a }
    } else if (INCOME.has(t.category)) s.income += a
    else if (t.category === 'M-Shwari') s.loans_in += a
    else s.other_in += a
  }
  for (const s of Object.values(months)) {
    for (const k of Object.keys(s)) if (typeof s[k] === 'number') s[k] = r0(s[k])
    for (const k of Object.keys(s.by_category)) s.by_category[k] = r0(s.by_category[k])
    s.net = s.income - s.spent - s.fees
  }
  const lines = tx.map(t => [day(t.occurred_at), time(t.occurred_at), t.direction, Number(t.amount), Number(t.fee) || 0, t.category, t.counterparty + (t.account && !/^\d+$/.test(t.account) ? ' / ' + t.account : '')].join(','))
  return [
    `Today (Nairobi): ${day(Date.now())}, ${new Intl.DateTimeFormat('en-GB', { timeZone: TZ, weekday: 'long' }).format(new Date())}. Weeks run Monday to Sunday.`,
    `M-Pesa data covers ${tx.length ? day(tx[tx.length - 1].occurred_at) : 'nothing'} to ${tx.length ? day(tx[0].occurred_at) : 'nothing'} (last sync ${run?.ran_at ? day(run.ran_at) : 'unknown'}). Days outside that range are unknown, not zero.`,
    `Monthly summary (KSh; spent excludes savings, investments and fees; net = income - spent - fees):\n${JSON.stringify(months)}`,
    `Budget from the budget sheet (KSh; planned_spend is the monthly spending limit):\n${JSON.stringify(budgets.map(b => ({ month: b.month.slice(0, 7), budget: b.budget, planned_spend: b.planned_spend, planned_savings: b.savings, categories: b.categories })))}`,
    inv ? `Last Ndovu statement, as at ${inv.as_of}: USD account $${inv.value_usd}, KES account KSh ${inv.value_kes}; holdings ${JSON.stringify(inv.holdings)}. Deposits made after that date appear in the transactions as sends to NDOVU WEALTH LIMITED.` : 'No Ndovu statement on file.',
    `Transactions, newest first (date,time,direction,amount KSh,fee KSh,category,payee):\n${lines.join('\n')}`,
  ].join('\n\n')
}

const SYSTEM = `You are the money assistant inside Lawrence's the_cut app. Answer questions about his own M-Pesa money using only the data given. He reads on a phone.
Rules:
- Work the numbers out from the transactions; add carefully. Money in KSh, written like "KSh 12,345".
- "Saved" can mean two things; say which you use: money moved to Savings/Investments (Equity, IM Bank, Ndovu, KCB), or income minus spending. When asked how much he saved, give both briefly.
- ZIIDI is a routing wallet and is already removed. M-Shwari is a loan, not income.
- If the period asked about starts before the data does, say the data only starts on that date.
- Be short: the answer first in one sentence, then at most 4 short bullets of detail or one useful observation. No tables, no headings.
- Never tell him to buy or sell an investment; facts only. Never invent transactions or balances.`

async function callModel(system: string, messages: { role: string, content: string }[]) {
  if (GEMINI) {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${GEMINI}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: messages.map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
        generationConfig: { temperature: 0.2, maxOutputTokens: 800 },
      }),
    })
    const j = await res.json()
    if (!res.ok) throw new Error(j?.error?.message || 'AI error ' + res.status)
    return (j.candidates?.[0]?.content?.parts || []).map((p: any) => p.text || '').join('').trim()
  }
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': ANTHROPIC!, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: ANTHROPIC_MODEL, max_tokens: 800, system, messages }),
  })
  const j = await res.json()
  if (!res.ok) throw new Error(j?.error?.message || 'AI error ' + res.status)
  return (j.content || []).map((c: any) => c.text || '').join('').trim()
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json(405, { error: 'POST only' })
  if (!GEMINI && !ANTHROPIC) return json(503, { error: 'No AI key is set up yet.', code: 'no-ai' })

  const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '')
  const db = createClient(URL_, ANON, { global: { headers: { Authorization: 'Bearer ' + token } }, auth: { persistSession: false } })
  const { data: auth } = token ? await db.auth.getUser(token) : { data: { user: null } }
  if (!auth?.user) return json(401, { error: 'Sign in to ask about your money.' })

  let body: any
  try { body = await req.json() } catch { return json(400, { error: 'invalid json' }) }
  const question = String(body?.question || '').trim().slice(0, 500)
  if (!question) return json(400, { error: 'Ask a question.' })
  const history = (Array.isArray(body?.history) ? body.history : []).slice(-6)
    .filter((m: any) => (m?.role === 'user' || m?.role === 'assistant') && typeof m.content === 'string')
    .map((m: any) => ({ role: m.role, content: m.content.slice(0, 2000) }))

  // A daily cap, so a stuck loop cannot run up the AI bill.
  const since = new Date(Date.now() - 86400000).toISOString()
  const { count } = await db.from('money_asks').select('id', { count: 'exact', head: true }).gte('asked_at', since)
  if ((count || 0) >= DAILY_LIMIT) return json(429, { error: `That is ${DAILY_LIMIT} questions in a day; try again tomorrow.` })

  const from = new Date(Date.now() - 120 * 86400000).toISOString()
  const [tx, budgets, inv, run] = await Promise.all([
    db.from('money_tx').select('occurred_at, direction, amount, fee, counterparty, account, category').eq('routing', false)
      .gte('occurred_at', from).order('occurred_at', { ascending: false }).limit(1500),
    db.from('money_budget').select('*').order('month', { ascending: false }).limit(4),
    db.from('money_investments').select('*').order('as_of', { ascending: false }).limit(1).maybeSingle(),
    db.from('money_runs').select('ran_at').order('ran_at', { ascending: false }).limit(1).maybeSingle(),
  ])
  if (tx.error) return json(500, { error: tx.error.message })

  const ctx = context(tx.data || [], budgets.data || [], inv.data, run.data)
  const messages = [
    { role: 'user', content: 'Here is my money data.\n\n' + ctx },
    { role: 'assistant', content: 'Got it. Ask me anything about it.' },
    ...history,
    { role: 'user', content: question },
  ]
  try {
    const text = await callModel(SYSTEM, messages)
    await db.from('money_asks').insert({ question })
    return json(200, { answer: text || 'I could not work that out.', provider: GEMINI ? 'gemini' : 'claude' })
  } catch (e) {
    return json(502, { error: 'The AI did not answer: ' + (e as Error).message })
  }
})
