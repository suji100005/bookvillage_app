"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { History, Loader2, Download, Search, RotateCcw } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  getRentalHistory,
  type RentalHistoryRow,
  type RentalHistoryStatus,
  type RentalHistoryFilterStatus,
  type RentalHistorySummary,
} from "@/app/actions/rental-history";

const STATUS_TABS: { value: RentalHistoryFilterStatus; label: string }[] = [
  { value: "all", label: "전체" },
  { value: "renting", label: "대여중" },
  { value: "returned", label: "반납완료" },
  { value: "overdue", label: "연체" },
];

const STATUS_LABEL: Record<RentalHistoryStatus, string> = {
  renting: "대여중",
  overdue: "연체",
  returned: "반납완료",
  returned_late: "지연반납",
};

function StatusBadge({ status, overdueDays }: { status: RentalHistoryStatus; overdueDays?: number }) {
  const cls: Record<RentalHistoryStatus, string> = {
    renting: "bg-blue-100 text-blue-700 border-blue-200",
    overdue: "bg-red-100 text-red-700 border-red-200",
    returned: "bg-emerald-100 text-emerald-700 border-emerald-200",
    returned_late: "bg-amber-100 text-amber-700 border-amber-200",
  };
  return (
    <Badge variant="outline" className={cn("shrink-0", cls[status])}>
      {STATUS_LABEL[status]}
      {status === "overdue" && overdueDays ? ` ${overdueDays}일` : ""}
    </Badge>
  );
}

function ArBadge({ level }: { level: number | null }) {
  if (level == null) return null;
  return (
    <Badge variant="secondary" className="text-[0.65rem] px-1.5 py-0 font-mono shrink-0">
      AR {Number(level).toFixed(1)}
    </Badge>
  );
}

