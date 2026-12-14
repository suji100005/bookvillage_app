"use client";

import { useState, useEffect, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { AlertTriangle, Loader2, Send, Printer, ClipboardCopy, Check, X } from "lucide-react";
import { getOverdueList } from "@/app/actions/stats";
import { getPublicSettings } from "@/app/actions/settings";
import { sendOverdueNotification } from "@/app/actions/rentals";

type OverdueItem = {
  id: string;
  user_id: string;
  book_id: string;
  book: { title: string; barcode: string };
  user: { name: string; dong_ho: string; phone_number: string };
  is_guest: boolean;
  rented_at: string;
  due_date: string;
  overdue_days: number;
  notified_7day: boolean;
  notified_30day: boolean;
};

// "2026-12-01T05:00:00+00:00" / "2026-12-01" → KST 기준 "2026-12-01"
function toDate(v: string): string {
  if (!v) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? v.slice(0, 10) : d.toLocaleDateString("en-CA", { timeZone: "Asia/Seoul" });
}

function fmtKo(date: string): string {
  const [y, m, d] = date.split("-");
  return y && m && d ? `${Number(m)}월 ${Number(d)}일` : date;
}

type StudentGroup = {
  user_id: string;
  name: string;
  group: string;
  is_guest: boolean;
  items: OverdueItem[];
  maxOverdue: number;
};

function groupByStudent(items: OverdueItem[]): StudentGroup[] {
  const map = new Map<string, StudentGroup>();
  for (const it of items) {
    let g = map.get(it.user_id);
    if (!g) {
      g = { user_id: it.user_id, name: it.user.name, group: it.user.dong_ho, is_guest: it.is_guest, items: [], maxOverdue: 0 };
      map.set(it.user_id, g);
    }
    g.items.push(it);
    g.maxOverdue = Math.max(g.maxOverdue, it.overdue_days);
  }
  return [...map.values()].sort((a, b) => b.maxOverdue - a.maxOverdue || a.name.localeCompare(b.name, "ko"));
}

function groupByRentedDate(items: OverdueItem[]): { date: string; items: OverdueItem[] }[] {
  const map = new Map<string, OverdueItem[]>();
  for (const it of items) {
    const d = toDate(it.rented_at);
    map.set(d, [...(map.get(d) ?? []), it]);
  }
  return [...map.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, list]) => ({ date, items: list.sort((a, b) => a.user.name.localeCompare(b.user.name, "ko")) }));
}

// 학부모 반납 요청 안내 문구
function buildReturnRequestText(g: StudentGroup, academy: string): string {
  const lines: string[] = [];
  lines.push(`안녕하세요, ${academy}입니다.`);
  lines.push(`${g.name} 학생이 학원 도서관에서 대여한 도서 중 반납 예정일이 지난 도서가 있어 안내드립니다.`);
  lines.push("");
  lines.push(`■ 미반납 도서 (${g.items.length}권)`);
  g.items.forEach((it, i) => {
    lines.push(`${i + 1}. ${it.book.title}`);
    lines.push(`   - 대여일: ${toDate(it.rented_at)} / 반납예정일: ${toDate(it.due_date)} (${it.overdue_days}일 경과)`);
  });
  lines.push("");
  lines.push("다른 친구들도 함께 읽을 수 있도록 다음 수업 시간에 가방에 챙겨 보내주시면 감사하겠습니다.");
  lines.push("혹시 도서를 분실하셨거나 이미 반납하신 경우 편하게 말씀 부탁드립니다.");
  lines.push("늘 관심 가져 주셔서 감사합니다. 😊");
  return lines.join("\n");
}

