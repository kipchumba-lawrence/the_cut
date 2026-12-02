import { describe, it, expect } from 'vitest'
import { monthSummary, lastDay, ndovuSince, ksh, eatDay } from './money.js'

// Rows as the scheduled task stores them (times in UTC; Nairobi is UTC+3).
const tx = [
  { code: 'A', occurred_at: '2026-12-01T18:56:00Z', direction: 'out', amount: 4700.85, fee: 56, counterparty: 'PAYPAL TOPUP', category: 'PayPal', routing: false },
  { code: 'B', occurred_at: '2026-12-01T18:56:00Z', direction: 'in', amount: 4500, fee: 0, counterparty: 'ZIIDI', category: 'ZIIDI', routing: true },
  { code: 'C', occurred_at: '2026-12-01T15:28:00Z', direction: 'out', amount: 25, fee: 0, counterparty: 'ZIIDI', category: 'ZIIDI', routing: true },
  { code: 'D', occurred_at: '2026-12-01T13:03:00Z', direction: 'out', amount: 1317, fee: 15, counterparty: 'TINGG', category: 'Food', routing: false },
  { code: 'E', occurred_at: '2026-11-30T07:41:00Z', direction: 'out', amount: 55000, fee: 108, counterparty: 'NDOVU WEALTH LIMITED', category: 'Investments', routing: false },
  { code: 'F', occurred_at: '2026-11-30T06:23:00Z', direction: 'in', amount: 218000, fee: 0, counterparty: 'Absa Bank Kenya PLC. 303031', category: 'Income', routing: false },
  // 21:30 UTC on 30 Nov is 00:30 on 1 Dec in Nairobi.
  { code: 'G', occurred_at: '2026-11-30T21:30:00Z', direction: 'out', amount: 500, fee: 7, counterparty: 'Robai Nasimiyu', category: 'Send money', routing: false },
]

describe('money', () => {
  it('leaves ZIIDI routing out and keeps investments apart from spending', () => {
    const dec = monthSummary(tx, '2026-12')
    // G: 21:30 UTC on 30 Nov is 00:30 on 1 Dec in Nairobi, so it counts in December.
    expect(dec.spent).toBeCloseTo(4700.85 + 1317 + 500)
    expect(dec.fees).toBe(56 + 15 + 7)
    expect(dec.categories.map(c => c.category)).toEqual(['PayPal', 'Food', 'Send money'])
    const nov = monthSummary(tx, '2026-11')
    expect(nov.spent).toBe(0)
    expect(nov.moved).toBe(55000)
    expect(nov.income).toBe(218000)
  })
  it('uses Nairobi days', () => {
    expect(eatDay('2026-11-30T21:30:00Z')).toBe('2026-12-01')
  })
  it('finds the last day with real transactions before today', () => {
    expect(lastDay(tx)).toBe('2026-12-01')
  })
  it('sums Ndovu deposits after the statement date', () => {
    expect(ndovuSince(tx, '2026-08-31')).toMatchObject({ total: 55000, count: 1 })
    expect(ndovuSince(tx, '2026-11-30').count).toBe(0)
  })
  it('formats KSh', () => {
    expect(ksh(1234.6)).toBe('KSh 1,235')
    expect(ksh(-50)).toBe('−KSh 50')
  })
})
