// CutGym nutrition: the meal plan, recipes and shopping list from the Cut Plan app, the food log, and the
// daily targets. Signed in, the log and targets live in Supabase (nutrition_logs,
// nutrition_settings, row-level security per user); as a guest they stay in this browser.
import { create } from 'zustand'
import { supabase } from './supabase.js'
import { todayISO, isoOf } from './format.js'

/* ---------------------------------------------------------------- the plan -- */

export const DAY_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']
export const DAY_NAMES = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' }
export const todayKey = () => ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][new Date().getDay()]

// Breakfast is the same every day: 5 eggs, 1 orange and black coffee.
export const BREAKFASTS = {
  eggs: { id: 'b-eggs', name: '5 eggs + 1 orange + black coffee', detail: '5 eggs, boiled, poached or scrambled with little oil, 1 orange and black coffee, no sugar.', kcal: 450, protein: 32 },
}
export const BREAKFAST_BY_DAY = { mon: 'eggs', tue: 'eggs', wed: 'eggs', thu: 'eggs', fri: 'eggs', sat: 'eggs', sun: 'eggs' }

// Oven dinners: one per day, the one cooked meal of the day (no lunch, no double batch).
// From the 7-Day Kenyan Oven Meal Plan (Cut), revised 17 Dec 2026: 250 g meat (or 4 skinless
// drumsticks), starch about halved.
export const RECIPES = [
  { id: 'r-lemon-chicken', day: ['mon'], name: 'Garlic-lemon chicken + roast waru', side: 'Roast waru, kachumbari', kcal: 530, protein: 58, mins: 40, temp: 220,
    ingredients: ['250 g skinless chicken breast', '150 g waru (potatoes) in wedges', '2 tsp oil', '2 garlic cloves', '½ lemon', '1 tsp paprika', 'Salt, pepper', 'Kachumbari: 1 tomato, ½ onion, dhania, lemon'],
    steps: ['Marinate the chicken in garlic, lemon, paprika, salt and pepper for 30 minutes.', 'Toss the potatoes in 1 tsp oil and salt. Roast at 220 °C for 15 minutes.', 'Add the chicken, brushed with the last 1 tsp oil. Roast 20–25 minutes more, turning once.', 'Serve with fresh kachumbari.'] },
  { id: 'r-beef-choma', day: ['tue'], name: 'Oven beef choma + ugali', side: 'Ugali, roasted cabbage', kcal: 590, protein: 55, mins: 20, temp: 230,
    ingredients: ['250 g lean beef (topside), sliced thick', '¼ head cabbage in wedges', '2 tsp oil', '2 garlic cloves', '1 tsp grated ginger', '½ tsp black pepper', 'Salt', '125 g cooked ugali (a fist-sized piece)'],
    steps: ['Rub the beef with garlic, ginger, pepper and salt. Rest 30 minutes.', 'Heat the oven to 230 °C (grill setting if you have one). Toss the cabbage in 1 tsp oil and salt on a tray.', 'Brush the beef with 1 tsp oil and grill on the top rack 8–10 minutes each side.', 'Rest the beef 5 minutes, slice, and serve with the ugali and cabbage.'] },
  { id: 'r-lemon-drumsticks', day: ['wed'], name: 'Lemon-pepper drumsticks + rice', side: 'Rice, roasted hoho and carrots', kcal: 630, protein: 54, mins: 35, temp: 220,
    ingredients: ['4 chicken drumsticks, skin pulled off', '1 hoho and 1 carrot, sliced', '2 tsp oil', '1 lemon, zest and juice', '1 tsp crushed black pepper', '3 garlic cloves', 'Salt', '½ cup cooked rice'],
    steps: ['Slash the drumsticks and rub with lemon zest and juice, pepper, garlic and salt. Rest 30 minutes.', 'Toss the hoho and carrot in 1 tsp oil and salt on a tray.', 'Brush the drumsticks with 1 tsp oil and set them on a rack above the vegetables.', 'Grill at 220 °C for 30–35 minutes, turning once, until charred and cooked through. Serve with the rice.'] },
  { id: 'r-mince-kofta', day: ['thu'], name: 'Oven beef mince kofta + roast waru', side: 'Roast waru, kachumbari', kcal: 585, protein: 50, mins: 33, temp: 220,
    ingredients: ['250 g lean beef mince', '½ onion, grated', '2 garlic cloves', '1 tsp ginger', '1 tsp mchuzi mix or curry powder', 'Dhania', 'Salt', '150 g waru (potatoes) in wedges', '1 tsp oil', 'Kachumbari'],
    steps: ['Mix the mince with the onion, garlic, ginger, spice, dhania and salt. Shape into 6–8 sausage-shaped kofta.', 'Toss the potatoes in 1 tsp oil and salt. Roast at 220 °C for 15 minutes.', 'Put the kofta on a rack above the potatoes. Roast 15–18 minutes, turning once, until browned and cooked through. The mince needs no extra oil.', 'Serve with kachumbari.'] },
  { id: 'r-mshikaki', day: ['fri'], name: 'Oven mshikaki + roast waru', side: 'Roast waru, kachumbari', kcal: 585, protein: 55, mins: 30, temp: 220,
    ingredients: ['250 g lean beef cubes', '½ hoho and ½ onion in chunks', '1 tsp oil', '1 tsp mchuzi mix or curry powder', '2 garlic cloves', '½ lemon', 'Salt', '150 g waru (potatoes) in wedges', 'Kachumbari'],
    steps: ['Marinate the beef in the spice, garlic, lemon and salt for at least 1 hour.', 'Thread onto skewers, alternating with hoho and onion. Soak wooden skewers in water first.', 'Roast the potato wedges at 220 °C for 15 minutes, then add the skewers on a rack above them.', 'Grill 12–15 minutes, turning once, until charred at the edges.'] },
  { id: 'r-masala-drumsticks', day: ['sat'], name: 'Masala drumsticks + roast waru', side: 'Roast waru, cabbage', kcal: 625, protein: 52, mins: 40, temp: 200,
    ingredients: ['4 chicken drumsticks, skin pulled off (about 400 g with bone)', '150 g waru (potatoes) in chunks', '¼ cabbage', '2 tsp oil', '1 tsp garam masala', '½ tsp turmeric', '2 garlic cloves', '1 tsp ginger', 'Lemon', 'Salt'],
    steps: ['Slash the drumsticks and rub with masala, turmeric, garlic, ginger, lemon and salt. Rest 30 minutes.', 'Toss the potatoes and cabbage wedges in 1 tsp oil and salt.', 'Put everything on one tray, brush the chicken with the last 1 tsp oil, and roast at 200 °C for 35–40 minutes, turning once.'] },
  { id: 'r-chicken-tikka', day: ['sun'], name: 'Chicken tikka + rice', side: 'Rice, kachumbari', kcal: 500, protein: 60, mins: 20, temp: 220,
    ingredients: ['250 g chicken breast in chunks', '100 g plain yoghurt', '1 tsp each garam masala and paprika', '½ tsp turmeric', '2 garlic cloves', '1 tsp ginger', 'Lemon', 'Salt', '1 tsp oil', '½ cup cooked rice', 'Kachumbari'],
    steps: ['Mix the yoghurt with all the spices, garlic, ginger, lemon and salt. Coat the chicken and marinate 1 hour or overnight.', 'Thread onto skewers or spread on a lined tray. Drizzle with the oil.', 'Roast at 220 °C for 18–20 minutes until charred at the edges.', 'Serve over the rice with kachumbari.'] },
  { id: 'r-protein-shake', day: [], name: 'Protein shake (gym days)', kcal: 120, protein: 25, snack: true,
    ingredients: ['1 scoop whey (about 30 g)', 'Water'],
    steps: ['Shake the whey with water.', 'Only on gym days, to bring protein closer to 120 g. No snack on other days.'] },
]

