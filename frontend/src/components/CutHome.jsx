// CutGym's Home cards: the next planned workouts, your totals and your latest personal records.
// Pictures are Microsoft's Fluent 3D emoji (MIT, public/art/LICENSE-fluentui-emoji.txt).
import { useMemo } from 'react'
import { effectiveRoutines, workoutDuration } from '../lib/history.js'
import { prsOf } from '../lib/report.js'
import { allExercises } from '../lib/exercises.js'
import { exerciseNameFor } from '../lib/i18n.js'
import { fmtNum, isoOf, todayISO } from '../lib/format.js'
import { startFlow, dayOverrideSheet, exerciseHistorySheet } from '../sheets.jsx'
import Icon from './Icon.jsx'

export const art = name => `/art/${name}.png`

// A picture for a routine from its name: legs, upper body, cardio, mobility, or a lifter.
export function routineArt(name = '') {
  const n = String(name).toLowerCase()
  if (/leg|lower|squat|glute|hamstring|quad|calf/.test(n)) return 'leg'
  if (/cardio|run|hiit|conditioning|bike|row(ing)?\b/.test(n)) return 'run'
  if (/yoga|stretch|mobility|recovery|core/.test(n)) return 'lotus'
  if (/upper|push|pull|chest|back|arm|shoulder|bicep|tricep/.test(n)) return 'biceps'
  return 'lift'
}

const dayName = (iso, today) => {
  if (iso === today) return 'Today'
  const d = new Date(iso + 'T12:00:00')
  const tmr = new Date(today + 'T12:00:00'); tmr.setDate(tmr.getDate() + 1)
  if (isoOf(tmr) === iso) return 'Tomorrow'
  return d.toLocaleDateString(undefined, { weekday: 'long' })
}

/** The next planned sessions in the coming week, today first unless it is already done. */
export function nextWorkouts(S, today = todayISO(), max = 3) {
  const out = []
  const doneToday = new Set(S.workouts.filter(w => w.d === today).flatMap(w => (Array.isArray(w.routineIds) ? w.routineIds : [w.routineId])))
  for (let i = 0; i < 7 && out.length < max; i++) {
    const d = new Date(today + 'T12:00:00'); d.setDate(d.getDate() + i)
    const iso = isoOf(d)
    for (const r of effectiveRoutines(S, iso)) {
      if (i === 0 && doneToday.has(r.id)) continue
      if (out.length < max) out.push({ iso, routine: r, count: (r.ex || []).length })
    }
  }
  return out
}

export function NextWorkouts({ S, onResume }) {
  const today = todayISO()
  const list = useMemo(() => nextWorkouts(S, today), [S.routines, S.workouts, S.dayPlan, S.queue, S.rotation, today]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!list.length && !S.active) return null
  const open = n => { if (S.active) onResume(); else if (n.iso === today) startFlow([n.routine.id]); else dayOverrideSheet(n.iso) }
  return <section className="cg-sec">
    <h2 className="cg-h2">Next workouts</h2>
    <div className="cg-stack">
      {list.map(n => <button key={n.iso + n.routine.id} type="button" className="cg-wk" onClick={() => open(n)}>
        <img src={art(routineArt(n.routine.name))} alt="" width="48" height="48" />
        <span className="cg-wk-t"><b>{n.routine.name}</b><small>{dayName(n.iso, today)} · {n.count} {n.count === 1 ? 'exercise' : 'exercises'}</small></span>
        {n.iso === today && !S.active ? <span className="cg-go">Start</span> : <Icon name="chevronRight" className="chev" />}
      </button>)}
    </div>
  </section>
}

export function YourStats({ S }) {
  const s = useMemo(() => {
    const ms = S.workouts.reduce((a, w) => a + workoutDuration(w), 0)
    const prs = S.workouts.reduce((a, w) => a + new Set(w.prs || []).size, 0)
    return { workouts: S.workouts.length, hours: Math.round(ms / 3600000), prs }
  }, [S.workouts])
  return <section className="cg-sec">
    <h2 className="cg-h2">Your stats</h2>
    <div className="cg-tiles">
      <div className="cg-tile"><img src={art('lift')} alt="" width="40" height="40" /><b>{fmtNum(s.workouts)}</b><span>workouts</span></div>
      <div className="cg-tile"><img src={art('stopwatch')} alt="" width="40" height="40" /><b>{fmtNum(s.hours)} h</b><span>worked out</span></div>
      <div className="cg-tile"><img src={art('medal')} alt="" width="40" height="40" /><b>{fmtNum(s.prs)}</b><span>records set</span></div>
    </div>
  </section>
}

export function PersonalRecords({ S, unit }) {
  const list = useMemo(() => {
    const all = allExercises(S)
    const seen = new Set()
    return prsOf(S, S.workouts).filter(p => p.best && !seen.has(p.id) && seen.add(p.id)).slice(0, 4)
      .map(p => ({ ...p, ex: all.find(e => e.id === p.id) }))
  }, [S.workouts, S.customEx]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!list.length) return null
  return <section className="cg-sec">
    <h2 className="cg-h2">Personal records</h2>
    <div className="card cg-list cg-prs">
      {list.map(p => <button key={p.id} type="button" className="cg-pr" onClick={() => exerciseHistorySheet(p.id)}>
        <img src={art('trophy')} alt="" width="36" height="36" />
        <span className="cg-wk-t"><b>{p.ex ? exerciseNameFor(p.ex) : p.id}</b>
          <small>{fmtNum(p.best.w)} {unit} × {p.best.r} reps · {new Date(p.d + 'T12:00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</small></span>
        <Icon name="chevronRight" className="chev" />
      </button>)}
    </div>
  </section>
}
