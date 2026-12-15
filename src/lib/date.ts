/**
 * 한국 시간(KST, UTC+9) 기준 날짜 유틸리티
 * Vercel 서버는 UTC이므로 날짜 계산 시 반드시 KST 변환 필요
 */

/** 현재 한국 시간 Date 객체 반환 */
export function getKSTNow(): Date {
  return new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Seoul' }))
}

/** 현재 한국 날짜를 YYYY-MM-DD 문자열로 반환 */
export function getKSTDateString(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Seoul' })
}

/** 현재 한국 시간 ISO 문자열 반환 (timestamptz용) */
export function getKSTISOString(): string {
  return new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Seoul' }).replace(' ', 'T') + '+09:00'
}

/** 한국 시간 기준으로 N일 후 날짜를 YYYY-MM-DD로 반환 */
export function getKSTDateAfterDays(days: number): string {
  const kst = getKSTNow()
  kst.setDate(kst.getDate() + days)
  const y = kst.getFullYear()
  const m = String(kst.getMonth() + 1).padStart(2, '0')
  const d = String(kst.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

const WEEKDAY_KO = ['일', '월', '화', '수', '목', '금', '토']

/** 반/소속 문자열(예: "화요일 · 초등부 · 3:30")에서 수업 요일(0=일 ~ 6=토)을 찾는다. 없으면 null */
export function parseClassWeekday(dongHo: string | null | undefined): number | null {
  if (!dongHo) return null
  const m = dongHo.match(/([일월화수목금토])요일/)
  return m ? WEEKDAY_KO.indexOf(m[1]) : null
}

/**
 * 반납 예정일 계산.
 * 수업 요일이 있으면: 대출일 이후 첫 수업 요일(대출일 당일이 수업 요일이면 그날) + rentalDays
 *   예) 월요일에 화요일반 아이 책을 미리 빌리면 → 화요일에 받고 다음 주 화요일이 반납 예정일
 * 수업 요일이 없으면: 대출일 + rentalDays (기존 방식)
 * baseDate: 대출일 YYYY-MM-DD (KST)
 */
export function computeDueDate(baseDate: string, dongHo: string | null | undefined, rentalDays: number): string {
  const [y, m, d] = baseDate.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  const classDay = parseClassWeekday(dongHo)
  if (classDay !== null) {
    const diff = (classDay - dt.getUTCDay() + 7) % 7
    dt.setUTCDate(dt.getUTCDate() + diff)
  }
  dt.setUTCDate(dt.getUTCDate() + rentalDays)
  return dt.toISOString().slice(0, 10)
}
