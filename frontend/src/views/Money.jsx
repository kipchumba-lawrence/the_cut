// the_cut → Money: this month's M-Pesa spending by category against the budget sheet,
// yesterday's transactions, and the investments card. Data is written each morning by the
// scheduled task (supabase money_ingest); this screen only reads it.
import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import Icon from '../components/Icon.jsx'
import { useStore } from '../store/useStore.js'
import {
  useMoney, monthSummary, lastDay, dayRows, ndovuSince, ksh, eatDay, eatMonth, eatTime,
  dayLabel, monthLabel, daysSince, MOVED, PERIODS, periodRange, filterTx, analyze, answer, askAI,
} from '../lib/money.js'

const CAT_COLOR = {
  Food: 'var(--mango)', Utilities: 'var(--blue)', 'Send money': 'var(--moss)', Fuel: 'var(--clay)',
  'Tech / Hosting': '#9b8ec4', PayPal: '#6fa8a0', 'M-Shwari': '#c9a26b', Other: 'var(--label-3)',
}
export const colorOf = c => CAT_COLOR[c] || 'var(--label-3)'

function Budget({ sum, budget }) {
  const limit = Number(budget?.planned_spend) || 0
  const pct = limit ? sum.spent / limit : 0
  const tone = pct >= 1 ? 'over' : pct >= 0.8 ? 'warn' : ''
  return <div className="card cg-hero cg-money-hero">
    <div className="cg-mh-top">
      <span className="cg-eyebrow">Spent this month</span>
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

function TxList({ rows, flat }) {
  return <div className={(flat ? '' : 'card ') + 'cg-list'}>{rows.map(t => {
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


/* ---------------------------------------------------------------- ask -- */

const short = iso => new Date(iso + 'T12:00:00+03:00').toLocaleDateString('en-KE', { day: 'numeric', month: 'short', timeZone: 'Africa/Nairobi' })

const EXAMPLES = ['How much did I save this month?', 'How much did I spend on fuel last week?', 'Where is most of my money going?', 'Am I on track with my budget?']

function Ask({ tx, onAnswer }) {
  const [q, setQ] = useState('')
  const [thread, setThread] = useState([])     // [{role:'user'|'assistant', content, local?, partial?, pending?}]
  const [busy, setBusy] = useState(false)
  const ask = async text => {
    const t = (text ?? q).trim()
    if (!t || busy) return
    setQ('')
    // The app's own reading of the question sets Explore at once; the AI answer follows.
    const local = answer(t, tx)
    onAnswer(local.filter)
    const history = thread.filter(m => !m.pending).map(({ role, content }) => ({ role, content }))
    setThread(th => [...th, { role: 'user', content: t }, { role: 'assistant', content: '', pending: true }])
    setBusy(true)
    const r = await askAI(t, history)
    setBusy(false)
    setThread(th => {
      const out = th.slice(0, -1)
      if (r.answer) out.push({ role: 'assistant', content: r.answer })
      else out.push({ role: 'assistant', content: local.text, local: true, partial: local.partial, note: r.code === 'no-ai' ? null : r.error })
      return out
    })
  }
  return <div className="card cg-ask">
    {thread.length > 0 && <div className="cg-thread">
      {thread.map((m, i) => <div key={i} className={'cg-msg-b ' + m.role}>
        {m.pending ? <span className="cg-dots"><i /><i /><i /></span> : <Lines text={m.content} />}
        {m.partial && <p className="muted small">{m.partial}</p>}
        {m.note && <p className="muted small">{m.note} This answer is the app's own quick count.</p>}
      </div>)}
    </div>}
    <form onSubmit={e => { e.preventDefault(); ask() }} className="cg-ask-row">
      <Icon name="search" />
      <input className="cg-ask-in" value={q} onChange={e => setQ(e.target.value)} placeholder={thread.length ? 'Ask a follow-up' : 'Ask about your money'} enterKeyHint="send" />
      {thread.length > 0 && !q && <button type="button" className="cg-ask-x" aria-label="New conversation" onClick={() => setThread([])}><Icon name="xmark" /></button>}
    </form>
    {!thread.length && <div className="cg-ask-ex">{EXAMPLES.map(e => <button key={e} type="button" onClick={() => ask(e)}>{e}</button>)}</div>}
  </div>
}

// Plain text with "- " bullets and **bold**, as the model writes it.
function Lines({ text }) {
  const parts = String(text).split(/\n+/).filter(Boolean)
  const bold = s => s.split(/\*\*(.+?)\*\*/g).map((x, i) => i % 2 ? <b key={i}>{x}</b> : x)
  return <>{parts.map((l, i) => /^\s*[-*•]\s+/.test(l)
    ? <div key={i} className="cg-bul">{bold(l.replace(/^\s*[-*•]\s+/, ''))}</div>
    : <p key={i}>{bold(l)}</p>)}</>
}

/* ------------------------------------------------------------ explore -- */

function Bars({ days }) {
  const max = Math.max(1, ...days.map(d => d.amount))
  const step = days.length > 14 ? Math.ceil(days.length / 7) : 1
  return <div className="cg-xbars" role="img" aria-label="Spending per day">
    {days.map((d, i) => <div key={d.d} className="cg-xbar" title={`${d.d}: ${ksh(d.amount)}`}>
      <div className="cg-xbar-t"><div style={{ height: d.amount ? Math.max(3, (d.amount / max) * 100) + '%' : 0 }} /></div>
      <span>{i % step === 0 ? new Date(d.d + 'T12:00:00+03:00').toLocaleDateString('en-KE', days.length > 8 ? { day: 'numeric' } : { weekday: 'narrow' }) : ''}</span>
    </div>)}
  </div>
}

function Explore({ tx, filter, setFilter }) {
  const r = periodRange(filter.period)
  const rows = useMemo(() => filterTx(tx, { from: r.from, to: r.to, categories: filter.categories, q: filter.q, dir: filter.dir, includeMoved: filter.categories.length > 0 }), [tx, filter, r.from, r.to])
  const prevRows = useMemo(() => r.prev ? filterTx(tx, { ...r.prev, categories: filter.categories, q: filter.q, dir: filter.dir, includeMoved: filter.categories.length > 0 }) : [], [tx, filter, r.prev?.from])
  const a = useMemo(() => analyze(rows, r), [rows, r.from, r.to])
  const prevTotal = prevRows.reduce((s, t) => s + Number(t.amount), 0)
  const first = tx.length ? eatDay(tx[tx.length - 1].occurred_at) : null
  const prevKnown = r.prev && first && first <= r.prev.from
  const change = prevKnown && prevTotal > 0 ? (a.total - prevTotal) / prevTotal : null
  const cats = useMemo(() => [...new Set(tx.filter(t => !t.routing && (filter.dir === 'all' || t.direction === filter.dir)).map(t => t.category))].sort(), [tx, filter.dir])
  const [showAll, setShowAll] = useState(false)
  const set = patch => { setFilter({ ...filter, ...patch }); setShowAll(false) }
  const toggleCat = c => set({ categories: filter.categories.includes(c) ? filter.categories.filter(x => x !== c) : [...filter.categories, c] })
  const byDay = useMemo(() => {
    const m = new Map()
    for (const t of rows) { const d = eatDay(t.occurred_at); if (!m.has(d)) m.set(d, []); m.get(d).push(t) }
    return [...m]
  }, [rows])
  const shown = showAll ? byDay : byDay.slice(0, 5)

  return <div className="card cg-explore">
    <div className="cg-card-h"><span>Explore</span><em>{r.from ? (r.from === r.to ? short(r.from) : `${short(r.from)} to ${short(r.to)}`) : 'All data'}</em></div>
    <div className="cg-chiprow">{PERIODS.map(p => <button key={p.id} className={'cg-pill' + (filter.period === p.id ? ' on' : '')} onClick={() => set({ period: p.id })}>{p.label}</button>)}
      {/^\d{4}-\d{2}$|^last-\d+$/.test(filter.period) && !PERIODS.some(p => p.id === filter.period) && <button className="cg-pill on">{r.label}</button>}
    </div>
    <div className="cg-filter-row">
      <div className="cg-dir">
        {[['out', 'Spent'], ['in', 'Received'], ['all', 'Both']].map(([k, l]) => <button key={k} className={filter.dir === k ? 'on' : ''} onClick={() => set({ dir: k, categories: [] })}>{l}</button>)}
      </div>
      <input className="input cg-search" value={filter.q} onChange={e => set({ q: e.target.value })} placeholder="Person or merchant" />
    </div>
    <div className="cg-chiprow">{cats.map(c => <button key={c} className={'cg-pill cat' + (filter.categories.includes(c) ? ' on' : '')} onClick={() => toggleCat(c)}>
      <i style={{ background: colorOf(c) }} />{c}</button>)}
      {(filter.categories.length > 0 || filter.q) && <button className="cg-pill clear" onClick={() => set({ categories: [], q: '' })}>Clear</button>}
    </div>

    <div className="cg-x-sum">
      <div><b>{ksh(a.total)}</b><span>{filter.dir === 'in' ? 'received' : filter.dir === 'all' ? 'moved' : 'spent'}</span></div>
      <div><b>{a.count}</b><span>transactions</span></div>
      <div><b>{ksh(a.perDay)}</b><span>per day</span></div>
    </div>
    {change != null && <div className={'cg-x-cmp ' + (change > 0 ? 'up' : 'down')}>
      <Icon name={change > 0 ? 'arrowUp' : 'arrowDown'} />{Math.abs(Math.round(change * 100))}% {change > 0 ? 'more' : 'less'} than the period before ({ksh(prevTotal)})
    </div>}
    {r.from && first > r.from && <div className="muted small cg-x-note">Data starts {dayLabel(first)}; earlier days are not counted.</div>}
    {a.days.length > 1 && a.days.length <= 92 && <Bars days={a.days} />}

    {a.categories.length > 1 && <>
      <div className="cg-sub">By category</div>
      <div className="cg-cats">{a.categories.map(c => <button key={c.category} className="cg-cat cg-cat-btn" onClick={() => toggleCat(c.category)}>
        <div className="cg-cat-top"><span><i style={{ background: colorOf(c.category) }} />{c.category}</span><b>{ksh(c.amount)} <small>{Math.round((c.amount / a.total) * 100)}%</small></b></div>
        <div className="cg-cat-bar"><div style={{ width: (c.amount / a.categories[0].amount) * 100 + '%', background: colorOf(c.category) }} /></div>
      </button>)}</div>
    </>}

    {a.payees.length > 0 && <>
      <div className="cg-sub">{filter.dir === 'in' ? 'Top sources' : 'Top payees'}</div>
      <div className="cg-payees">{a.payees.slice(0, 5).map(p => <button key={p.name} className="cg-payee" onClick={() => set({ q: p.name.toLowerCase() })}>
        <span>{p.name}</span><em>{p.count}×</em><b>{ksh(p.amount)}</b></button>)}</div>
    </>}
    {a.biggest && <div className="cg-x-big">Biggest: <b>{ksh(a.biggest.amount)}</b> {filter.dir === 'in' ? 'from' : 'to'} {a.biggest.counterparty}, {dayLabel(eatDay(a.biggest.occurred_at))}</div>}
    {a.fees >= 1 && <div className="muted small">M-Pesa fees on these: {ksh(a.fees)}</div>}

    <div className="cg-sub">Transactions</div>
    {!rows.length ? <div className="cg-empty"><Icon name="search" /><span>Nothing matches.</span></div>
    : <>{shown.map(([d, list]) => <div key={d} className="cg-xday">
        <div className="cg-xday-h"><span>{dayLabel(d)}</span><b>{ksh(list.reduce((s, t) => s + Number(t.amount), 0))}</b></div>
        <TxList rows={list} flat />
      </div>)}
      {byDay.length > shown.length && <button className="cg-link" onClick={() => setShowAll(true)}>Show all {byDay.length} days</button>}
    </>}
  </div>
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
  const [filter, setFilter] = useState({ period: 'this-month', categories: [], q: '', dir: 'out' })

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
      <Ask tx={tx} onAnswer={f => setFilter(f)} />
      <Budget sum={sum} budget={budget} />
      <Categories sum={sum} budget={budget} />
      <button className="card cg-month-link" onClick={() => nav('/spending')}>
        <Icon name="chart" /><span><b>Spending month by month</b><small>Each category across the months, with what changed</small></span><Icon name="chevronRight" />
      </button>

      <div className="cg-sect">{day === yesterday ? 'Yesterday' : day ? dayLabel(day) : 'Transactions'}{rows.length ? ` · ${ksh(rows.filter(t => t.direction === 'out' && !MOVED.has(t.category)).reduce((s, t) => s + Number(t.amount), 0))} spent` : ''}</div>
      {rows.length ? <TxList rows={rows} /> : <div className="card cg-empty"><Icon name="bowl" /><span>No transactions yet.</span></div>}

      <Explore tx={tx} filter={filter} setFilter={setFilter} />
      <Investments statement={statement} tx={tx} />
      <p className="muted small cg-foot-note">ZIIDI transfers are routing between wallets and are left out of every total. Amounts in KSh.</p>
    </>}
  </div>
}
