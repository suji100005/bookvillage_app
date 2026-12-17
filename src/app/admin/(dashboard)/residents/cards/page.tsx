"use client";

import { useEffect, useMemo, useState, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ArrowLeft, Loader2, Printer, QrCode } from "lucide-react";
import { QrCodeSvg } from "@/components/qr-code";
import { getCardMembers } from "@/app/actions/member-cards";
import { getPublicSettings } from "@/app/actions/settings";
import { ClassFilter, ALL_CLASSES, matchClass, type ClassFilterValue } from "@/components/class-filter";
import { compareClass } from "@/lib/class-group";

type Member = Awaited<ReturnType<typeof getCardMembers>>[number];

// 카드 크기 3가지. A4 가로, 인쇄 영역(여백 10mm → 277×190mm) 안에 가로·세로 모두 여유를 두어
// 프린터 여백이 조금 넓어도 카드가 잘리지 않게 한다. (크기 숫자는 globals.css .qr-size-* 와 맞춤)
const SIZES = {
  small: { label: "작게", detail: "42×26mm · 한 줄 6장", perPage: 36, cols: 6 },
  medium: { label: "보통", detail: "52×32mm · 한 줄 5장", perPage: 25, cols: 5 },
  large: { label: "크게", detail: "66×40mm · 한 줄 4장", perPage: 16, cols: 4 },
} as const;
type SizeKey = keyof typeof SIZES;
const SIZE_STORAGE_KEY = "qr-card-size";

// "금요일 · 유치부 · Megan T" → ["금요일 · 유치부", "Megan T"] (좁은 카드에서 어색하게 줄바뀜 방지)
function groupLines(group: string): string[] {
  const parts = group.split(" · ").filter(Boolean);
  if (parts.length < 3) return [group];
  return [parts.slice(0, 2).join(" · "), parts.slice(2).join(" · ")];
}

function chunk<T>(list: T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));
}

