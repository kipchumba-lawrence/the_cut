// the_cut Money: M-Pesa transactions written by the 6 AM scheduled task (public.money_ingest),
// the month's budget from the budget sheet, and the last Ndovu statement. Read-only here, under
// row-level security: the app only ever sees the signed-in user's rows.
import { create } from 'zustand'
import { supabase } from './supabase.js'

// Not spending: money moved into investments or savings, and the ZIIDI routing wallet.
export const MOVED = new Set(['Investments', 'Savings'])
export const INCOME = new Set(['Income', 'PayPal', 'Received'])

export const ksh = (n, { sign = false } = {}) => {
  const v = Math.round(Number(n) || 0)
  return (v < 0 ? '−' : sign && v > 0 ? '+' : '') + 'KSh ' + Math.abs(v).toLocaleString('en-KE')
}

// Dates in Nairobi time, whatever the phone's zone.
const TZ = 'Africa/Nairobi'
export const eatDay = d => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(d))
export const eatMonth = d => eatDay(d).slice(0, 7)
export const eatTime = d => new Intl.DateTimeFormat('en-KE', { timeZone: TZ, hour: 'numeric', minute: '2-digit' }).format(new Date(d))
export const dayLabel = iso => new Date(iso + 'T12:00:00+03:00').toLocaleDateString('en-KE', { weekday: 'long', day: 'numeric', month: 'long', timeZone: TZ })
export const monthLabel = ym => new Date(ym + '-15T12:00:00+03:00').toLocaleDateString('en-KE', { month: 'long', year: 'numeric', timeZone: TZ })
export const daysSince = iso => Math.floor((Date.now() - new Date(iso + 'T00:00:00+03:00').getTime()) / 86400000)

export const useMoney = create((set) => ({
  tx: [], budgets: [], statement: null, run: null,
  loaded: false, error: null, signedIn: true,

  async load() {
    const { data: s } = await supabase.auth.getSession()
    if (!s.session) { set({ signedIn: false, loaded: true }); return }
    const since = new Date(Date.now() - 100 * 86400000).toISOString()
    const [tx, budgets, inv, run] = await Promise.all([
      supabase.from('money_tx').select('code, occurred_at, direction, kind, amount, fee, counterparty, account, category, routing')
        .gte('occurred_at', since).order('occurred_at', { ascending: false }).limit(2000),
      supabase.from('money_budget').select('*').order('month', { ascending: false }).limit(6),
      supabase.from('money_investments').select('*').order('as_of', { ascending: false }).limit(1).maybeSingle(),
      supabase.from('money_runs').select('ran_at, payload_subject, parsed, inserted, skipped, last_tx').order('ran_at', { ascending: false }).limit(1).maybeSingle(),
    ])
    const err = tx.error || budgets.error || inv.error || run.error
    if (err) { set({ error: err.message, loaded: true, signedIn: true }); return }
    set({ tx: tx.data || [], budgets: budgets.data || [], statement: inv.data || null, run: run.data || null, loaded: true, error: null, signedIn: true })
  },
}))

supabase.auth.onAuthStateChange(ev => {
  if (ev === 'SIGNED_IN' || ev === 'SIGNED_OUT') setTimeout(() => useMoney.getState().load(), 0)
})

/** Totals for one month (YYYY-MM, Nairobi time). Routing (ZIIDI) is always left out. */
export function monthSummary(tx, ym) {
  const rows = tx.filter(t => !t.routing && eatMonth(t.occurred_at) === ym)
  const by = new Map()
  let spent = 0, fees = 0, moved = 0, income = 0
  for (const t of rows) {
    const a = Number(t.amount) || 0, f = Number(t.fee) || 0
    if (t.direction === 'out') {
      fees += f
      if (MOVED.has(t.category)) { moved += a; continue }
      spent += a
      by.set(t.category, (by.get(t.category) || 0) + a)
    } else if (INCOME.has(t.category)) income += a
  }
  const categories = [...by.entries()].map(([category, amount]) => ({ category, amount })).sort((x, y) => y.amount - x.amount)
  const movedBy = {}
  for (const t of rows) if (t.direction === 'out' && MOVED.has(t.category)) movedBy[t.category] = (movedBy[t.category] || 0) + Number(t.amount)
  return { spent, fees, moved, movedBy, income, categories, count: rows.length }
}