function csvCell(v: string | number | null | undefined): string {
  const s = v == null ? "" : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export default function RentalHistoryPage() {
  const router = useRouter();
  const [status, setStatus] = useState<RentalHistoryFilterStatus>("all");
  const [search, setSearch] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [rows, setRows] = useState<RentalHistoryRow[]>([]);
  const [summary, setSummary] = useState<RentalHistorySummary | null>(null);
  const [isLoading, startTransition] = useTransition();

  function fetchData(next?: { status?: RentalHistoryFilterStatus; search?: string; startDate?: string; endDate?: string }) {
    const f = { status, search, startDate, endDate, ...next };
    startTransition(async () => {
      const res = await getRentalHistory({
        status: f.status,
        search: f.search,
        startDate: f.startDate || undefined,
        endDate: f.endDate || undefined,
      });
      setRows(res.rows);
      setSummary(res.summary);
    });
  }

  useEffect(() => {
    fetchData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function changeStatus(s: RentalHistoryFilterStatus) {
    setStatus(s);
    fetchData({ status: s });
  }

  function resetFilters() {
    setStatus("all");
    setSearch("");
    setStartDate("");
    setEndDate("");
    fetchData({ status: "all", search: "", startDate: "", endDate: "" });
  }

  function downloadCsv() {
    const header = ["도서명", "AR 레벨", "바코드", "학생명", "반/소속", "대여일", "반납예정일", "반납일", "대여 기간(일)", "상태"];
    const lines = rows.map((r) =>
      [
        r.book.title,
        r.book.ar_level != null ? Number(r.book.ar_level).toFixed(1) : "",
        r.book.barcode,
        r.user.name + (r.user.is_guest ? " (게스트)" : ""),
        r.user.dong_ho,
        r.rented_date,
        r.due_date,
        r.returned_date ?? "대여중",
        r.days,
        STATUS_LABEL[r.status] + (r.status === "overdue" ? ` ${r.overdue_days}일` : ""),
      ]
        .map(csvCell)
        .join(",")
    );
    // UTF-8 BOM → 엑셀에서 한글 깨짐 방지
    const csv = "﻿" + [header.join(","), ...lines].join("\r\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Seoul" });
    a.href = url;
    a.download = `대여이력_${startDate || "전체"}_${endDate || today}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  const summaryCards = [
    { label: "총 대여 건수", value: summary ? `${summary.total.toLocaleString()}건` : "-" },
    {
      label: "현재 대여중",
      value: summary ? `${summary.renting.toLocaleString()}건` : "-",
      sub: summary && summary.overdue > 0 ? `연체 ${summary.overdue}건 포함` : undefined,
    },
    { label: "반납완료", value: summary ? `${summary.returned.toLocaleString()}건` : "-" },
    { label: "평균 대여 기간", value: summary ? `${summary.avgDays}일` : "-", sub: "반납완료 기준" },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl md:text-2xl font-bold flex items-center gap-2">
          <History className="size-6" />
          대여 이력
        </h1>
        <Button variant="outline" onClick={downloadCsv} disabled={rows.length === 0 || isLoading}>
          <Download className="size-4 mr-1" />
          CSV 다운로드
        </Button>
      </div>

      {/* 요약 카드 */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {summaryCards.map((c) => (
          <Card key={c.label}>
            <CardContent className="py-4">
              <p className="text-xs md:text-sm text-muted-foreground">{c.label}</p>
              <p className="text-xl md:text-2xl font-bold mt-1">{c.value}</p>
              {c.sub && <p className="text-xs text-muted-foreground mt-0.5">{c.sub}</p>}
            </CardContent>
          </Card>
        ))}
      </div>

      {/* 필터 */}
      <Card>
        <CardContent className="py-4 space-y-3">
          <div className="flex flex-wrap gap-2">
            {STATUS_TABS.map((t) => (
              <Button
                key={t.value}
                size="sm"
                variant={status === t.value ? "default" : "outline"}
                onClick={() => changeStatus(t.value)}
              >
                {t.label}
              </Button>
            ))}
          </div>
          <form
            className="flex flex-col md:flex-row md:items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              fetchData();
            }}
          >
            <div className="relative flex-1">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
              <Input
                className="pl-8"
                placeholder="학생명 · 도서명 · 바코드 검색"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <div className="flex items-center gap-2">
              <Input type="date" className="w-full md:w-40" value={startDate} onChange={(e) => setStartDate(e.target.value)} aria-label="대여일 시작" />
              <span className="text-muted-foreground">~</span>
              <Input type="date" className="w-full md:w-40" value={endDate} onChange={(e) => setEndDate(e.target.value)} aria-label="대여일 종료" />
            </div>
            <div className="flex gap-2">
              <Button type="submit" disabled={isLoading}>
                {isLoading ? <Loader2 className="size-4 animate-spin" /> : "조회"}
              </Button>
              <Button type="button" variant="ghost" onClick={resetFilters} title="필터 초기화">
                <RotateCcw className="size-4" />
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {/* 목록 */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            대여 목록
            <Badge variant="secondary" className="ml-2">{rows.length.toLocaleString()}건</Badge>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {isLoading && rows.length === 0 ? (
            <div className="flex justify-center py-12">
              <Loader2 className="size-6 animate-spin text-muted-foreground" />
            </div>
          ) : rows.length === 0 ? (
            <p className="text-muted-foreground text-center py-12">조건에 맞는 대여 이력이 없습니다</p>
          ) : (
            <div className={cn(isLoading && "opacity-60 transition-opacity")}>
              {/* Desktop */}
              <div className="hidden md:block">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>도서명</TableHead>
                      <TableHead>바코드</TableHead>
                      <TableHead>학생명</TableHead>
                      <TableHead>대여일</TableHead>
                      <TableHead>반납예정일</TableHead>
                      <TableHead>반납일</TableHead>
                      <TableHead className="text-right">대여 기간</TableHead>
                      <TableHead>상태</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map((r) => (
                      <TableRow key={r.id}>
                        <TableCell className="max-w-[260px]">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span
                              className="font-medium truncate text-primary cursor-pointer hover:underline"
                              onClick={() => router.push(`/admin/books/${r.book_id}`)}
                            >
                              {r.book.title}
                            </span>
                            <ArBadge level={r.book.ar_level} />
                          </div>
                        </TableCell>
                        <TableCell className="text-muted-foreground text-xs font-mono">{r.book.barcode}</TableCell>
                        <TableCell>
                          <div
                            className="text-primary cursor-pointer hover:underline inline-flex items-center gap-1.5"
                            onClick={() => router.push(`/admin/residents/${r.user_id}`)}
                          >
                            {r.user.name}
                            {r.user.is_guest && (
                              <Badge variant="outline" className="border-amber-400 text-amber-600 text-[0.65rem] px-1.5 py-0">게스트</Badge>
                            )}
                          </div>
                          {r.user.dong_ho && <p className="text-xs text-muted-foreground">{r.user.dong_ho}</p>}
                        </TableCell>
                        <TableCell className="text-muted-foreground text-sm">{r.rented_date}</TableCell>
                        <TableCell className={cn("text-sm", r.status === "overdue" ? "text-destructive font-medium" : "text-muted-foreground")}>
                          {r.due_date}
                        </TableCell>
                        <TableCell className="text-sm">
                          {r.returned_date ?? <span className="text-blue-600 font-medium">대여중</span>}
                        </TableCell>
                        <TableCell className="text-right font-medium">{r.days}일</TableCell>
                        <TableCell>
                          <StatusBadge status={r.status} overdueDays={r.overdue_days} />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>

              {/* Mobile */}
              <div className="md:hidden space-y-3">
                {rows.map((r) => (
                  <div key={r.id} className="rounded-lg border p-3 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <p
                            className="font-medium text-sm truncate text-primary"
                            onClick={() => router.push(`/admin/books/${r.book_id}`)}
                          >
                            {r.book.title}
                          </p>
                          <ArBadge level={r.book.ar_level} />
                        </div>
                        <p className="text-xs text-muted-foreground font-mono">{r.book.barcode}</p>
                      </div>
                      <StatusBadge status={r.status} overdueDays={r.overdue_days} />
                    </div>
                    <div className="text-xs text-muted-foreground space-y-0.5">
                      <p>
                        학생:{" "}
                        <span className="text-primary" onClick={() => router.push(`/admin/residents/${r.user_id}`)}>
                          {r.user.name}
                        </span>
                        {r.user.dong_ho && ` (${r.user.dong_ho})`}
                        {r.user.is_guest && " · 게스트"}
                      </p>
                      <p>
                        대여 {r.rented_date} · 예정 {r.due_date}
                      </p>
                      <p>
                        반납 {r.returned_date ?? <span className="text-blue-600 font-medium">대여중</span>} ·{" "}
                        <span className="text-foreground font-medium">{r.days}일</span>
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