export const dinnerFor = day => RECIPES.find(r => r.day.includes(day))
export const breakfastFor = day => BREAKFASTS[BREAKFAST_BY_DAY[day]]
export const planTotal = day => {
  const b = breakfastFor(day), d = dinnerFor(day)
  return { kcal: (b?.kcal || 0) + (d?.kcal || 0), protein: (b?.protein || 0) + (d?.protein || 0) }
}

export const PLAN_RULES = [
  'One cooked meal a day: dinner. No lunch.',
  'Breakfast every day: 5 eggs, 1 orange, black coffee.',
  'About 1,000–1,100 kcal and 85–90 g protein a day.',
  'Gym days: a protein shake if you want one (about 120 kcal, 25 g protein).',
  'Drink 2–3 L of water every day.',
  '1–2 tsp oil per tray: toss, never pour.',
  'Ugali and rice on the stove; everything else in the oven.',
  'Weigh meat and starch raw. Calories are estimates.',
]

// The week's shopping: one cooked meal a day plus breakfast.
export const SHOPPING = [
  { group: 'Protein', items: ['Skinless chicken breast — 500 g', 'Chicken drumsticks — 8', 'Lean beef (sirloin or topside) — 500 g', 'Lean beef mince — 250 g', 'Eggs — 35 (1 tray plus 5)', 'Plain yoghurt — 100 ml, for Sunday’s marinade'] },
  { group: 'Starch', items: ['Potatoes (waru) — about 600 g', 'Rice — about 150 g', 'Oranges — 7', 'Maize flour for ugali — 1 kg packet, if you’re out'] },
  { group: 'Vegetables and fresh herbs', items: ['Cabbage — 1 small head', 'Hoho — 2', 'Carrot — 1', 'Onions — 4', 'Tomatoes — 4', 'Lemons — 6', 'Garlic — 2 heads', 'Ginger — 1 thumb-sized piece', 'Dhania — 1 bunch'] },
  { group: 'Spices and kitchen items', items: ['Paprika', 'Black pepper', 'Garam masala', 'Turmeric', 'Mchuzi mix or curry powder', 'Skewers', 'Foil'] },
]