/** The latest day (Nairobi) before today that has transactions, normally yesterday. */
export function lastDay(tx) {
  const today = eatDay(Date.now())
  for (const t of tx) { const d = eatDay(t.occurred_at); if (d < today && !t.routing) return d }
  return null
}

export const dayRows = (tx, iso) => tx.filter(t => !t.routing && eatDay(t.occurred_at) === iso)

/** Ndovu deposits seen in M-Pesa after the statement date. */
export function ndovuSince(tx, asOf) {
  const rows = tx.filter(t => t.direction === 'out' && /NDOVU/i.test(t.counterparty) && (!asOf || eatDay(t.occurred_at) > asOf))
  return { total: rows.reduce((s, t) => s + Number(t.amount), 0), count: rows.length, rows }
}

/** Monday-start week total of spending (Nairobi), for the brief. */
export function weekSpent(tx) {
  const now = new Date(eatDay(Date.now()) + 'T12:00:00+03:00')
  const dow = (now.getUTCDay() + 6) % 7
  const start = eatDay(now.getTime() - dow * 86400000)
  return tx.filter(t => !t.routing && t.direction === 'out' && !MOVED.has(t.category) && eatDay(t.occurred_at) >= start)
    .reduce((s, t) => s + Number(t.amount), 0)
}

/* ------------------------------------------------------- filters & analysis -- */

const DAY = 86400000
const isoAdd = (iso, n) => eatDay(new Date(iso + 'T12:00:00+03:00').getTime() + n * DAY)
const mondayOf = iso => { const d = new Date(iso + 'T12:00:00+03:00'); return isoAdd(iso, -((d.getUTCDay() + 6) % 7)) }
const monthStart = iso => iso.slice(0, 8) + '01'
const monthEnd = iso => { const [y, m] = iso.split('-').map(Number); return eatDay(Date.UTC(y, m, 0, 9)) }
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']

export const PERIODS = [
  { id: 'today', label: 'Today' }, { id: 'yesterday', label: 'Yesterday' },
  { id: 'this-week', label: 'This week' }, { id: 'last-week', label: 'Last week' },
  { id: 'this-month', label: 'This month' }, { id: 'last-month', label: 'Last month' },
  { id: 'last-30', label: 'Last 30 days' }, { id: 'all', label: 'All' },
]

/** A named period as Nairobi dates {from, to} (inclusive), plus the period before it. */
export function periodRange(id, now = Date.now()) {
  const today = eatDay(now)
  let from, to
  if (id === 'today') from = to = today
  else if (id === 'yesterday') from = to = isoAdd(today, -1)
  else if (id === 'this-week') { from = mondayOf(today); to = today }
  else if (id === 'last-week') { from = isoAdd(mondayOf(today), -7); to = isoAdd(from, 6) }
  else if (id === 'this-month') { from = monthStart(today); to = today }
  else if (id === 'last-month') { to = isoAdd(monthStart(today), -1); from = monthStart(to) }
  else if (id === 'last-30') { from = isoAdd(today, -29); to = today }
  else if (/^\d{4}-\d{2}$/.test(id)) { from = id + '-01'; to = monthEnd(from) }
  else if (/^last-\d+$/.test(id)) { const n = +id.slice(5); from = isoAdd(today, -(n - 1)); to = today }
  else return { from: null, to: null, prev: null, label: 'All time' }
  const days = Math.round((new Date(to + 'T12:00:00Z') - new Date(from + 'T12:00:00Z')) / DAY) + 1
  const prev = { from: isoAdd(from, -days), to: isoAdd(from, -1) }
  const label = PERIODS.find(p => p.id === id)?.label || (/^\d{4}-\d{2}$/.test(id) ? monthLabel(id) : `Last ${days} days`)
  return { from, to, prev, days, label }
}