function MemberCardPrint() {
  const router = useRouter();
  const params = useSearchParams();
  const [members, setMembers] = useState<Member[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [cls, setCls] = useState<ClassFilterValue>(ALL_CLASSES);
  const [loaded, setLoaded] = useState(false);
  const [libraryName, setLibraryName] = useState("");
  const [logoUrl, setLogoUrl] = useState("/logo.png");
  const [size, setSize] = useState<SizeKey>("small");

  function chooseSize(next: SizeKey) {
    setSize(next);
    window.localStorage.setItem(SIZE_STORAGE_KEY, next);
  }

  useEffect(() => {
    Promise.all([getCardMembers(), getPublicSettings()]).then(([list, settings]) => {
      setMembers(list);
      // 마지막으로 고른 카드 크기 기억
      const savedSize = window.localStorage.getItem(SIZE_STORAGE_KEY);
      if (savedSize && savedSize in SIZES) setSize(savedSize as SizeKey);
      setLibraryName(settings.apartment_name || "작은도서관");
      if (settings.logo_url) setLogoUrl(settings.logo_url);
      // ?ids=a,b → 해당 회원만 선택 (회원 상세/추가 후 바로 인쇄)
      const ids = params.get("ids")?.split(",").filter(Boolean);
      setSelected(new Set(ids && ids.length > 0 ? ids : list.map((m) => m.id)));
      setLoaded(true);
    });
  }, [params]);

  const allGroups = useMemo(() => members.map((m) => m.dong_ho), [members]);
  const visible = members
    .filter((m) => matchClass(m.dong_ho, cls))
    .sort((a, b) => compareClass(a.dong_ho, b.dong_ho) || a.name.localeCompare(b.name, "ko"));
  // 선택한 반 탭 안에서 체크된 회원만 인쇄 (반 탭 = 반별 일괄 인쇄)
  const toPrint = visible.filter((m) => selected.has(m.id));
  const spec = SIZES[size];
  const sheets = chunk(toPrint, spec.perPage);

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function selectVisible(on: boolean) {
    setSelected((prev) => {
      const next = new Set(prev);
      for (const m of visible) {
        if (on) next.add(m.id);
        else next.delete(m.id);
      }
      return next;
    });
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-2 print:hidden">
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="sm" onClick={() => router.push("/admin/residents")}>
            <ArrowLeft className="size-4 mr-1" />
            회원 목록
          </Button>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <QrCode className="size-6" />
            회원카드 인쇄
          </h1>
        </div>
        <Button onClick={() => window.print()} disabled={toPrint.length === 0}>
          <Printer className="size-4 mr-1" />
          카드 {toPrint.length}장 인쇄 (A4 {sheets.length}장)
        </Button>
      </div>

      {!loaded ? (
        <div className="flex justify-center py-12">
          <Loader2 className="size-8 animate-spin text-muted-foreground" />
        </div>
      ) : members.length === 0 ? (
        <p className="text-center text-muted-foreground py-12 print:hidden">
          카드 회원이 없습니다. 회원 목록에서 회원을 추가하세요.
        </p>
      ) : (
        <>
          <Card className="print:hidden">
            <CardHeader>
              <CardTitle className="text-base">인쇄할 회원 선택</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <ClassFilter groups={allGroups} value={cls} onChange={setCls} />
              <div className="flex gap-2">
                <Button size="sm" variant="ghost" onClick={() => selectVisible(true)}>모두 선택</Button>
                <Button size="sm" variant="ghost" onClick={() => selectVisible(false)}>모두 해제</Button>
              </div>
              <div className="flex flex-wrap gap-2">
                {visible.map((m) => (
                  <label
                    key={m.id}
                    className={`inline-flex items-center gap-2 rounded-lg border px-3 py-2 cursor-pointer ${
                      selected.has(m.id) ? "border-primary bg-primary/5" : ""
                    }`}
                  >
                    <input type="checkbox" checked={selected.has(m.id)} onChange={() => toggle(m.id)} />
                    <span className="font-medium">{m.name}</span>
                    <Badge variant="secondary">{m.dong_ho}</Badge>
                  </label>
                ))}
              </div>

            </CardContent>
          </Card>

          <Card className="print:hidden">
            <CardHeader>
              <CardTitle className="text-base">카드 크기</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label="카드 크기">
                {(Object.keys(SIZES) as SizeKey[]).map((key) => {
                  const s = SIZES[key];
                  const on = key === size;
                  return (
                    <button
                      key={key}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      onClick={() => chooseSize(key)}
                      className={`rounded-lg border-2 px-4 py-3 text-left transition-colors ${
                        on ? "border-primary bg-primary/10" : "border-border hover:bg-muted/50"
                      }`}
                    >
                      <span className="block text-lg font-bold">
                        {s.label} {key === "small" && <span className="text-sm font-medium text-muted-foreground">(기본)</span>}
                      </span>
                      <span className="block text-sm text-muted-foreground">{s.detail}</span>
                      <span className="block text-sm font-semibold">A4 한 장에 {s.perPage}장</span>
                    </button>
                  );
                })}
              </div>
              <div className="rounded-lg bg-muted/50 p-3 text-sm leading-relaxed">
                <p className="font-semibold mb-1">인쇄 창에서 이렇게 맞춰 주세요</p>
                <ul className="list-disc pl-5 space-y-0.5">
                  <li>용지: <b>A4</b>, 방향: <b>가로</b></li>
                  <li>배율: <b>기본값(100%)</b> — &lsquo;페이지에 맞춤&rsquo;은 끄기</li>
                  <li>여백: <b>기본값</b>, 머리글과 바닥글: <b>끄기</b></li>
                </ul>
                <p className="mt-2 text-muted-foreground">점선을 따라 자르고 코팅하면 오래 쓸 수 있어요. 아래 미리보기가 실제 인쇄되는 모습이에요.</p>
              </div>
            </CardContent>
          </Card>

          {/* 미리보기 = 인쇄본. A4 한 장씩 나누고, 줄 단위로 페이지가 넘어가서 카드가 반으로 잘리지 않음 */}
          {toPrint.length > 0 && (
            <div className={`qr-preview qr-size-${size}`}>
              {sheets.map((sheetCards, si) => (
                <section key={si} className="qr-sheet" aria-label={`A4 ${si + 1}장`}>
                  {chunk(sheetCards, spec.cols).map((row, ri) => (
                    <div key={ri} className="qr-row">
                      {row.map((m) => (
                        <div key={m.id} className="qr-card">
                          <div className="qr-card-text">
                            <div className="qr-card-lib">
                              <img src={logoUrl} alt="" className="qr-card-logo" />
                              <span>{libraryName}</span>
                            </div>
                            <div>
                              <p className={`qr-card-name ${m.name.length > 4 ? "qr-card-name-long" : ""}`}>{m.name}</p>
                              <p className="qr-card-group">{groupLines(m.dong_ho).map((line, li) => <span key={li}>{line}</span>)}</p>
                            </div>
                            {m.book_level || m.book_count ? (
                              <p className="qr-card-level">
                                {m.book_count && <b>{m.book_count}권</b>}
                                {m.book_level && m.book_count ? " · " : ""}
                                {m.book_level && <span>{m.book_level}</span>}
                              </p>
                            ) : (
                              <span />
                            )}
                          </div>
                          <QrCodeSvg value={m.phone_number} className="qr-card-qr" />
                        </div>
                      ))}
                    </div>
                  ))}
                </section>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

export default function MemberCardPrintPage() {
  return (
    <Suspense fallback={<div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" /></div>}>
      <MemberCardPrint />
    </Suspense>
  );
}
