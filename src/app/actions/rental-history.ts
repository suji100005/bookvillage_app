'use server'

import { supabaseAdmin } from '@/lib/supabase/admin'
import { getCurrentUser } from '@/app/actions/auth'
import { getKSTDateString } from '@/lib/date'

// ─────────────────────────────────────────────────────────────
// 통합 대여 이력 (rentals 테이블 전체 조회, DB 스키마 변경 없음)
// ─────────────────────────────────────────────────────────────

export type RentalHistoryStatus = 'renting' | 'overdue' | 'returned' | 'returned_late'
export type RentalHistoryFilterStatus = 'all' | 'renting' | 'returned' | 'overdue'

export type RentalHistoryRow = {
  id: string
  book_id: string
  user_id: string
  book: {
    title: string
    barcode: string
    ar_level: number | null
    location_group: string | null
    cover_image: string | null
  }
  user: {
    name: string
    dong_ho: string
    book_level: string | null
    is_guest: boolean
  }
  /** KST 기준 YYYY-MM-DD */
  rented_date: string
  due_date: string
  returned_date: string | null
  /** 실제 대여 기간(일): 반납완료 = 반납일 - 대여일, 미반납 = 오늘 - 대여일 */
  days: number
  /** 미반납 & 기한 경과 시 연체일수 */
  overdue_days: number
  status: RentalHistoryStatus
}

export type RentalHistoryFilters = {
  status?: RentalHistoryFilterStatus
  search?: string
  startDate?: string // YYYY-MM-DD (대여일 기준)
  endDate?: string // YYYY-MM-DD
}

export type RentalHistorySummary = {
  total: number
  renting: number
  overdue: number
  returned: number
  avgDays: number
}

const RENTAL_SELECT =
  'id, book_id, user_id, rented_at, due_date, returned_at, ' +
  'book:books(title, barcode, ar_level, location_group, cover_image), ' +
  'user:profiles!rentals_user_id_fkey(name, dong_ho, book_level, is_guest)'

type RawRental = {
  id: string
  book_id: string
  user_id: string
  rented_at: string
  due_date: string
  returned_at: string | null
  book: RentalHistoryRow['book'] | RentalHistoryRow['book'][] | null
  user: RentalHistoryRow['user'] | RentalHistoryRow['user'][] | null
}

function toKSTDate(value: string): string {
  // date 컬럼("2026-01-02")은 그대로, timestamptz는 KST 날짜로 변환
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value
  return new Date(value).toLocaleDateString('en-CA', { timeZone: 'Asia/Seoul' })
}

function diffDays(from: string, to: string): number {
  const a = Date.UTC(+from.slice(0, 4), +from.slice(5, 7) - 1, +from.slice(8, 10))
  const b = Date.UTC(+to.slice(0, 4), +to.slice(5, 7) - 1, +to.slice(8, 10))
  return Math.max(0, Math.round((b - a) / 86400000))
}

function one<T>(v: T | T[] | null): T | null {
  if (Array.isArray(v)) return v[0] ?? null
  return v
}

function mapRental(r: RawRental, today: string): RentalHistoryRow {
  const book = one(r.book)
  const user = one(r.user)
  const rented = toKSTDate(r.rented_at)
  const due = toKSTDate(r.due_date)
  const returned = r.returned_at ? toKSTDate(r.returned_at) : null

  let status: RentalHistoryStatus
  if (returned) status = returned > due ? 'returned_late' : 'returned'
  else status = due < today ? 'overdue' : 'renting'

  return {
    id: r.id,
    book_id: r.book_id,
    user_id: r.user_id,
    book: {
      title: book?.title ?? '(삭제된 도서)',
      barcode: book?.barcode ?? '',
      ar_level: book?.ar_level ?? null,
      location_group: book?.location_group ?? null,
      cover_image: book?.cover_image ?? null,
    },
    user: {
      name: user?.name ?? '(알 수 없음)',
      dong_ho: user?.dong_ho ?? '',
      book_level: user?.book_level ?? null,
      is_guest: !!user?.is_guest,
    },
    rented_date: rented,
    due_date: due,
    returned_date: returned,
    days: diffDays(rented, returned ?? today),
    overdue_days: !returned && due < today ? diffDays(due, today) : 0,
    status,
  }
}

function summarize(rows: RentalHistoryRow[]): RentalHistorySummary {
  const renting = rows.filter((r) => r.status === 'renting').length
  const overdue = rows.filter((r) => r.status === 'overdue').length
  const returnedRows = rows.filter((r) => r.status === 'returned' || r.status === 'returned_late')
  const avgDays = returnedRows.length
    ? Math.round((returnedRows.reduce((s, r) => s + r.days, 0) / returnedRows.length) * 10) / 10
    : 0
  return { total: rows.length, renting: renting + overdue, overdue, returned: returnedRows.length, avgDays }
}