/** Rows matching a filter: period, categories, text (payee or account), direction. */
export function filterTx(tx, { from, to, categories = [], q = '', dir = 'out', includeMoved = false } = {}) {
  const needle = q.trim().toLowerCase()
  return tx.filter(t => {
    if (t.routing) return false
    const d = eatDay(t.occurred_at)
    if (from && d < from) return false
    if (to && d > to) return false
    if (dir !== 'all' && t.direction !== dir) return false
    if (categories.length && !categories.includes(t.category)) return false
    if (!categories.length && dir === 'out' && !includeMoved && MOVED.has(t.category)) return false
    if (needle && !(`${t.counterparty} ${t.account || ''}`.toLowerCase().includes(needle))) return false
    return true
  })
}

/** Totals, per day, per category, top payees and the biggest one. */
export function analyze(rows, { from, to } = {}) {
  let total = 0, fees = 0
  const byCat = new Map(), byPayee = new Map(), byDay = new Map()
  for (const t of rows) {
    const a = Number(t.amount) || 0
    total += a; fees += Number(t.fee) || 0
    byCat.set(t.category, (byCat.get(t.category) || 0) + a)
    const p = byPayee.get(t.counterparty) || { name: t.counterparty, amount: 0, count: 0 }
    p.amount += a; p.count++; byPayee.set(t.counterparty, p)
    const d = eatDay(t.occurred_at); byDay.set(d, (byDay.get(d) || 0) + a)
  }
  const days = []
  if (from && to) for (let d = from; d <= to && days.length < 92; d = isoAdd(d, 1)) days.push({ d, amount: byDay.get(d) || 0 })
  const span = days.length || byDay.size || 1
  const biggest = rows.reduce((b, t) => (!b || Number(t.amount) > Number(b.amount) ? t : b), null)
  return {
    total, fees, count: rows.length, perDay: total / span, days, biggest,
    categories: [...byCat].map(([category, amount]) => ({ category, amount })).sort((a, b) => b.amount - a.amount),
    payees: [...byPayee.values()].sort((a, b) => b.amount - a.amount),
  }
}

/* ------------------------------------------------------------------ ask -- */

// Words that point at a category. Checked against the question, longest first.
const CAT_WORDS = {
  Fuel: ['fuel', 'petrol', 'diesel', 'gas station'],
  Food: ['food', 'glovo', 'eat', 'eating', 'meals', 'lunch', 'dinner', 'restaurant'],
  Utilities: ['utilities', 'utility', 'kplc', 'electricity', 'power', 'tokens', 'airtime', 'safaricom', 'bundles'],
  Investments: ['investments', 'investment', 'invested', 'ndovu', 'kcb'],
  Savings: ['savings', 'saved', 'saving', 'equity', 'im bank'],
  PayPal: ['paypal'],
  'M-Shwari': ['m-shwari', 'mshwari', 'loan'],
  'Tech / Hosting': ['hosting', 'truehost', 'domain', 'server', 'tech'],
  'Send money': ['send money', 'sent to people', 'transfers to people', 'people'],
  Other: ['other'],
}

/**
 * Turn a question into a filter. Understands periods ("last week", "yesterday", "in November",
 * "last 10 days"), categories ("fuel", "food", "glovo"), people and merchants ("to Irene",
 * "at TotalEnergies"), and money in vs out ("received", "earned"). Unknown words are ignored.
 */
