'use server'

import { supabaseAdmin } from '@/lib/supabase/admin'
import { getCurrentUser } from '@/app/actions/auth'
import type { ActionResult } from '@/types'

// 관리자용 삭제: 대여 기록 한 건 삭제, 회원(원생) 삭제

async function requireAdmin() {
  const admin = await getCurrentUser()
  return admin && admin.role === 'admin' ? admin : null
}

// 대여 기록 한 건을 완전히 삭제.
// 아직 반납 안 된 기록이면 책을 '대출 가능'으로 되돌린다 (같은 책의 다른 미반납 기록이 없을 때만).
// 대출 때 받은 젤리는 그대로 둔다.
export async function deleteRental(rentalId: string): Promise<ActionResult> {
  if (!(await requireAdmin())) return { success: false, error: '권한이 없습니다.' }

  const { data: rental } = await supabaseAdmin
    .from('rentals')
    .select('id, book_id, returned_at')
    .eq('id', rentalId)
    .maybeSingle()
  if (!rental) return { success: false, error: '대여 기록을 찾을 수 없습니다. 이미 삭제되었을 수 있어요.' }

  // 연체 알림 이력이 이 기록을 가리키고 있으면 먼저 지워야 삭제됨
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

export type ResidentDeleteInfo = {
  rentalCount: number
  activeCount: number
  reportCount: number
}

// 삭제 전 확인 창에 보여줄 숫자
export async function getResidentDeleteInfo(userId: string): Promise<ResidentDeleteInfo | null> {
  if (!(await requireAdmin())) return null
  const [all, active, reports] = await Promise.all([
    supabaseAdmin.from('rentals').select('id', { count: 'exact', head: true }).eq('user_id', userId),
    supabaseAdmin.from('rentals').select('id', { count: 'exact', head: true }).eq('user_id', userId).is('returned_at', null),
    supabaseAdmin.from('book_reports').select('id', { count: 'exact', head: true }).eq('user_id', userId),
  ])
  return {
    rentalCount: all.count ?? 0,
    activeCount: active.count ?? 0,
    reportCount: reports.count ?? 0,
  }
}

// 회원(원생) 삭제.
// - 아직 반납 안 한 책이 있으면 삭제하지 않는다 (책 상태가 꼬이지 않게: 먼저 반납 처리하거나 그 대여 기록을 지우기).
// - 지난 대여 기록·독서록·퀴즈 기록·젤리도 함께 삭제된다.
export async function deleteResident(userId: string): Promise<ActionResult<{ deletedRentals: number }>> {
  const admin = await requireAdmin()
  if (!admin) return { success: false, error: '권한이 없습니다.' }
  if (admin.id === userId) return { success: false, error: '자기 자신은 삭제할 수 없습니다.' }

  const { data: profile } = await supabaseAdmin
    .from('profiles')
    .select('id, name, role')
    .eq('id', userId)
    .maybeSingle()
  if (!profile) return { success: false, error: '회원 정보를 찾을 수 없습니다.' }
  if (profile.role === 'admin') return { success: false, error: '관리자 계정은 여기서 삭제할 수 없습니다.' }

  const { count: activeCount } = await supabaseAdmin
    .from('rentals')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
    .is('returned_at', null)
  if ((activeCount ?? 0) > 0) {
    return {
      success: false,
      error: `아직 반납하지 않은 책이 ${activeCount}권 있어요. 먼저 반납 처리하거나, 그 대여 기록을 삭제한 뒤 다시 시도해 주세요.`,
    }
  }

  const { data: rentals } = await supabaseAdmin.from('rentals').select('id').eq('user_id', userId)
  const rentalIds = (rentals ?? []).map((r) => r.id as string)

  // 다른 사람이 처리한 기록에 이 회원이 '처리자'로 남아 있으면 비움 (키오스크 셀프 반납 등)
  await Promise.all([
    supabaseAdmin.from('rentals').update({ returned_by: null }).eq('returned_by', userId),
    supabaseAdmin.from('rentals').update({ checked_out_by: null } as never).eq('checked_out_by' as never, userId),
  ])

  // 대여 기록 → 연체 알림 이력부터 삭제 (200건씩)
  for (let i = 0; i < rentalIds.length; i += 200) {
    const chunk = rentalIds.slice(i, i + 200)
    const { error: nErr } = await supabaseAdmin.from('notifications').delete().in('rental_id', chunk)
    if (nErr) return { success: false, error: '연체 알림 기록 삭제에 실패했습니다.' }
  }
  if (rentalIds.length > 0) {
    const { error: rErr } = await supabaseAdmin.from('rentals').delete().eq('user_id', userId)
    if (rErr) return { success: false, error: '대여 기록 삭제에 실패했습니다.' }
  }

  const results = await Promise.all([
    supabaseAdmin.from('book_reports').delete().eq('user_id', userId),
    supabaseAdmin.from('quiz_attempts').delete().eq('user_id', userId),
    supabaseAdmin.from('market_items').delete().eq('user_id', userId),
  ])
  if (results.some((r) => r.error)) {
    return { success: false, error: '독서록·퀴즈 기록 삭제에 실패했습니다. 다시 시도해 주세요.' }
  }

  // 로그인 계정 삭제 → 프로필·젤리는 ON DELETE CASCADE로 함께 삭제
  const { error: authErr } = await supabaseAdmin.auth.admin.deleteUser(userId)
  if (authErr) {
    // 로그인 계정이 이미 없는 경우 프로필만 직접 삭제
    const { error: pErr } = await supabaseAdmin.from('profiles').delete().eq('id', userId)
    if (pErr) return { success: false, error: '회원 삭제에 실패했습니다.' }
  }

  return { success: true, data: { deletedRentals: rentalIds.length } }
}
