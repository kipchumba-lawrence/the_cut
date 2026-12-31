// the_cut → Money → Spending: M-Pesa spending month by month, per category, with a few plain
// insights and a monthly target. Read-only, like the Money tab; the target lives on this phone.
import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import Icon from '../components/Icon.jsx'
import { useStore } from '../store/useStore.js'
import { useSpendHistory, monthlySpend, spendInsights, ksh, monthLabel, dayLabel, readTarget, writeTarget } from '../lib/money.js'
import { colorOf } from './Money.jsx'

const short = ym => monthLabel(ym).replace(/ \d{4}$/, '').slice(0, 3)
const kshShort = n => (n >= 100000 ? Math.round(n / 1000) + 'k' : n >= 10000 ? (Math.round(n / 100) / 10).toString().replace(/\.0$/, '') + 'k' : Math.round(n).toLocaleString('en-KE'))

function MonthChart({ months, ym, setYm, cat, target }) {
  const val = m => (cat ? m.byCat[cat] || 0 : m.total)
  const max = Math.max(1, ...months.map(val), cat ? 0 : target) * 1.08
  return <div className="cg-mchart" role="img" aria-label={`${cat || 'Spending'} per month`}>
    <div className="cg-mchart-grid" aria-hidden="true"><i /><i /><i /><i /></div>
    {months.map(m => <button key={m.ym} type="button" className={'cg-mcol' + (m.ym === ym ? ' on' : '')} onClick={() => setYm(m.ym)} aria-pressed={m.ym === ym}
      aria-label={`${monthLabel(m.ym)}: ${ksh(val(m))}`}>
      <div className="cg-mcol-t">
        <div className="cg-mcol-v">{val(m) ? kshShort(val(m)) : ''}</div>
        <div className="cg-mcol-b" style={{ height: (val(m) / max) * 100 + '%' }} />
      </div>
      <span>{short(m.ym)}</span>
    </button>)}
    {!cat && target > 0 && <div className="cg-mtarget" style={{ bottom: 24 + (target / max) * 180 }} aria-hidden="true">
      <span>{kshShort(target)} target</span>
    </div>}
  </div>
}

function Table({ data, ym, cat, setCat }) {
  const i = data.months.findIndex(m => m.ym === ym)
  const cols = data.months.slice(Math.max(0, i - 2), i + 1)
  const prevOf = m => data.months[data.months.indexOf(m) - 1]
  return <table className="cg-mtable">
    <thead><tr><th>Category</th>{cols.map(m => <th key={m.ym}>{short(m.ym)}</th>)}</tr></thead>
    <tbody>{data.categories.map(c => <tr key={c} className={cat === c ? 'sel' : ''}>
      <td><button type="button" onClick={() => setCat(cat === c ? null : c)}><i style={{ background: colorOf(c) }} />{c}</button></td>
      {cols.map(m => {
        const v = m.byCat[c] || 0, p = prevOf(m)?.byCat[c] || 0
        const show = m.ym === ym && !m.current && p > 0 && v !== p
        const ch = show ? Math.round(((v - p) / p) * 100) : 0
        return <td key={m.ym} className={m.ym === ym ? 'cur' : ''}>{v ? kshShort(v) : '–'}
          {show && ch !== 0 && <span className={'cg-chg ' + (ch > 0 ? 'up' : 'down')}>{ch > 0 ? '+' : ''}{ch}%</span>}</td>
      })}
    </tr>)}</tbody>
  </table>
}

function Target({ target, setTarget }) {
  const [v, setV] = useState(target ? String(target) : '')
  const save = e => { e.preventDefault(); const n = Number(String(v).replace(/[^\d]/g, '')) || 0; writeTarget(n); setTarget(n) }
  return <form className="card" onSubmit={save}>
    <div className="cg-card-h"><span>Monthly target</span><em>{target ? ksh(target) : 'Not set'}</em></div>
    <div className="cg-target-row">
      <input className="input" inputMode="numeric" value={v} onChange={e => setV(e.target.value.replace(/[^\d,]/g, ''))} placeholder="80,000" aria-label="Monthly target in KSh" />
      <button className="btn primary" type="submit">Save</button>
    </div>
    <div className="muted small" style={{ marginTop: 8 }}>Drawn as the dashed line on the chart. Kept on this phone; leave it empty to remove it.</div>
  </form>
}

export default function Spending() {
  const nav = useNavigate()
  const user = useStore(s => s.user)
  const { tx, loaded, error, load } = useSpendHistory()
  useEffect(() => { load() }, [load, user?.id])
  const data = useMemo(() => monthlySpend(tx), [tx])
  const last = data.months[data.months.length - 1]?.ym
  const [pick, setYm] = useState(null)
  const ym = pick && data.months.some(m => m.ym === pick) ? pick : last
  const [cat, setCat] = useState(null)
  const [target, setTarget] = useState(readTarget)
  const mo = data.months.find(m => m.ym === ym)
  const tips = useMemo(() => (mo ? spendInsights(data, ym, { target, cat }) : []), [data, ym, target, cat, mo])
  const val = m => (cat ? m.byCat[cat] || 0 : m.total)

  return <div className="narrow cg-money">
    <div className="hdr">
      <button className="iconbtn" data-back="/money" onClick={() => nav('/money')} aria-label="Money"><Icon name="chevronLeft" /></button>
      <div style={{ flex: 1, marginInlineStart: 12 }}><h1>Spending</h1><div className="sub">Month by month, from M-Pesa</div></div>
    </div>

    {!loaded ? <div className="card muted small">Loading…</div>
    : error ? <div className="cg-msg err">{error}</div>
    : !data.first ? <div className="card cg-empty"><Icon name="chart" /><span>No M-Pesa spending recorded yet.</span></div>
    : <>
      <div className="card">
        <div className="cg-chiprow" style={{ marginTop: 0 }}>
          <button className={'cg-pill' + (!cat ? ' on' : '')} onClick={() => setCat(null)}>All</button>
          {data.categories.map(c => <button key={c} className={'cg-pill cat' + (cat === c ? ' on' : '')} onClick={() => setCat(cat === c ? null : c)}>
            <i style={{ background: colorOf(c) }} />{c}</button>)}
        </div>
        <div style={{ marginTop: 20 }}>
          <div className="cg-sp-total"><b>{ksh(val(mo))}</b><span>{cat ? cat + ' · ' : ''}{monthLabel(ym)}{mo.current ? ' so far' : ''}</span></div>
          {mo.partialFrom && <div className="cg-sp-cmp">Data starts {dayLabel(mo.partialFrom)}</div>}
        </div>
        <MonthChart months={data.months} ym={ym} setYm={setYm} cat={cat} target={target} />
      </div>

      <div className="card">
        <div className="cg-card-h"><span>What stands out</span><em>{monthLabel(ym)}</em></div>
        <ul className="cg-insights">{tips.map((t, i) => <li key={i}><Icon name={t.icon} /><span>{t.text}</span></li>)}</ul>
      </div>

      {data.categories.length > 0 && <div className="card">
        <div className="cg-card-h"><span>By category</span><em>Tap one to chart it</em></div>
        <Table data={data} ym={ym} cat={cat} setCat={setCat} />
      </div>}

      <Target target={target} setTarget={setTarget} />
      <p className="muted small cg-foot-note">Money out only. Investments, savings and ZIIDI transfers are left out, as on the Money tab. Rent and cash paid outside M-Pesa do not show here. Amounts in KSh.</p>
    </>}
  </div>
}
