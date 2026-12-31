import { describe, it, expect } from 'vitest'
import { monthlySpend, spendInsights } from './money.js'

const row = (code, day, amount, category, extra = {}) => ({ code, occurred_at: day + 'T09:00:00Z', direction: 'out', amount, fee: 0, counterparty: 'X', category, routing: false, ...extra })
const tx = [
  row('a', '2026-10-15', 1000, 'Food'),
  row('b', '2026-11-02', 4000, 'Food'),
  row('c', '2026-11-03', 6000, 'Fuel'),
  row('d', '2026-11-04', 50000, 'Investments'),
  row('e', '2026-11-05', 900, 'ZIIDI', { routing: true }),
  row('f', '2026-12-02', 3000, 'Food'),
  row('g', '2026-12-03', 9000, 'Fuel'),
  row('h', '2026-12-04', 1000, 'Send money'),
  row('i', '2026-12-05', 500, 'Food', { direction: 'in' }),
]
const now = Date.parse('2027-01-10T09:00:00Z')

describe('monthlySpend', () => {
  const d = monthlySpend(tx, { now })
  it('runs from the first month with data to this month, oldest first', () => {
    expect(d.months.map(m => m.ym)).toEqual(['2026-10', '2026-11', '2026-12', '2027-01'])
    expect(d.first).toBe('2026-10-15')
    expect(d.months[0].partialFrom).toBe('2026-10-15')
    expect(d.months[3].current).toBe(true)
    expect(d.months[3].days).toBe(10)
  })
  it('counts money out only, without investments or routing', () => {
    expect(d.months[1].total).toBe(10000)
    expect(d.months[1].byCat).toEqual({ Food: 4000, Fuel: 6000 })
    expect(d.months[2].total).toBe(13000)
  })
  it('orders categories by what was spent overall', () => {
    expect(d.categories).toEqual(['Fuel', 'Food', 'Send money'])
  })
  it('keeps at most `max` months', () => {
    expect(monthlySpend(tx, { now, max: 2 }).months.map(m => m.ym)).toEqual(['2026-12', '2027-01'])
  })
})

describe('spendInsights', () => {
  const d = monthlySpend(tx, { now })
  it('names the biggest category and what rose and fell against the month before', () => {
    const text = spendInsights(d, '2026-12').map(x => x.text).join('\n')
    expect(text).toMatch(/Fuel is the biggest share of December: KSh 9,000, 69%/)
    expect(text).toMatch(/Fuel rose the most: \+KSh 3,000 vs November \(\+50%\)/)
    expect(text).toMatch(/Food fell the most: −KSh 1,000 vs November \(-25%\)/)
    expect(text).toMatch(/KSh 13,000 in December, 30% more than November/)
  })
  it('compares with the target when one is set', () => {
    const t = spendInsights(d, '2026-12', { target: 12000 }).map(x => x.text)
    expect(t).toContain('KSh 1,000 over your KSh 12,000 target')
  })
  it('does not compare with a month whose data starts part way through', () => {
    expect(spendInsights(d, '2026-11').some(x => /vs October/.test(x.text))).toBe(false)
  })
  it('narrows to one category', () => {
    expect(spendInsights(d, '2026-12', { cat: 'Fuel' }).map(x => x.text)).toEqual(['KSh 9,000 in December, 50% more than November (KSh 6,000)'])
  })
})
