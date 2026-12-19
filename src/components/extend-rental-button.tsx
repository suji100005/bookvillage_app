"use client";

import { useState, useTransition } from "react";
import { CalendarPlus, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getExtendSuggestion, extendRental } from "@/app/actions/rental-edit";

function fmt(d: string) {
  const [, m, day] = d.split("-");
  return `${Number(m)}/${Number(day)}`;
}

// 대출 중인 책 반납일 연장 버튼 (관리자 회원 상세):
// 달력+ → "반납일 12/23 → [12/30] [연장] [취소]" (날짜는 바꿀 수 있음)
export function ExtendRentalButton({
  rentalId,
  bookTitle,
  onExtended,
}: {
  rentalId: string;
  bookTitle: string;
  onExtended: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState("");
  const [date, setDate] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function openForm() {
    setError(null);
    setOpen(true);
    startTransition(async () => {
      const res = await getExtendSuggestion(rentalId);
      if (res.success && res.data) {
        setCurrent(res.data.current);
        setDate(res.data.suggested);
      } else {
        setError(res.error || "불러오기 실패");
      }
    });
  }

  function handleExtend() {
    setError(null);
    startTransition(async () => {
      const res = await extendRental(rentalId, date || undefined);
      if (res.success) {
        setOpen(false);
        onExtended();
      } else {
        setError(res.error || "연장 실패");
      }
    });
  }

  if (!open) {
    return (
      <Button
        size="icon"
        variant="ghost"
        className="size-8 shrink-0 text-muted-foreground hover:text-primary"
        title="반납일 연장"
        aria-label={`${bookTitle} 반납일 연장`}
        onClick={(e) => {
          e.stopPropagation();
          openForm();
        }}
      >
        <CalendarPlus className="size-4" />
      </Button>
    );
  }

  return (
    <div
      className="flex flex-wrap items-center justify-end gap-1.5 rounded-md border border-primary/40 bg-primary/5 px-2 py-1"
      onClick={(e) => e.stopPropagation()}
    >
      <span className="text-xs">반납일 {current ? fmt(current) : "…"} →</span>
      <input
        type="date"
        value={date}
        onChange={(e) => setDate(e.target.value)}
        className="h-7 rounded border bg-background px-1.5 text-xs"
        aria-label="새 반납일"
      />
      <Button size="sm" className="h-7" onClick={handleExtend} disabled={isPending || !date}>
        {isPending && <Loader2 className="size-3 mr-1 animate-spin" />}
        연장
      </Button>
      <Button size="sm" variant="outline" className="h-7" onClick={() => setOpen(false)} disabled={isPending}>
        취소
      </Button>
      {error && <span className="w-full text-right text-xs text-destructive">{error}</span>}
    </div>
  );
}
