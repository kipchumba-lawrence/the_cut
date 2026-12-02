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
