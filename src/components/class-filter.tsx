"use client";

// 반 3단계 선택: 요일 → 초등부/유치부 → 시간(초등) / 담당 선생님(유치)
import { useMemo } from "react";
import { Button } from "@/components/ui/button";
import { DIVISIONS, compareClass, dayOf, orderedDays, parseClass } from "@/lib/class-group";

export type ClassFilterValue = { day: string; division: string; sub: string };
export const ALL_CLASSES: ClassFilterValue = { day: "", division: "", sub: "" };

/** 반 이름이 선택값에 해당하는지 */
export function matchClass(group: string, v: ClassFilterValue): boolean {
  if (v.day && dayOf(group) !== v.day) return false;
  const p = parseClass(group);
  if (v.division && p.division !== v.division) return false;
  if (v.sub && p.sub !== v.sub) return false;
  return true;
}

function Chip({ active, onClick, children, size = "sm" }: { active: boolean; onClick: () => void; children: React.ReactNode; size?: "sm" | "xs" }) {
  return (
    <Button
      type="button"
      size="sm"
      variant={active ? "default" : "outline"}
      className={size === "xs" ? "h-7 px-2.5 text-xs" : "h-8"}
      onClick={onClick}
    >
      {children}
    </Button>
  );
}

function Count({ n }: { n: number }) {
  return <span className="ml-1 tabular-nums opacity-60">{n}</span>;
}

export function ClassFilter({
  groups,
  value,
  onChange,
}: {
  /** 회원마다의 반 이름 (중복 포함 — 인원 수 계산용) */
  groups: string[];
  value: ClassFilterValue;
  onChange: (v: ClassFilterValue) => void;
}) {
  const days = useMemo(() => orderedDays(groups), [groups]);
  const inDay = useMemo(() => groups.filter((g) => !value.day || dayOf(g) === value.day), [groups, value.day]);
  const divisions = useMemo(
    () => DIVISIONS.filter((d) => inDay.some((g) => parseClass(g).division === d)),
    [inDay]
  );
  const inDivision = useMemo(
    () => inDay.filter((g) => parseClass(g).division === value.division),
    [inDay, value.division]
  );
  const subs = useMemo(() => {
    const seen = new Map<string, string>();
    for (const g of [...inDivision].sort(compareClass)) {
      const s = parseClass(g).sub;
      if (s && !seen.has(s)) seen.set(s, g);
    }
    return Array.from(seen.keys());
  }, [inDivision]);

  const showDivisions = !!value.day && divisions.length > 0;
  const showSubs = showDivisions && !!value.division && subs.length > 0;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1.5">
        <Chip active={!value.day} onClick={() => onChange(ALL_CLASSES)}>
          전체
          <Count n={groups.length} />
        </Chip>
        {days.map((d) => (
          <Chip key={d} active={value.day === d} onClick={() => onChange({ day: d, division: "", sub: "" })}>
            {d}
            <Count n={groups.filter((g) => dayOf(g) === d).length} />
          </Chip>
        ))}
      </div>
      {showDivisions && (
        <div className="flex flex-wrap items-center gap-1.5 border-l-2 border-primary/30 pl-3">
          <Chip active={!value.division} onClick={() => onChange({ ...value, division: "", sub: "" })}>
            {value.day} 전체
          </Chip>
          {divisions.map((d) => (
            <Chip key={d} active={value.division === d} onClick={() => onChange({ ...value, division: d, sub: "" })}>
              {d}
              <Count n={inDay.filter((g) => parseClass(g).division === d).length} />
            </Chip>
          ))}
        </div>
      )}
      {showSubs && (
        <div className="flex flex-wrap items-center gap-1.5 border-l-2 border-primary/30 pl-6">
          <span className="text-xs text-muted-foreground mr-1">{value.division === "초등부" ? "SC 시작" : "담당"}</span>
          <Chip size="xs" active={!value.sub} onClick={() => onChange({ ...value, sub: "" })}>
            전체
          </Chip>
          {subs.map((s) => (
            <Chip key={s} size="xs" active={value.sub === s} onClick={() => onChange({ ...value, sub: s })}>
              {s}
              <Count n={inDivision.filter((g) => parseClass(g).sub === s).length} />
            </Chip>
          ))}
        </div>
      )}
    </div>
  );
}
