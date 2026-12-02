// the_cut → Money: this month's M-Pesa spending by category against the budget sheet,
// yesterday's transactions, and the investments card. Data is written each morning by the
// scheduled task (supabase money_ingest); this screen only reads it.
import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import Icon from '../components/Icon.jsx'
import { useStore } from '../store/useStore.js'
import {
  useMoney, monthSummary, lastDay, dayRows, ndovuSince, ksh, eatDay, eatMonth, eatTime,
  dayLabel, monthLabel, daysSince, MOVED,
} from '../lib/money.js'

const CAT_COLOR = {
  Food: 'var(--mango)', Utilities: 'var(--blue)', 'Send money': 'var(--moss)', Fuel: 'var(--clay)',
  'Tech / Hosting': '#9b8ec4', PayPal: '#6fa8a0', 'M-Shwari': '#c9a26b', Other: 'var(--label-3)',
}
const colorOf = c => CAT_COLOR[c] || 'var(--label-3)'

function Budget({ sum, budget }) {
  const limit = Number(budget?.planned_spend) || 0
  const pct = limit ? sum.spent / limit : 0
  const tone = pct >= 1 ? 'over' : pct >= 0.8 ? 'warn' : ''
  return <div className="card cg-hero cg-money-hero">
    <div className="cg-mh-top">
      <span className="cg-eyebrow"><Icon name="flame" /> Spent this month</span>
      {budget && <span className="cg-mh-of">of {ksh(limit)}</span>}
    </div>
    <div className="cg-mh-num">{ksh(sum.spent)}</div>
    {budget ? <>
      <div className={'cg-mbar ' + tone}><div style={{ width: Math.min(100, pct * 100) + '%' }} /></div>
      <div className="cg-mh-row">
        <span>{Math.round(pct * 100)}% used</span>
        <span className={tone === 'over' ? 'neg' : ''}>{limit - sum.spent >= 0 ? ksh(limit - sum.spent) + ' left' : ksh(sum.spent - limit) + ' over'}</span>
      </div>
    </> : <div className="muted small">No budget for this month yet. It comes from the budget sheet each morning.</div>}
    <div className="cg-mh-mini">
      <div><b>{ksh(sum.income)}</b><span>in</span></div>
      <div><b>{ksh(sum.moved)}</b><span>invested &amp; saved</span></div>
      <div><b>{ksh(sum.fees)}</b><span>M-Pesa fees</span></div>
    </div>
  </div>
}

function Categories({ sum, budget }) {
  const max = Math.max(1, ...sum.categories.map(c => c.amount))
  if (!sum.categories.length) return <div className="card cg-empty"><Icon name="chart" /><span>No spending recorded this month yet.</span></div>
  return <div className="card">
    <div className="cg-card-h"><span>By category</span><em>{sum.categories.length} categories</em></div>
    <div className="cg-cats">
      {sum.categories.map(c => <div key={c.category} className="cg-cat">
        <div className="cg-cat-top"><span><i style={{ background: colorOf(c.category) }} />{c.category}</span><b>{ksh(c.amount)}</b></div>
        <div className="cg-cat-bar"><div style={{ width: (c.amount / max) * 100 + '%', background: colorOf(c.category) }} /></div>
      </div>)}
    </div>
    {Object.keys(sum.movedBy).length > 0 && <div className="cg-moved">
      <div className="cg-sub">Moved, not spent</div>
      {Object.entries(sum.movedBy).map(([k, v]) => <div key={k} className="cg-moved-row"><span>{k}</span><b>{ksh(v)}</b></div>)}
    </div>}
    {budget?.categories?.length > 0 && <div className="cg-moved">
      <div className="cg-sub">Planned in the budget sheet</div>
      {budget.categories.filter(c => Number(c.planned) > 0).map(c => <div key={c.category} className="cg-moved-row"><span>{c.category}</span><b>{ksh(c.planned)}</b></div>)}
    </div>}
  </div>
}

function TxList({ rows }) {
  return <div className="card cg-list">{rows.map(t => {
    const out = t.direction === 'out'
    return <div key={t.code} className="cg-li">
      <div>
        <span className="cg-tag" style={{ color: out ? colorOf(t.category) : 'var(--acc-ink)' }}>{t.category}</span>
        <div className="cg-li-t">{t.counterparty}{t.account && !/^\d{5,}$/.test(t.account) ? <span className="muted"> · {t.account}</span> : null}</div>
      </div>
      <div className="cg-li-r">
        <b className={out ? '' : 'cg-in'}>{out ? '' : '+'}{ksh(t.amount)}</b>
        <small>{eatTime(t.occurred_at)}{Number(t.fee) > 0 ? ` · fee ${Math.round(t.fee)}` : ''}</small>
      </div>
    </div>
  })}</div>
}

