'use server'

import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { getCurrentUser } from '@/app/actions/auth'
import { getKSTDateString, computeDueDate } from '@/lib/date'
import { awardJellyForCancel } from '@/app/actions/jelly'
import type { ActionResult } from '@/types'

// 아이별 대여창(관리자 회원 상세 · 키오스크 대출 화면)에서 쓰는 대여 기록 수정: 반납일 연장, 기록 삭제

type RentalRow = {
  id: string
  user_id: string
  book_id: string
  rented_at: string
  due_date: string
  returned_at: string | null
}

async function loadRental(rentalId: string): Promise<RentalRow | null> {
  const { data } = await supabaseAdmin
    .from('rentals')
    .select('id, user_id, book_id, rented_at, due_date, returned_at')
    .eq('id', rentalId)
    .maybeSingle()
  return (data as RentalRow | null) ?? null
}

// 연장 기본값: (지금 반납일과 오늘 중 늦은 날) 이후 첫 수업 요일 + 대여 기간
// 예) 화요일반, 반납일 12/23(화) → 12/30(화). 이미 연체면 오늘 기준으로 다음 수업일 + 대여 기간
async function suggestExtendedDue(rental: RentalRow): Promise<string> {
  const today = getKSTDateString()
  const base = rental.due_date > today ? rental.due_date : today
  const [{ data: book }, { data: setting }, { data: profile }] = await Promise.all([
    supabaseAdmin.from('books').select('rental_days').eq('id', rental.book_id).maybeSingle(),
    supabaseAdmin.from('library_settings').select('value').eq('key', 'rental_days').maybeSingle(),
    supabaseAdmin.from('profiles').select('dong_ho').eq('id', rental.user_id).maybeSingle(),
  ])
  const defaultDays = setting ? parseInt(setting.value as string, 10) || 14 : 14
  const days = (book?.rental_days as number | null) ?? defaultDays
  let next = computeDueDate(base, profile?.dong_ho as string | null, days)
  if (next <= base) next = computeDueDate(base, null, days)
  return next
}

async function setDueDate(rentalId: string, dueDate: string): Promise<ActionResult<{ due_date: string }>> {
  const { error } = await supabaseAdmin.from('rentals').update({ due_date: dueDate }).eq('id', rentalId)
  if (error) return { success: false, error: '반납일 연장에 실패했습니다.' }
  // 예전 반납일 기준 연체 알림은 의미가 없어지므로 지움
  await supabaseAdmin.from('notifications').delete().eq('rental_id', rentalId)
  return { success: true, data: { due_date: dueDate } }
}