export function parseQuestion(text, tx = [], now = Date.now()) {
  const s = ' ' + String(text || '').toLowerCase().replace(/[?.!,]/g, ' ').replace(/\s+/g, ' ') + ' '
  let period = 'this-month'
  const m = s.match(/ last (\d{1,3}) days? /)
  if (m) period = 'last-' + m[1]
  else if (/ today /.test(s)) period = 'today'
  else if (/ yesterday /.test(s)) period = 'yesterday'
  else if (/ (this|current) week /.test(s)) period = 'this-week'
  else if (/ (last|past|previous) week /.test(s)) period = 'last-week'
  else if (/ (last|previous) month /.test(s)) period = 'last-month'
  else if (/ (this|current) month /.test(s)) period = 'this-month'
  else if (/ (all time|ever|overall|in total) /.test(s)) period = 'all'
  else {
    const i = MONTHS.findIndex(n => s.includes(' ' + n + ' ') || s.includes(' ' + n.slice(0, 3) + ' '))
    if (i >= 0) {
      const today = eatDay(now); let y = +today.slice(0, 4)
      if (i + 1 > +today.slice(5, 7)) y--
      period = `${y}-${String(i + 1).padStart(2, '0')}`
    }
  }
  const dir = / (receive|received|got|earn|earned|income|came in|paid me) /.test(s) ? 'in' : 'out'
  const categories = []
  for (const [cat, words] of Object.entries(CAT_WORDS)) if (words.some(w => s.includes(' ' + w + ' ') || s.includes(' ' + w + 's '))) categories.push(cat)
  // A person or merchant: "to irene", "from alice", "at totalenergies", "on glovo" matched
  // against the names actually in the data.
  let q = ''
  const who = s.match(/ (?:to|from|at|with|on) ([a-z][a-z .'-]{2,30}?) (?:last|this|in|on|yesterday|today|during|for|since|$)/) || s.match(/ (?:to|from|at|with) ([a-z][a-z .'-]{2,30}) $/)
  if (who) {
    const name = who[1].trim()
    const hit = tx.find(t => t.counterparty.toLowerCase().includes(name) || (t.account || '').toLowerCase().includes(name))
    const isWord = Object.values(CAT_WORDS).flat().includes(name) || /^(fuel|food|me|my|the|a)$/.test(name)
    if (hit && !isWord) q = name
  }
  const intent = / (biggest|largest|most expensive) /.test(s) ? 'biggest'
    : / (how many|count|number of) /.test(s) ? 'count'
    : / (where|who|which) /.test(s) ? 'breakdown' : 'total'
  return { period, dir, categories, q, intent }
}

/** One plain sentence answering a parsed question over `tx`. */
export function answer(question, tx, now = Date.now()) {
  const f = parseQuestion(question, tx, now)
  const r = periodRange(f.period, now)
  const rows = filterTx(tx, { from: r.from, to: r.to, categories: f.categories, q: f.q, dir: f.dir, includeMoved: true })
  const a = analyze(rows, r)
  const what = [f.categories.join(' and ').toLowerCase(), f.q && (f.dir === 'in' ? 'from ' : 'to ') + f.q.replace(/\b\w/g, c => c.toUpperCase())].filter(Boolean).join(' ')
  const when = r.label.toLowerCase().replace(/^all$/, 'in total')
  const range = r.from ? ` (${fmtShort(r.from)}${r.to !== r.from ? ' to ' + fmtShort(r.to) : ''})` : ''
  let text
  if (!rows.length) text = `Nothing ${f.dir === 'in' ? 'received' : 'spent'}${what ? ' on ' + what : ''} ${when}${range}.`
  else if (f.intent === 'biggest') text = `Biggest ${f.dir === 'in' ? 'payment in' : 'spend'}${what ? ' on ' + what : ''} ${when}: ${ksh(a.biggest.amount)} ${f.dir === 'in' ? 'from' : 'to'} ${a.biggest.counterparty} on ${fmtShort(eatDay(a.biggest.occurred_at))}.`
  else if (f.intent === 'count') text = `${a.count} transaction${a.count === 1 ? '' : 's'}${what ? ' on ' + what : ''} ${when}${range}, ${ksh(a.total)} in all.`
  else text = `You ${f.dir === 'in' ? 'received' : 'spent'} ${ksh(a.total)}${what ? ' on ' + what : ''} ${when}${range}, in ${a.count} transaction${a.count === 1 ? '' : 's'}${a.fees >= 1 ? `, plus ${ksh(a.fees)} in M-Pesa fees` : ''}.`
  // Say when the data does not reach back to the start of the period.
  const first = tx.length ? eatDay(tx[tx.length - 1].occurred_at) : null
  const partial = r.from && first && first > r.from
  return { text, partial: partial ? `Your M-Pesa data starts on ${fmtShort(first)}, so the days before that are not counted.` : null, filter: f, range: r, rows, analysis: a }
}

