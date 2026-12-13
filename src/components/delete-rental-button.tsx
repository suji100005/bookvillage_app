"use client";

import { useState, useTransition } from "react";
import { Loader2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { deleteRental } from "@/app/actions/admin-delete";

// 대여 기록 한 건 삭제 버튼: 휴지통 → "삭제할까요? [삭제] [취소]" 두 단계로 실수 방지
export function DeleteRentalButton({
  rentalId,
  bookTitle,
  active = false,
  onDeleted,
}: {
  rentalId: string;
  bookTitle: string;
  /** 아직 반납 안 된 기록이면 true (확인 문구가 달라짐) */
  active?: boolean;
  onDeleted: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleDelete() {
    setError(null);
    startTransition(async () => {
      const result = await deleteRental(rentalId);
      if (result.success) {
        setConfirming(false);
        onDeleted();
      } else {
        setError(result.error || "삭제 실패");
      }
    });
  }

  if (!confirming) {
    return (
      <Button
        size="icon"
        variant="ghost"
        className="size-8 shrink-0 text-muted-foreground hover:text-destructive"
        title="대여 기록 삭제"
        aria-label={`${bookTitle} 대여 기록 삭제`}
        onClick={(e) => {
          e.stopPropagation();
          setConfirming(true);
        }}
      >
        <Trash2 className="size-4" />
      </Button>
    );
  }

  return (
    <div
      className="flex flex-wrap items-center justify-end gap-1.5 rounded-md border border-destructive/40 bg-destructive/5 px-2 py-1"
      onClick={(e) => e.stopPropagation()}
    >
      <span className="text-xs">
        {active ? "대출 중인 기록을 지우면 책이 '대출 가능'으로 바뀌어요. 삭제할까요?" : "이 기록을 삭제할까요?"}
      </span>
      <Button size="sm" variant="destructive" className="h-7" onClick={handleDelete} disabled={isPending}>
        {isPending && <Loader2 className="size-3 mr-1 animate-spin" />}
        삭제
      </Button>
      <Button size="sm" variant="outline" className="h-7" onClick={() => setConfirming(false)} disabled={isPending}>
        취소
      </Button>
      {error && <span className="w-full text-right text-xs text-destructive">{error}</span>}
    </div>
  );
}