export default function OverduePage() {
  const router = useRouter();
  const [items, setItems] = useState<OverdueItem[]>([]);
  const [isLoading, startTransition] = useTransition();
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [printMode, setPrintMode] = useState(false);
  const [printGroupBy, setPrintGroupBy] = useState<"date" | "student">("date");
  const [academyName, setAcademyName] = useState("");
  const [copiedUserId, setCopiedUserId] = useState<string | null>(null);

  useEffect(() => {
    getPublicSettings().then((s) => setAcademyName(s.apartment_name || ""));
  }, []);

  const students = groupByStudent(items);
  const academy = academyName || "학원";

  async function copyReturnRequest(userId: string) {
    const g = students.find((s) => s.user_id === userId);
    if (!g) return;
    const text = buildReturnRequestText(g, academy);
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    setCopiedUserId(userId);
    setTimeout(() => setCopiedUserId((cur) => (cur === userId ? null : cur)), 2000);
  }

  function renderCopyButton(userId: string, compact = false) {
    const done = copiedUserId === userId;
    return (
      <Button
        size="sm"
        variant="outline"
        className={compact ? "h-6 text-[10px] px-2" : "h-7 text-xs px-2"}
        onClick={() => copyReturnRequest(userId)}
        title="학부모 반납 요청 문자 복사"
      >
        {done ? <Check className="size-3 mr-1 text-emerald-600" /> : <ClipboardCopy className="size-3 mr-1" />}
        {done ? "복사됨" : "문자 복사"}
      </Button>
    );
  }

  function fetchData() {
    startTransition(async () => {
      const data = await getOverdueList();
      setItems(data as OverdueItem[]);
    });
  }

  useEffect(() => {
    fetchData();
  }, []);

  async function handleSendNotification(rentalId: string, type: '7day' | '30day') {
    setSendingId(`${rentalId}-${type}`);
    const result = await sendOverdueNotification(rentalId, type);
    setSendingId(null);
    if (result.success) {
      fetchData();
    } else {
      alert(result.error);
    }
  }

  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Seoul" });

  if (printMode) {
    return (
      <div className="space-y-4">
        <style>{`
          @media print {
            @page { size: A4 portrait; margin: 12mm; }
            .admin-content { padding: 0 !important; overflow: visible !important; }
            .overdue-sheet { box-shadow: none !important; border: none !important; padding: 0 !important; width: auto !important; }
            .overdue-sheet tr { break-inside: avoid; }
          }
        `}</style>
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <Button variant="ghost" onClick={() => setPrintMode(false)}>
            <X className="size-4 mr-1" /> 닫기
          </Button>
          <div className="flex rounded-md border overflow-hidden">
            <button
              className={`px-3 py-1.5 text-sm ${printGroupBy === "date" ? "bg-primary text-primary-foreground" : "bg-background"}`}
              onClick={() => setPrintGroupBy("date")}
            >
              대여일별
            </button>
            <button
              className={`px-3 py-1.5 text-sm ${printGroupBy === "student" ? "bg-primary text-primary-foreground" : "bg-background"}`}
              onClick={() => setPrintGroupBy("student")}
            >
              학생별
            </button>
          </div>
          <Button className="ml-auto" onClick={() => window.print()} disabled={items.length === 0}>
            <Printer className="size-4 mr-1" /> 인쇄하기
          </Button>
        </div>

        {/* A4 미리보기 (210mm 폭) */}
        <div className="overflow-x-auto">
          <div className="overdue-sheet mx-auto bg-white text-black border shadow-sm p-[12mm] w-[210mm] min-h-[297mm] text-[11pt] leading-relaxed">
            <div className="text-center border-b-2 border-black pb-3 mb-4">
              <p className="text-[10pt] text-gray-600">{academy} 도서관</p>
              <h2 className="text-[18pt] font-bold tracking-tight">미반납 도서 안내</h2>
              <p className="text-[9.5pt] text-gray-600 mt-1">{fmtKo(today)} 기준 · 총 {students.length}명 / {items.length}권</p>
            </div>
            <p className="text-[10pt] mb-4">
              아래 학생들이 대여한 도서의 반납 예정일이 지났습니다. 다른 친구들도 함께 읽을 수 있도록 다음 수업 시간에 꼭 챙겨 와 주세요.
            </p>

            {items.length === 0 ? (
              <p className="text-center py-10 text-gray-500">미반납 도서가 없습니다.</p>
            ) : printGroupBy === "date" ? (
              groupByRentedDate(items).map((grp) => (
                <div key={grp.date} className="mb-4 break-inside-avoid">
                  <p className="font-bold text-[11pt] border-l-4 border-black pl-2 mb-1">
                    대여일 {grp.date} <span className="font-normal text-gray-600">({grp.items.length}권)</span>
                  </p>
                  <table className="w-full border-collapse text-[10pt]">
                    <thead>
                      <tr className="bg-gray-100">
                        <th className="border border-gray-400 px-2 py-1 text-left w-[18%]">학생명</th>
                        <th className="border border-gray-400 px-2 py-1 text-left w-[22%]">반/소속</th>
                        <th className="border border-gray-400 px-2 py-1 text-left">도서명</th>
                        <th className="border border-gray-400 px-2 py-1 w-[15%]">반납예정일</th>
                        <th className="border border-gray-400 px-2 py-1 w-[10%]">연체</th>
                      </tr>
                    </thead>
                    <tbody>
                      {grp.items.map((it) => (
                        <tr key={it.id}>
                          <td className="border border-gray-400 px-2 py-1 font-medium">{it.user.name}</td>
                          <td className="border border-gray-400 px-2 py-1 text-[9pt]">{it.user.dong_ho}</td>
                          <td className="border border-gray-400 px-2 py-1">{it.book.title}</td>
                          <td className="border border-gray-400 px-2 py-1 text-center">{toDate(it.due_date)}</td>
                          <td className="border border-gray-400 px-2 py-1 text-center font-bold">{it.overdue_days}일</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))
            ) : (
              <table className="w-full border-collapse text-[10pt]">
                <thead>
                  <tr className="bg-gray-100">
                    <th className="border border-gray-400 px-2 py-1 text-left w-[16%]">학생명</th>
                    <th className="border border-gray-400 px-2 py-1 text-left w-[20%]">반/소속</th>
                    <th className="border border-gray-400 px-2 py-1 text-left">미반납 도서</th>
                    <th className="border border-gray-400 px-2 py-1 w-[14%]">대여일</th>
                    <th className="border border-gray-400 px-2 py-1 w-[9%]">연체</th>
                  </tr>
                </thead>
                <tbody>
                  {students.map((g) =>
                    g.items.map((it, i) => (
                      <tr key={it.id}>
                        {i === 0 && (
                          <>
                            <td rowSpan={g.items.length} className="border border-gray-400 px-2 py-1 font-medium align-top">
                              {g.name}
                              <span className="block text-[8.5pt] text-gray-600">{g.items.length}권</span>
                            </td>
                            <td rowSpan={g.items.length} className="border border-gray-400 px-2 py-1 text-[9pt] align-top">{g.group}</td>
                          </>
                        )}
                        <td className="border border-gray-400 px-2 py-1">{it.book.title}</td>
                        <td className="border border-gray-400 px-2 py-1 text-center">{toDate(it.rented_at)}</td>
                        <td className="border border-gray-400 px-2 py-1 text-center font-bold">{it.overdue_days}일</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            )}

            <p className="text-[9pt] text-gray-600 mt-6 text-right">{academy} 드림</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl md:text-2xl font-bold flex items-center gap-2">
          <AlertTriangle className="size-6 text-destructive" />
          연체 내역
        </h1>
        <Button variant="outline" onClick={() => setPrintMode(true)} disabled={items.length === 0}>
          <Printer className="size-4 mr-1" />
          A4 미반납 안내문 인쇄
        </Button>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            연체 도서 목록
            {items.length > 0 && (
              <Badge variant="destructive" className="ml-2">
                {items.length}건
              </Badge>
            )}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="flex justify-center py-12">
              <Loader2 className="size-6 animate-spin text-muted-foreground" />
            </div>
          ) : items.length === 0 ? (
            <p className="text-muted-foreground text-center py-12">
              연체 도서가 없습니다
            </p>
          ) : (
            <>
              {/* Desktop */}
              <div className="hidden md:block">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>도서</TableHead>
                      <TableHead>바코드</TableHead>
                      <TableHead>대출자</TableHead>
                      <TableHead>반/소속</TableHead>
                      <TableHead>연락처</TableHead>
                      <TableHead>대출일</TableHead>
                      <TableHead>반납 예정일</TableHead>
                      <TableHead>연체일수</TableHead>
                      <TableHead>알림</TableHead>
                      <TableHead>안내 문자</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {items.map((item) => (
                      <TableRow key={item.id}>
                        <TableCell
                          className="font-medium max-w-[200px] truncate text-primary cursor-pointer hover:underline"
                          onClick={() => router.push(`/admin/books/${item.book_id}`)}
                        >
                          {item.book.title}
                        </TableCell>
                        <TableCell className="text-muted-foreground text-xs font-mono">
                          {item.book.barcode}
                        </TableCell>
                        <TableCell
                          className="text-primary cursor-pointer hover:underline"
                          onClick={() => router.push(`/admin/residents/${item.user_id}`)}
                        >
                          <span className="inline-flex items-center gap-1.5">
                            {item.user.name}
                            {item.is_guest && (
                              <Badge variant="outline" className="border-amber-400 text-amber-600 text-[0.65rem] px-1.5 py-0">게스트</Badge>
                            )}
                          </span>
                        </TableCell>
                        <TableCell className="text-muted-foreground">
                          {item.user.dong_ho}
                        </TableCell>
                        <TableCell className="text-muted-foreground text-xs">
                          {item.user.phone_number}
                        </TableCell>
                        <TableCell className="text-muted-foreground text-xs">
                          {toDate(item.rented_at)}
                        </TableCell>
                        <TableCell className="text-destructive text-xs font-medium">
                          {toDate(item.due_date)}
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant={item.overdue_days >= 30 ? "destructive" : "secondary"}
                          >
                            {item.overdue_days}일
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <div className="flex gap-1 items-center">
                            {item.notified_7day ? (
                              <Badge variant="outline" className="text-[10px]">7일 ✓</Badge>
                            ) : item.overdue_days >= 7 ? (
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-6 text-[10px] px-2"
                                disabled={sendingId === `${item.id}-7day`}
                                onClick={() => handleSendNotification(item.id, '7day')}
                              >
                                {sendingId === `${item.id}-7day` ? <Loader2 className="size-3 animate-spin" /> : <><Send className="size-3 mr-1" />7일</>}
                              </Button>
                            ) : null}
                            {item.notified_30day ? (
                              <Badge variant="outline" className="text-[10px]">30일 ✓</Badge>
                            ) : item.overdue_days >= 30 ? (
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-6 text-[10px] px-2"
                                disabled={sendingId === `${item.id}-30day`}
                                onClick={() => handleSendNotification(item.id, '30day')}
                              >
                                {sendingId === `${item.id}-30day` ? <Loader2 className="size-3 animate-spin" /> : <><Send className="size-3 mr-1" />30일</>}
                              </Button>
                            ) : null}
                            {!item.notified_7day && !item.notified_30day && item.overdue_days < 7 && (
                              <span className="text-xs text-muted-foreground">-</span>
                            )}
                          </div>
                        </TableCell>
                        <TableCell>
                          {renderCopyButton(item.user_id, true)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>

              {/* Mobile */}
              <div className="md:hidden space-y-3">
                {items.map((item) => (
                  <div key={item.id} className="rounded-lg border p-3 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-medium text-sm truncate">{item.book.title}</p>
                        <p className="text-xs text-muted-foreground font-mono">{item.book.barcode}</p>
                      </div>
                      <Badge
                        variant={item.overdue_days >= 30 ? "destructive" : "secondary"}
                        className="shrink-0"
                      >
                        {item.overdue_days}일 연체
                      </Badge>
                    </div>
                    <div className="text-xs text-muted-foreground space-y-0.5">
                      <p>대출자: <span className="text-foreground cursor-pointer text-primary" onClick={() => router.push(`/admin/residents/${item.user_id}`)}>{item.user.name}</span> ({item.user.dong_ho}){item.is_guest && <Badge variant="outline" className="ml-1 border-amber-400 text-amber-600 text-[0.6rem] px-1 py-0">게스트</Badge>}</p>
                      <p>연락처: {item.user.phone_number}</p>
                      <p>대출일: {toDate(item.rented_at)} · 반납 예정: <span className="text-destructive font-medium">{toDate(item.due_date)}</span></p>
                    </div>
                    <div className="flex flex-wrap gap-2 pt-1">
                      {renderCopyButton(item.user_id)}
                      {item.notified_7day ? (
                        <Badge variant="outline" className="text-[10px]">7일 알림 ✓</Badge>
                      ) : item.overdue_days >= 7 ? (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 text-xs px-2"
                          disabled={sendingId === `${item.id}-7day`}
                          onClick={() => handleSendNotification(item.id, '7day')}
                        >
                          {sendingId === `${item.id}-7day` ? <Loader2 className="size-3 animate-spin" /> : <><Send className="size-3 mr-1" />7일 알림</>}
                        </Button>
                      ) : null}
                      {item.notified_30day ? (
                        <Badge variant="outline" className="text-[10px]">30일 알림 ✓</Badge>
                      ) : item.overdue_days >= 30 ? (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 text-xs px-2"
                          disabled={sendingId === `${item.id}-30day`}
                          onClick={() => handleSendNotification(item.id, '30day')}
                        >
                          {sendingId === `${item.id}-30day` ? <Loader2 className="size-3 animate-spin" /> : <><Send className="size-3 mr-1" />30일 알림</>}
                        </Button>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