const fmtShort = iso => new Date(iso + 'T12:00:00+03:00').toLocaleDateString('en-KE', { day: 'numeric', month: 'short', timeZone: TZ })

/* --------------------------------------------------------------- ask AI -- */

/**
 * Ask the AI (supabase/functions/ask) about the signed-in user's money. Resolves to
 * {answer} or {error, code}; code 'no-ai' means no AI key is set up, so callers fall back
 * to answer() above.
 */
export async function askAI(question, history = []) {
  const { SUPABASE_URL, SUPABASE_ANON_KEY, accessToken } = await import('./supabase.js')
  const token = await accessToken()
  if (!token) return { error: 'Sign in to ask about your money.', code: 'auth' }
  try {
    const res = await fetch(SUPABASE_URL + '/functions/v1/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: SUPABASE_ANON_KEY, Authorization: 'Bearer ' + token },
      body: JSON.stringify({ question, history }),
    })
    const j = await res.json().catch(() => ({}))
    if (!res.ok) return { error: j.error || 'The assistant is not available.', code: j.code || String(res.status) }
    return { answer: j.answer }
  } catch {
    return { error: 'No connection.', code: 'network' }
  }
}

/* ------------------------------------------------------ month by month -- */

// Up to a year of transactions for the Spending page; the Money tab keeps its 100 days.
export const useSpendHistory = create((set) => ({
  tx: [], loaded: false, error: null,
  async load(months = 12) {
    const { data: s } = await supabase.auth.getSession()
    if (!s.session) { set({ tx: [], loaded: true, error: null }); return }
    const d = new Date(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - (months - 1))
    const { data, error } = await supabase.from('money_tx').select('code, occurred_at, direction, amount, fee, counterparty, category, routing')
      .gte('occurred_at', d.toISOString().slice(0, 10)).order('occurred_at', { ascending: false }).limit(10000)
    set({ tx: data || [], loaded: true, error: error ? error.message : null })
  },
}))

const daysIn = ym => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate() }

/**
 * Spending per month and per category, oldest month first. Only money out counts; investments,
 * savings and ZIIDI routing are left out, as on the Money tab. Months before the first
 * transaction are not shown (no data is not the same as nothing spent).
 */
