// 반(소속) 3단계 분류: 요일 → 초등부/유치부 → (초등부) SC 시작 시간 / (유치부) 담당 선생님
// DB에는 profiles.dong_ho 한 칸에 "화요일 · 초등부 · 3:30", "금요일 · 유치부 · Megan T" 처럼 저장한다.

export const CLASS_SEP = " · ";
export const DAYS = ["월요일", "화요일", "수요일", "목요일", "금요일", "토요일", "일요일"] as const;
export const DIVISIONS = ["초등부", "유치부"] as const;
export const WITHDRAWN = "퇴원";
export const UNSET_DAY = "반 미정";

export type ClassParts = { day: string; division: string; sub: string };

const DAY_SHORT: Record<string, string> = { 월: "월요일", 화: "화요일", 수: "수요일", 목: "목요일", 금: "금요일", 토: "토요일", 일: "일요일" };

function normDay(s: string): string {
  const t = s.trim();
  if ((DAYS as readonly string[]).includes(t)) return t;
  if (t.length === 1 && DAY_SHORT[t]) return DAY_SHORT[t];
  if (t.length === 2 && t.endsWith("요") && DAY_SHORT[t[0]]) return DAY_SHORT[t[0]];
  return "";
}

function normDivision(s: string): string {
  const t = s.trim();
  if (/^초등/.test(t)) return "초등부";
  if (/^유치/.test(t)) return "유치부";
  return "";
}

// 선생님 이름 표기 통일: "megan" / "Megan T" / "Megan쌤" → "Megan T"
function normTeacher(s: string): string {
  const t = s.trim().replace(/\s*(T|t|쌤|선생님)$/, "").trim();
  if (!t) return "";
  return /^[a-z]/i.test(t) ? `${t[0].toUpperCase()}${t.slice(1)} T` : `${t} T`;
}

// "3:30", "3시 30분", "15:30" → "3:30" (오후 수업 기준 12시간 표기)
function normTime(s: string): string {
  const m = s.trim().match(/^(\d{1,2})\s*(?::|시)\s*(\d{1,2})?\s*분?$/);
  if (!m) return s.trim();
  let h = Number(m[1]);
  if (h > 12) h -= 12;
  return `${h}:${String(Number(m[2] ?? 0)).padStart(2, "0")}`;
}

/** 저장된 반 이름 → 요일/구분/소분류. 옛 형식("유치부-화요일", "화요일 3:30")도 최대한 읽는다. */
export function parseClass(raw: string | null | undefined): ClassParts {
  const s = (raw ?? "").trim();
  if (!s) return { day: "", division: "", sub: "" };
  if (s === WITHDRAWN) return { day: WITHDRAWN, division: "", sub: "" };
  const parts = s.split(/\s*[·/|,]\s*/).filter(Boolean);
  let day = "", division = "", sub = "";
  const rest: string[] = [];
  for (const p of parts.length > 1 ? parts : s.split(/[\s-]+/).filter(Boolean)) {
    if (!day && normDay(p)) day = normDay(p);
    else if (!division && normDivision(p)) division = normDivision(p);
    else rest.push(p);
  }
  if (rest.length) sub = rest.join(" ");
  return { day, division, sub };
}

/** 요일/구분/소분류 → 저장용 반 이름 */
export function formatClass(p: Partial<ClassParts>): string {
  const day = normDay(p.day ?? "") || (p.day ?? "").trim();
  const division = normDivision(p.division ?? "") || (p.division ?? "").trim();
  let sub = (p.sub ?? "").trim();
  if (division === "유치부" && sub) sub = normTeacher(sub);
  if (division === "초등부" && sub) sub = normTime(sub);
  return [day, division, sub].filter(Boolean).join(CLASS_SEP);
}

/** 입력받은 반 이름을 표준 형식으로 (요일·구분을 알아볼 수 있을 때만 바꿈) */
export function normalizeClass(raw: string): string {
  const s = raw.trim();
  if (!s || s === WITHDRAWN) return s;
  const p = parseClass(s);
  if (!p.day || !p.division) return s;
  return formatClass(p);
}

/** 화면 표시용 요일 (분류가 안 된 반은 "반 미정") */
export function dayOf(raw: string): string {
  const d = parseClass(raw).day;
  return d || UNSET_DAY;
}

function minutes(sub: string): number {
  const m = sub.match(/^(\d{1,2}):(\d{2})/);
  if (!m) return 9999;
  let h = Number(m[1]);
  if (h < 9) h += 12; // 학원 수업은 오후
  return h * 60 + Number(m[2]);
}

function dayIndex(day: string): number {
  const i = (DAYS as readonly string[]).indexOf(day);
  if (i >= 0) return i;
  return day === WITHDRAWN ? 99 : 50; // 반 미정은 요일 뒤, 퇴원은 맨 끝
}

/** 반 정렬: 요일 → 초등부·유치부 → 시간/선생님 */
export function compareClass(a: string, b: string): number {
  const pa = parseClass(a), pb = parseClass(b);
  return (
    dayIndex(pa.day) - dayIndex(pb.day) ||
    (DIVISIONS as readonly string[]).indexOf(pa.division) - (DIVISIONS as readonly string[]).indexOf(pb.division) ||
    minutes(pa.sub) - minutes(pb.sub) ||
    pa.sub.localeCompare(pb.sub, "ko") ||
    a.localeCompare(b, "ko")
  );
}

/** 요일 목록 (데이터에 있는 것만, 순서대로) */
export function orderedDays(groups: string[]): string[] {
  return Array.from(new Set(groups.map(dayOf))).sort((a, b) => dayIndex(a) - dayIndex(b));
}

/** 소분류 짧은 표시 (예: "3:30", "Megan T") */
export function subLabel(raw: string): string {
  const p = parseClass(raw);
  return p.sub || p.division || raw;
}