function Investments({ statement, tx }) {
  if (!statement) return null
  const since = ndovuSince(tx, statement.as_of)
  const age = daysSince(statement.as_of)
  const asOf = new Date(statement.as_of + 'T12:00:00+03:00').toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' })
  return <div className="card cg-invest">
    <div className="cg-card-h"><span>Investments · Ndovu</span><em>{statement.holdings?.length || 0} holdings</em></div>
    <div className="cg-inv-row">
      <div><b>${Number(statement.value_usd || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</b><span>USD account</span></div>
      <div><b>{ksh(statement.value_kes)}</b><span>KES account</span></div>
    </div>
    {since.count > 0 && <div className="cg-inv-dep">
      <Icon name="arrowUp" /> {ksh(since.total)} deposited since the statement ({since.count} transfer{since.count === 1 ? '' : 's'} by M-Pesa)
    </div>}
    <div className={'cg-stale' + (age > 35 ? ' old' : '')}>Last updated {asOf} · {age} day{age === 1 ? '' : 's'} ago{age > 35 ? '. Values are from the last Ndovu statement; check the Ndovu app for today’s value.' : ''}</div>
  </div>
}

export default function Money() {
  const nav = useNavigate()
  const user = useStore(s => s.user)
  const { tx, budgets, statement, run, loaded, error, signedIn, load } = useMoney()
  useEffect(() => { load() }, [load, user?.id])

  const months = useMemo(() => {
    const set = new Set(tx.map(t => eatMonth(t.occurred_at)))
    set.add(eatMonth(Date.now()))
    return [...set].sort().reverse().slice(0, 4)
  }, [tx])
  const [ym, setYm] = useState(eatMonth(Date.now()))
  const sum = useMemo(() => monthSummary(tx, ym), [tx, ym])
  const budget = budgets.find(b => b.month.slice(0, 7) === ym)
  const day = useMemo(() => lastDay(tx), [tx])
  const rows = day ? dayRows(tx, day) : []
  const yesterday = eatDay(Date.now() - 86400000)

  const updated = run ? new Date(run.ran_at).toLocaleString('en-KE', { timeZone: 'Africa/Nairobi', weekday: 'short', hour: 'numeric', minute: '2-digit' }) : null
  const stale = run?.last_tx && daysSince(eatDay(run.last_tx)) > 2

  return <div className="narrow cg-money">
    <div className="hdr">
      <div><h1>Money</h1><div className="sub">{updated ? `Synced ${updated} · M-Pesa` : 'M-Pesa, budget and investments'}</div></div>
      <button className="iconbtn" onClick={() => nav('/settings')} aria-label="Settings"><Icon name="gear" /></button>
    </div>

    {!signedIn ? <div className="card cg-empty"><Icon name="lock" /><span>Sign in to see your money. It never leaves your account.</span></div>
    : !loaded ? <div className="card muted small">Loading…</div>
    : error ? <div className="cg-msg err">{error}</div>
    : <>
      {stale && <div className="cg-banner">No new M-Pesa data since {dayLabel(eatDay(run.last_tx))}. The figures below are from the last payload.</div>}
      {months.length > 1 && <div className="cg-days">
        {months.map(m => <button key={m} className={'cg-day' + (m === ym ? ' on' : '')} onClick={() => setYm(m)}>{monthLabel(m).replace(/ \d{4}$/, '')}</button>)}
      </div>}
      <Budget sum={sum} budget={budget} />
      <Categories sum={sum} budget={budget} />

      <div className="cg-sect">{day === yesterday ? 'Yesterday' : day ? dayLabel(day) : 'Transactions'}{rows.length ? ` · ${ksh(rows.filter(t => t.direction === 'out' && !MOVED.has(t.category)).reduce((s, t) => s + Number(t.amount), 0))} spent` : ''}</div>
      {rows.length ? <TxList rows={rows} /> : <div className="card cg-empty"><Icon name="bowl" /><span>No transactions yet.</span></div>}

      <Investments statement={statement} tx={tx} />
      <p className="muted small cg-foot-note">ZIIDI transfers are routing between wallets and are left out of every total. Amounts in KSh.</p>
    </>}
  </div>
}
