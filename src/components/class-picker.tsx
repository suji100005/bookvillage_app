"use client";

// 회원 추가·수정용 반 선택: 요일 → 초등부/유치부 → SC 시작 시간 또는 담당 선생님
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DAYS, DIVISIONS, compareClass, formatClass, parseClass } from "@/lib/class-group";

export function ClassPicker({
  value,
  onChange,
  existing = [],
  large = false,
}: {
  value: string;
  onChange: (v: string) => void;
  /** 이미 쓰이는 반 이름들 (시간·선생님 빠른 선택용) */
  existing?: string[];
  large?: boolean;
}) {
  const p = parseClass(value);
  const set = (patch: Partial<typeof p>) => onChange(formatClass({ ...p, ...patch }));
  const { day, division } = p;

  // 같은 요일·구분에서 이미 쓰는 시간/선생님 (빠른 선택)
  const subs: string[] = [];
  for (const g of Array.from(new Set(existing)).sort(compareClass)) {
    const q = parseClass(g);
    if (q.day === day && q.division === division && q.sub && !subs.includes(q.sub)) subs.push(q.sub);
  }

  const btn = large ? "h-11 px-4 text-base" : "h-8 px-3";
  const days = DAYS.filter((d) => d !== "일요일");

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1.5">
        {days.map((d) => (
          <Button key={d} type="button" variant={p.day === d ? "default" : "outline"} className={btn} onClick={() => set({ day: d })}>
            {d.slice(0, 1)}
          </Button>
        ))}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {DIVISIONS.map((d) => (
          <Button
            key={d}
            type="button"
            variant={p.division === d ? "default" : "outline"}
            className={btn}
            onClick={() => set({ division: d, sub: p.division === d ? p.sub : "" })}
          >
            {d}
          </Button>
        ))}
      </div>
      {p.division && (
        <div className="space-y-1.5">
          {subs.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {subs.map((s) => (
                <Button key={s} type="button" size="sm" variant={p.sub === s ? "default" : "outline"} className="h-8" onClick={() => set({ sub: s })}>
                  {s}
                </Button>
              ))}
            </div>
          )}
          <Input
            className={large ? "h-12 text-lg" : undefined}
            placeholder={p.division === "초등부" ? "SC 시작 시간 (예: 3:30)" : "담당 선생님 (예: Megan)"}
            value={p.sub}
            maxLength={12}
            onChange={(e) => onChange([p.day, p.division, e.target.value].filter((x) => x !== "").join(" · "))}
            onBlur={() => onChange(formatClass(parseClass(value)))}
          />
        </div>
      )}
      <p className="text-sm text-muted-foreground">
        저장될 반: <b className="text-foreground">{value || "-"}</b>
      </p>
    </div>
  );
}