/** 통합 대여 이력 조회 (관리자 전용) */
export async function getRentalHistory(
  filters: RentalHistoryFilters = {}
): Promise<{ rows: RentalHistoryRow[]; summary: RentalHistorySummary }> {
  const admin = await getCurrentUser()
  if (!admin || admin.role !== 'admin') {
    return { rows: [], summary: { total: 0, renting: 0, overdue: 0, returned: 0, avgDays: 0 } }
  }

  const today = getKSTDateString()
  const PAGE = 1000
  const raw: RawRental[] = []

  // Supabase 기본 1000행 제한 → 페이지 단위로 전부 조회
  for (let from = 0; ; from += PAGE) {
    let q = supabaseAdmin
      .from('rentals')
      .select(RENTAL_SELECT)
      .order('rented_at', { ascending: false })
      .range(from, from + PAGE - 1)

    if (filters.startDate) q = q.gte('rented_at', `${filters.startDate}T00:00:00+09:00`)
    if (filters.endDate) q = q.lte('rented_at', `${filters.endDate}T23:59:59.999+09:00`)
    if (filters.status === 'returned') q = q.not('returned_at', 'is', null)
    if (filters.status === 'renting') q = q.is('returned_at', null)
    if (filters.status === 'overdue') q = q.is('returned_at', null).lt('due_date', today)

    const { data, error } = await q
    if (error) {
      console.error('getRentalHistory error:', error.message)
      break
    }
    const page = (data ?? []) as unknown as RawRental[]
    raw.push(...page)
    if (page.length < PAGE) break
  }

  let rows = raw.map((r) => mapRental(r, today))

  const keyword = filters.search?.trim().toLowerCase()
  if (keyword) {
    rows = rows.filter(
      (r) =>
        r.user.name.toLowerCase().includes(keyword) ||
        r.book.title.toLowerCase().includes(keyword) ||
        r.book.barcode.toLowerCase().includes(keyword)
    )
  }

  return { rows, summary: summarize(rows) }
}

// ─────────────────────────────────────────────────────────────
// 학생별 전체 대여 이력 + 학부모 상담용 독서 리포트
// ─────────────────────────────────────────────────────────────

export type StudentReadingReport = {
  rows: RentalHistoryRow[]
  summary: RentalHistorySummary
  /** AR 레벨 구간별 권수 (예: "2.0~2.9": 5) - 구간 오름차순 */
  arDistribution: { label: string; count: number }[]
  /** 가장 많이 읽은 AR 구간 */
  topArRange: string | null
  avgArLevel: number | null
  firstRentedDate: string | null
  lastRentedDate: string | null
  /** 최근 대여 도서 (최대 10권) */
  recentBooks: { title: string; ar_level: number | null; rented_date: string; status: RentalHistoryStatus }[]
}

export async function getStudentRentalHistory(userId: string): Promise<StudentReadingReport | null> {
  const admin = await getCurrentUser()
  if (!admin || admin.role !== 'admin') return null

  const today = getKSTDateString()
  const PAGE = 1000
  const raw: RawRental[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabaseAdmin
      .from('rentals')
      .select(RENTAL_SELECT)
      .eq('user_id', userId)
      .order('rented_at', { ascending: false })
      .range(from, from + PAGE - 1)
    if (error) {
      console.error('getStudentRentalHistory error:', error.message)
      break
    }
    const page = (data ?? []) as unknown as RawRental[]
    raw.push(...page)
    if (page.length < PAGE) break
  }

  const rows = raw.map((r) => mapRental(r, today))

  // AR 레벨 분포 (정수 구간)
  const buckets = new Map<number, number>()
  let arSum = 0
  let arCount = 0
  let noLevel = 0
  for (const r of rows) {
    const lv = r.book.ar_level
    if (lv == null || Number.isNaN(Number(lv))) {
      noLevel++
      continue
    }
    const n = Number(lv)
    arSum += n
    arCount++
    const key = Math.floor(n)
    buckets.set(key, (buckets.get(key) ?? 0) + 1)
  }
  const arDistribution = [...buckets.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([k, count]) => ({ label: `${k}.0~${k}.9`, count }))
  if (noLevel > 0) arDistribution.push({ label: '레벨 없음', count: noLevel })

  const top = [...buckets.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]

  return {
    rows,
    summary: summarize(rows),
    arDistribution,
    topArRange: top ? `${top[0]}.0~${top[0]}.9` : null,
    avgArLevel: arCount ? Math.round((arSum / arCount) * 10) / 10 : null,
    firstRentedDate: rows.length ? rows[rows.length - 1].rented_date : null,
    lastRentedDate: rows.length ? rows[0].rented_date : null,
    recentBooks: rows.slice(0, 10).map((r) => ({
      title: r.book.title,
      ar_level: r.book.ar_level,
      rented_date: r.rented_date,
      status: r.status,
    })),
  }
}
