// Jours fériés au Gabon.
// - Fêtes à date fixe et fêtes chrétiennes mobiles (calculées à partir de Pâques) : exactes chaque année.
// - Aïd el-Fitr et Tabaski (Aïd el-Adha) suivent le calendrier lunaire : dates INDICATIVES, confirmées
//   chaque année par annonce officielle (±1 jour). Mettre à jour ISLAMIC ci-dessous si besoin.

export interface Holiday { date: string; name: string; indicative?: boolean }

const pad = (n: number) => String(n).padStart(2, '0')
const key = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`

/** Dimanche de Pâques (algorithme grégorien anonyme). */
export function easter(y: number): { m: number; d: number } {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7
  const m = Math.floor((a + 11 * h + 22 * l) / 451)
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1
  return { m: month, d: day }
}

function plusDays(y: number, m: number, d: number, n: number) {
  const t = new Date(Date.UTC(y, m - 1, d + n))
  return key(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate())
}

const FIXED: [number, number, string][] = [
  [1, 1, 'Jour de l’an'],
  [4, 17, 'Journée nationale de la femme'],
  [5, 1, 'Fête du travail'],
  [8, 15, 'Assomption'],
  [8, 16, 'Fête de l’indépendance'],
  [8, 17, 'Fête de l’indépendance'],
  [8, 30, 'Journée de la libération'],
  [11, 1, 'Toussaint'],
  [12, 25, 'Noël'],
]

const ISLAMIC: Record<number, [string, string][]> = {
  2025: [['2025-03-31', 'Aïd el-Fitr'], ['2025-06-07', 'Tabaski (Aïd el-Adha)']],
  2026: [['2026-03-20', 'Aïd el-Fitr'], ['2026-05-27', 'Tabaski (Aïd el-Adha)']],
  2027: [['2027-03-10', 'Aïd el-Fitr'], ['2027-05-17', 'Tabaski (Aïd el-Adha)']],
  2028: [['2028-02-27', 'Aïd el-Fitr'], ['2028-05-05', 'Tabaski (Aïd el-Adha)']],
  2029: [['2029-02-15', 'Aïd el-Fitr'], ['2029-04-24', 'Tabaski (Aïd el-Adha)']],
  2030: [['2030-02-05', 'Aïd el-Fitr'], ['2030-04-13', 'Tabaski (Aïd el-Adha)']],
}

export function gabonHolidays(y: number): Holiday[] {
  const e = easter(y)
  const list: Holiday[] = [
    ...FIXED.map(([m, d, name]) => ({ date: key(y, m, d), name })),
    { date: plusDays(y, e.m, e.d, 1), name: 'Lundi de Pâques' },
    { date: plusDays(y, e.m, e.d, 39), name: 'Ascension' },
    { date: plusDays(y, e.m, e.d, 50), name: 'Lundi de Pentecôte' },
    ...(ISLAMIC[y] ?? []).map(([date, name]) => ({ date, name, indicative: true })),
  ]
  return list.sort((a, b) => a.date.localeCompare(b.date))
}

/** Index date (AAAA-MM-JJ) → jours fériés, pour les années demandées. */
export function holidayMap(years: number[]) {
  const m = new Map<string, Holiday[]>()
  years.flatMap(gabonHolidays).forEach((h) => m.set(h.date, [...(m.get(h.date) ?? []), h]))
  return m
}

const yearCache = new Map<number, Set<string>>()
/** Vrai si la date (AAAA-MM-JJ) est un jour férié au Gabon. */
export function isGabonHoliday(dateKey: string): boolean {
  const y = +dateKey.slice(0, 4)
  let set = yearCache.get(y)
  if (!set) { set = new Set(gabonHolidays(y).map((h) => h.date)); yearCache.set(y, set) }
  return set.has(dateKey)
}