export const MEAL_TAGS = ['Breakfast', 'Lunch', 'Dinner', 'Snack']

/* ----------------------------------------------------------------- storage -- */

export const DEFAULT_SETTINGS = { target_kcal: 1100, target_protein: 90 }
const LOCAL_LOG = 'cutgym_food_log'
const LOCAL_SET = 'cutgym_food_settings'
const readLocal = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d } catch { return d } }
const writeLocal = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)) } catch { /* full or blocked */ } }
const uid = () => Math.random().toString(36).slice(2) + Date.now().toString(36)

export const daysAgoISO = n => { const d = new Date(); d.setDate(d.getDate() - n); return isoOf(d) }

async function signedIn() {
  try { const { data } = await supabase.auth.getSession(); return !!data.session } catch { return false }
}

export const useNutrition = create((set, get) => ({
  logs: [],            // the last 30 days, newest first
  settings: DEFAULT_SETTINGS,
  loaded: false,
  error: null,
  remote: false,

  async load() {
    const remote = await signedIn()
    set({ remote })
    if (!remote) {
      const since = daysAgoISO(30)
      set({ logs: readLocal(LOCAL_LOG, []).filter(r => r.log_date >= since), settings: { ...DEFAULT_SETTINGS, ...readLocal(LOCAL_SET, {}) }, loaded: true, error: null })
      return
    }
    const [logs, st] = await Promise.all([
      supabase.from('nutrition_logs').select('*').gte('log_date', daysAgoISO(30)).order('log_date', { ascending: false }).order('created_at', { ascending: false }),
      supabase.from('nutrition_settings').select('*').maybeSingle(),
    ])
    if (logs.error) { set({ error: logs.error.message, loaded: true }); return }
    set({ logs: logs.data || [], settings: { ...DEFAULT_SETTINGS, ...(st.data || {}) }, loaded: true, error: null })
  },

  async add({ description, kcal, protein_g = null, meal_tag = 'Snack', log_date = todayISO() }) {
    const row = { description: String(description).trim(), kcal: Math.round(Number(kcal) || 0), protein_g: protein_g == null || protein_g === '' ? null : Number(protein_g), meal_tag, log_date }
    if (!row.description || !(row.kcal >= 0)) throw new Error('Enter what you ate and its calories.')
    if (!get().remote) {
      const r = { ...row, id: uid(), created_at: new Date().toISOString() }
      const all = [r, ...readLocal(LOCAL_LOG, [])]
      writeLocal(LOCAL_LOG, all)
      set({ logs: [r, ...get().logs] })
      return r
    }
    const { data, error } = await supabase.from('nutrition_logs').insert(row).select().single()
    if (error) throw new Error(error.message)
    set({ logs: [data, ...get().logs] })
    return data
  },

  async remove(id) {
    const before = get().logs
    set({ logs: before.filter(r => r.id !== id) })
    if (!get().remote) { writeLocal(LOCAL_LOG, readLocal(LOCAL_LOG, []).filter(r => r.id !== id)); return }
    const { error } = await supabase.from('nutrition_logs').delete().eq('id', id)
    if (error) { set({ logs: before }); throw new Error(error.message) }
  },

  async saveSettings(patch) {
    const next = { ...get().settings, ...patch }
    set({ settings: next })
    if (!get().remote) { writeLocal(LOCAL_SET, next); return }
    const { error } = await supabase.from('nutrition_settings').upsert({
      target_kcal: next.target_kcal, target_protein: next.target_protein, updated_at: new Date().toISOString(),
    })
    if (error) throw new Error(error.message)
  },
}))

// Re-read on sign-in and sign-out, so the log always belongs to whoever is signed in.
supabase.auth.onAuthStateChange(ev => {
  if (ev === 'SIGNED_IN' || ev === 'SIGNED_OUT') setTimeout(() => useNutrition.getState().load(), 0)
})

/* ------------------------------------------------------------------ totals -- */

export function dayTotals(logs, day = todayISO()) {
  let kcal = 0, protein = 0
  for (const r of logs) if (r.log_date === day) { kcal += r.kcal || 0; protein += Number(r.protein_g) || 0 }
  return { kcal, protein: Math.round(protein) }
}

export function lastDays(logs, n = 7) {
  const by = {}
  for (const r of logs) by[r.log_date] = (by[r.log_date] || 0) + (r.kcal || 0)
  const out = []
  for (let i = n - 1; i >= 0; i--) { const d = daysAgoISO(i); out.push({ d, kcal: by[d] || 0 }) }
  return out
}