export function monthlySpend(tx, { max = 12, now = Date.now() } = {}) {
  const rows = tx.filter(t => !t.routing)
  const current = eatMonth(now)
  if (!rows.length) return { months: [{ ym: current, total: 0, byCat: {}, partialFrom: null, days: Number(eatDay(now).slice(8)), daysIn: daysIn(current), current: true }], categories: [], first: null }
  const first = rows.reduce((m, t) => { const d = eatDay(t.occurred_at); return d < m ? d : m }, '9999')
  const yms = []
  for (let ym = first.slice(0, 7); ym <= current; ) {
    yms.push(ym)
    const [y, m] = ym.split('-').map(Number)
    ym = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`
  }
  const keep = yms.slice(-max)
  const byYm = new Map(keep.map(ym => [ym, { ym, total: 0, byCat: {} }]))
  const catTotals = new Map()
  for (const t of rows) {
    if (t.direction !== 'out' || MOVED.has(t.category)) continue
    const mo = byYm.get(eatMonth(t.occurred_at))
    if (!mo) continue
    const a = Number(t.amount) || 0
    mo.total += a
    mo.byCat[t.category] = (mo.byCat[t.category] || 0) + a
    catTotals.set(t.category, (catTotals.get(t.category) || 0) + a)
  }
  const months = keep.map(ym => {
    const mo = byYm.get(ym)
    const isCur = ym === current
    return { ...mo, current: isCur, daysIn: daysIn(ym), days: isCur ? Number(eatDay(now).slice(8)) : daysIn(ym),
      partialFrom: ym === first.slice(0, 7) && first.slice(8) !== '01' ? first : null }
  })
  const categories = [...catTotals].sort((a, b) => b[1] - a[1]).map(([c]) => c)
  return { months, categories, first }
}

const pct = (a, b) => (b ? Math.round(((a - b) / b) * 100) : null)

/**
 * A few plain sentences about one month against the month before it: the biggest categories,
 * what rose and fell most, the pace of a month still running and the target, if one is set.
 * `cat` narrows everything to one category.
 */
export function spendInsights(data, ym, { target = 0, cat = null } = {}) {
  const i = data.months.findIndex(m => m.ym === ym)
  if (i < 0) return []
  const mo = data.months[i]
  const prev = i > 0 && !data.months[i - 1].partialFrom ? data.months[i - 1] : null
  const val = m => (cat ? m.byCat[cat] || 0 : m.total)
  const out = []
  const name = monthLabel(ym).replace(/ \d{4}$/, '')
  const pname = prev ? monthLabel(prev.ym).replace(/ \d{4}$/, '') : ''
  const total = val(mo)
  if (!total) return [{ icon: 'chart', text: cat ? `Nothing spent on ${cat} in ${name}` : `Nothing spent in ${name} yet` }]

  if (!cat) {
    const cats = Object.entries(mo.byCat).sort((a, b) => b[1] - a[1])
    const [c1, a1] = cats[0]
    out.push({ icon: 'chart', text: `${c1} is the biggest share of ${name}: ${ksh(a1)}, ${Math.round((a1 / total) * 100)}% of everything spent` })
    if (cats.length > 3) {
      const top3 = cats.slice(0, 3)
      out.push({ icon: 'list', text: `${top3.map(c => c[0]).join(', ')} together take ${Math.round((top3.reduce((s, c) => s + c[1], 0) / total) * 100)}%` })
    }
    if (prev && !mo.current) {
      const ch = Object.keys({ ...mo.byCat, ...prev.byCat }).map(c => ({ c, d: (mo.byCat[c] || 0) - (prev.byCat[c] || 0), p: pct(mo.byCat[c] || 0, prev.byCat[c] || 0) }))
      const up = ch.filter(x => x.d > 0).sort((a, b) => b.d - a.d)[0]
      const down = ch.filter(x => x.d < 0).sort((a, b) => a.d - b.d)[0]
      if (up) out.push({ icon: 'arrowUp', text: `${up.c} rose the most: ${ksh(up.d, { sign: true })} vs ${pname}${up.p != null ? ` (${up.p > 0 ? '+' : ''}${up.p}%)` : ''}` })
      if (down) out.push({ icon: 'arrowDown', text: `${down.c} fell the most: ${ksh(down.d)} vs ${pname}${down.p != null ? ` (${down.p}%)` : ''}` })
    }
  }
  if (prev && !mo.current) {
    const p = pct(total, val(prev))
    if (p != null) out.push({ icon: p > 0 ? 'arrowUp' : 'arrowDown', text: `${ksh(total)} in ${name}, ${p === 0 ? 'the same as' : `${Math.abs(p)}% ${p > 0 ? 'more than' : 'less than'}`} ${pname} (${ksh(val(prev))})` })
  }
  if (mo.current && mo.days > 0 && mo.days < mo.daysIn) {
    const pace = (total / mo.days) * mo.daysIn
    out.push({ icon: 'clock', text: `At this pace ${name} ends near ${ksh(pace)}${prev ? `, against ${ksh(val(prev))} in ${pname}` : ''}` })
  }
  if (target > 0 && !cat) {
    const left = target - total
    out.push({ icon: 'wallet', text: left >= 0 ? `${ksh(left)} left of your ${ksh(target)} target` : `${ksh(-left)} over your ${ksh(target)} target` })
  }
  return out
}

const TARGET_KEY = 'cutgym_spend_target'
export const readTarget = () => { try { return Number(localStorage.getItem(TARGET_KEY)) || 0 } catch { return 0 } }
export const writeTarget = n => { try { n > 0 ? localStorage.setItem(TARGET_KEY, String(Math.round(n))) : localStorage.removeItem(TARGET_KEY) } catch { /* private mode */ } }