// 대여 기록 삭제. 반납 안 된 기록이면 책을 '대출 가능'으로 되돌림 (같은 책의 다른 미반납 기록이 없을 때만)
async function removeRental(rental: RentalRow): Promise<ActionResult> {
  await supabaseAdmin.from('notifications').delete().eq('rental_id', rental.id)
  const { error } = await supabaseAdmin.from('rentals').delete().eq('id', rental.id)
  if (error) return { success: false, error: '대여 기록 삭제에 실패했습니다.' }
  if (!rental.returned_at) {
    const { count } = await supabaseAdmin
      .from('rentals')
      .select('id', { count: 'exact', head: true })
      .eq('book_id', rental.book_id)
      .is('returned_at', null)
    if ((count ?? 0) === 0) {
      await supabaseAdmin.from('books').update({ is_available: true }).eq('id', rental.book_id)
    }
  }
  return { success: true }
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

// ── 관리자 ──────────────────────────────────────────────

async function requireAdmin() {
  const admin = await getCurrentUser()
  return admin && admin.role === 'admin' ? admin : null
}

/** 관리자: 연장 버튼을 눌렀을 때 보여줄 기본 새 반납일 */
export async function getExtendSuggestion(rentalId: string): Promise<ActionResult<{ current: string; suggested: string }>> {
  if (!(await requireAdmin())) return { success: false, error: '권한이 없습니다.' }
  const rental = await loadRental(rentalId)
  if (!rental) return { success: false, error: '대여 기록을 찾을 수 없습니다.' }
  if (rental.returned_at) return { success: false, error: '이미 반납된 책이에요.' }
  return { success: true, data: { current: rental.due_date, suggested: await suggestExtendedDue(rental) } }
}

/** 관리자: 반납일 연장 (dueDate를 주면 그 날짜로, 없으면 기본값) */
export async function extendRental(rentalId: string, dueDate?: string): Promise<ActionResult<{ due_date: string }>> {
  if (!(await requireAdmin())) return { success: false, error: '권한이 없습니다.' }
  const rental = await loadRental(rentalId)
  if (!rental) return { success: false, error: '대여 기록을 찾을 수 없습니다.' }
  if (rental.returned_at) return { success: false, error: '이미 반납된 책은 연장할 수 없어요.' }
  let next = dueDate?.trim()
  if (next) {
    if (!DATE_RE.test(next)) return { success: false, error: '날짜 형식이 올바르지 않습니다.' }
    if (next < getKSTDateString()) return { success: false, error: '오늘보다 이전 날짜로는 바꿀 수 없어요.' }
  } else {
    next = await suggestExtendedDue(rental)
  }
  return setDueDate(rental.id, next)
}

// ── 키오스크 (학원 데스크, 아이 계정으로 로그인된 화면) ─────────

// 키오스크 반납과 같은 조건: 키오스크 모드 + 학원(유치원) 사이트일 때만
async function kioskEditAllowed(): Promise<boolean> {
  const { data: settings } = await supabaseAdmin
    .from('library_settings')
    .select('key, value')
    .in('key', ['kiosk_mode', 'site_type'])
  const setting = (key: string) => settings?.find((s) => s.key === key)?.value
  return setting('kiosk_mode') === 'on' && setting('site_type') === 'kindergarten'
}

async function loadMyRental(rentalId: string): Promise<{ rental: RentalRow } | { error: string }> {
  if (!(await kioskEditAllowed())) return { error: '대여 기록 수정은 관리자 화면에서 해주세요.' }
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: '로그인이 필요합니다.' }
  const rental = await loadRental(rentalId)
  if (!rental || rental.user_id !== user.id) return { error: '대여 기록을 찾을 수 없습니다.' }
  return { rental }
}

/** 키오스크: 로그인한 아이의 대출 중인 책 반납일 연장 (기본값으로) */
export async function kioskExtendRental(rentalId: string): Promise<ActionResult<{ due_date: string }>> {
  const r = await loadMyRental(rentalId)
  if ('error' in r) return { success: false, error: r.error }
  if (r.rental.returned_at) return { success: false, error: '이미 반납된 책은 연장할 수 없어요.' }
  return setDueDate(r.rental.id, await suggestExtendedDue(r.rental))
}

/** 키오스크: 로그인한 아이의 대여 기록 삭제 (잘못 찍은 기록 지우기) */
export async function kioskDeleteRental(rentalId: string): Promise<ActionResult> {
  const r = await loadMyRental(rentalId)
  if ('error' in r) return { success: false, error: r.error }
  const result = await removeRental(r.rental)
  if (!result.success) return result
  // 오늘 빌린 책을 지우면 잘못 찍은 것으로 보고 대출 때 준 젤리를 회수 (대여 취소와 같게)
  const rentedDate = new Date(r.rental.rented_at).toLocaleDateString('en-CA', { timeZone: 'Asia/Seoul' })
  if (!r.rental.returned_at && rentedDate === getKSTDateString()) {
    const { data: book } = await supabaseAdmin.from('books').select('title').eq('id', r.rental.book_id).maybeSingle()
    awardJellyForCancel(r.rental.user_id, (book?.title as string) ?? '', r.rental.book_id).catch(() => {})
  }
  return { success: true }
}
