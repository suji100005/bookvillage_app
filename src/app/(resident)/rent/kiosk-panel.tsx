"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import Link from "next/link";
import {
  QrCode,
  ScanBarcode,
  BookOpen,
  CheckCircle2,
  AlertCircle,
  Loader2,
  LogOut,
  ArrowLeft,
  BookUp,
  BookDown,
  Search,
  Camera,
  ArrowRight,
  CalendarPlus,
  Trash2,
  Pencil,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ManualScanInput } from "@/components/manual-scan-input";
import { CameraScan, type CameraScanOutcome } from "@/components/camera-scan";
import { useScannerInput } from "@/hooks/use-scanner-input";
import { isMemberCardCode, normalizeScanInput } from "@/lib/member-card";
import {
  signInByCard,
  signInByMemberId,
  findKioskMembersByName,
  kioskSignOut,
  getKioskNextMember,
} from "@/app/actions/member-cards";
import { getCurrentUser } from "@/app/actions/auth";
import {
  selfCheckout,
  kioskReturn,
  getMyRentalHistory,
  checkMyPreviousRental,
  type MyRentalHistoryItem,
} from "@/app/actions/rentals";
import { kioskExtendRental, kioskDeleteRental } from "@/app/actions/rental-edit";

type Rented = MyRentalHistoryItem;
// 재대여 확인 창: 예전에 빌렸던 책(같은 바코드 또는 제목이 똑같은 책)
type ReRentAsk = {
  code: string;
  title: string;
  rentedAt: string;
  sameBarcode: boolean;
  /** 'overdue'면 연체 확인 창 (연체 책이 있어도 빌릴지) */
  kind?: "rerent" | "overdue";
  overdueCount?: number;
};
type Returned = { title: string; borrower?: string; overdue?: boolean; notRented?: boolean };
type Candidate = { id: string; name: string; group: string };
type NextMember = Candidate & { index: number; total: number };
type Message = { type: "success" | "warning" | "error"; text: string } | null;
type Phase = "loading" | "home" | "login" | "member" | "return" | "bye";


// 2026.12.15 / 짧게: 25.12.15
function formatKDate(iso: string, short = false) {
  const d = new Date(iso);
  const parts = d.toLocaleDateString("sv-SE", { timeZone: "Asia/Seoul" }).split("-");
  const [y, m, day] = parts;
  return `${short ? y.slice(2) : y}.${Number(m)}.${Number(day)}`;
}

function kstToday() {
  return new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Seoul" });
}

// 홈 화면 리더기 모드(학원 데스크):
// [대출] 회원카드 QR 또는 이름 입력 → 책 바코드 찍기 (아래에 아직 반납 안 한 책 전체 표시)
// [반납] 책 바코드를 연속으로 찍기 (누구 책이 반납됐는지 표시)
// 일정 시간 입력이 없으면 처음 화면으로 돌아감
export function KioskPanel({
  logoutSec,
  allowReturn,
  scannerEnabled,
  onSignedOut,
  libraryName,
  logoUrl,
}: {
  /** 처음 화면 로고·도서관 이름 */
  libraryName?: string;
  logoUrl?: string;
  logoutSec: number;
  /** 유치원(학원) 모드: 키오스크 반납 허용 */
  allowReturn: boolean;
  /** 도서 정보/검색 등 오버레이가 열려 있으면 리더기 입력을 받지 않음 */
  scannerEnabled: boolean;
  /** 자동 로그아웃 시 대여 화면 상태 초기화 */
  onSignedOut: () => void;
}) {
  const [phase, setPhase] = useState<Phase>("loading");
  const [memberName, setMemberName] = useState("");
  const [rentals, setRentals] = useState<Rented[]>([]);
  const [justBorrowed, setJustBorrowed] = useState<string[]>([]);
  const [returned, setReturned] = useState<Returned[]>([]);
  const [message, setMessage] = useState<Message>(null);
  const [busy, setBusy] = useState(false);
  const [remaining, setRemaining] = useState(logoutSec);
  const [nameQuery, setNameQuery] = useState("");
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  // 휴대폰·태블릿 카메라로 바코드/QR 찍기 (로그인→대출로 넘어가도 켜진 채 유지)
  const [cameraOn, setCameraOn] = useState(false);
  // 같은 요일 반의 다음 학생 (하루치 대출을 연달아 처리)
  const [nextMember, setNextMember] = useState<NextMember | null>(null);
  const [reRentAsk, setReRentAsk] = useState<ReRentAsk | null>(null);
  // 대여 기록 삭제 모드 (선생님용: 잘못 찍은 기록 지우기). 연장 버튼은 대출 중인 책에 늘 보임
  const [editMode, setEditMode] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const reRentRef = useRef<ReRentAsk | null>(null);
  useEffect(() => {
    reRentRef.current = reRentAsk;
  }, [reRentAsk]);

  const nameInputRef = useRef<HTMLInputElement>(null);
  const busyRef = useRef(false);
  const phaseRef = useRef(phase);
  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);
  const messageTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const byeTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  function showMessage(msg: Message, ms = 3500) {
    if (messageTimer.current) clearTimeout(messageTimer.current);
    setMessage(msg);
    if (msg) messageTimer.current = setTimeout(() => setMessage(null), ms);
  }

  const goHome = useCallback(() => {
    setEditMode(false);
    setConfirmDeleteId(null);
    setCameraOn(false);
    setNextMember(null);
    setReRentAsk(null);
    setPhase("home");
    setMemberName("");
    setRentals([]);
    setJustBorrowed([]);
    setReturned([]);
    setNameQuery("");
    setCandidates([]);
    setMessage(null);
  }, []);

  async function enterMember(name: string) {
    if (byeTimer.current) clearTimeout(byeTimer.current);
    setMemberName(name);
    setEditMode(false);
    setConfirmDeleteId(null);
    setJustBorrowed([]);
    setCandidates([]);
    setNameQuery("");
    setReRentAsk(null);
    setRemaining(logoutSec);
    setPhase("member");
    showMessage(null);
    setNextMember(null);
    const [list, next] = await Promise.all([getMyRentalHistory(), getKioskNextMember()]);
    setRentals(list);
    setNextMember(next);
  }

  // 도서 목록 등 다른 화면에서 돌아온 경우 로그인 상태 이어가기
  useEffect(() => {
    getCurrentUser().then(async (u) => {
      if (u && u.role === "resident") {
        setMemberName(u.name);
        setPhase("member");
        const [list, next] = await Promise.all([getMyRentalHistory(), getKioskNextMember()]);
        setRentals(list);
        setNextMember(next);
        return;
      }
      setPhase("home");
    });
  }, []);

  // 대출 끝: 완료 안내 페이지 없이 바로 다음 학생 이름 입력 화면으로 (선생님이 연달아 대출 처리)
  const finish = useCallback(async () => {
    const borrowedCount = justBorrowed.length;
    const who = memberName;
    await kioskSignOut();
    onSignedOut();
    setEditMode(false);
    setConfirmDeleteId(null);
    if (byeTimer.current) clearTimeout(byeTimer.current);
    setMemberName("");
    setRentals([]);
    setJustBorrowed([]);
    setNextMember(null);
    setReRentAsk(null);
    setNameQuery("");
    setCandidates([]);
    setRemaining(logoutSec);
    setPhase("login");
    if (borrowedCount > 0) {
      showMessage({ type: "success", text: `${who} ${borrowedCount}권 대출 완료! 다음 학생 이름을 입력하세요` }, 6000);
    } else {
      showMessage(null);
    }
  }, [justBorrowed.length, memberName, onSignedOut, logoutSec]);

  // 이름 입력 화면이 열리면 바로 입력할 수 있게 커서를 둠 (QR을 찍어도 입력창에서 카드로 인식)
  useEffect(() => {
    if (phase === "login") nameInputRef.current?.focus();
  }, [phase]);

  // 자동 종료 카운트다운 (대출 로그인 / 대출 / 반납 화면)
  useEffect(() => {
    if (phase !== "member" && phase !== "login" && phase !== "return") return;
    if (remaining <= 0) {
      if (phase === "member") finish();
      else goHome();
      return;
    }
    const t = setTimeout(() => setRemaining((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [phase, remaining, finish, goHome]);

  // 화면 터치·입력 시 시간 연장
  useEffect(() => {
    if (phase !== "member" && phase !== "login" && phase !== "return") return;
    const reset = () => setRemaining(logoutSec);
    window.addEventListener("pointerdown", reset);
    window.addEventListener("keydown", reset);
    return () => {
      window.removeEventListener("pointerdown", reset);
      window.removeEventListener("keydown", reset);
    };
  }, [phase, logoutSec]);

  async function run<T>(fn: () => Promise<T>): Promise<T | undefined> {
    if (busyRef.current) return undefined;
    busyRef.current = true;
    setBusy(true);
    try {
      return await fn();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  // 각 처리 함수는 화면 안내(showMessage)와 함께, 카메라 화면에 보여줄 결과(Outcome)도 돌려줌
  async function loginWithCard(code: string): Promise<CameraScanOutcome> {
    const result = await signInByCard(code);
    if (!result.success) {
      const text = result.error ?? "로그인에 실패했습니다.";
      showMessage({ type: "error", text });
      return { tone: "error", message: text };
    }
    const name = result.data?.name ?? "";
    await enterMember(name);
    return { tone: "ok", title: name, message: "이제 빌릴 책의 바코드를 찍어주세요" };
  }

  async function doReturn(code: string): Promise<CameraScanOutcome> {
    const ret = await kioskReturn(code);
    if (!ret.success || !ret.data) {
      const text = ret.error ?? "반납에 실패했습니다.";
      showMessage({ type: "error", text });
      return { tone: "error", message: text };
    }
    const d = ret.data;
    if (d.status === "not_rented") {
      setReturned((prev) => [{ title: d.book_title, notRented: true }, ...prev]);
      showMessage({ type: "error", text: `「${d.book_title}」은(는) 대출 중인 책이 아니에요` });
      return { tone: "info", title: d.book_title, message: "대출 중인 책이 아니에요" };
    }
    setReturned((prev) => [{ title: d.book_title, borrower: d.borrower_name, overdue: d.overdue }, ...prev]);
    showMessage({ type: "success", text: `「${d.book_title}」 반납 완료!` });
    return {
      tone: "ok",
      title: d.book_title,
      message: `${d.borrower_name ?? ""} 반납 완료${d.overdue ? " (연체였어요)" : ""}`,
    };
  }

  async function doCheckout(code: string): Promise<CameraScanOutcome> {
    if (reRentRef.current) {
      return { tone: "info", message: "먼저 화면의 질문에 답해주세요" };
    }
    const already = rentals.find((r) => r.barcode === code && !r.returned_at);
    if (already) {
      showMessage({ type: "success", text: "이미 빌린 책이에요" });
      return { tone: "info", title: already.title, message: "이미 빌린 책이에요" };
    }
    // 중복 대여 방지: 예전에 빌린 책(같은 바코드 또는 제목이 똑같은 책)이면 먼저 물어봄
    const prev = await checkMyPreviousRental(code);
    if (prev) {
      setReRentAsk({ code, title: prev.title, rentedAt: prev.rented_at, sameBarcode: prev.same_barcode });
      showMessage(null);
      return { tone: "info", title: prev.title, message: `${formatKDate(prev.rented_at)}에 빌렸던 책이에요. 화면에서 확인해주세요` };
    }
    return reallyCheckout(code);
  }

  async function reallyCheckout(code: string, allowOverdue = false): Promise<CameraScanOutcome> {
    const result = await selfCheckout(code, allowOverdue);
    if (!result.success && result.needsOverdueConfirm) {
      // 연체 책이 있어도 막지 않고 먼저 물어봄
      setReRentAsk({
        code,
        title: "",
        rentedAt: "",
        sameBarcode: true,
        kind: "overdue",
        overdueCount: result.needsOverdueConfirm.overdueCount,
      });
      showMessage(null);
      return { tone: "info", message: `연체 책이 ${result.needsOverdueConfirm.overdueCount}권 있어요. 화면에서 확인해주세요` };
    }
    if (result.success && result.data) {
      setJustBorrowed((prev) => [...prev, code]);
      setRentals(await getMyRentalHistory());
      showMessage({ type: "success", text: `「${result.data.book_title}」 대출 완료!` });
      return { tone: "ok", title: result.data.book_title, message: "대출 완료!" };
    }
    const text = result.error ?? "대출에 실패했습니다.";
    showMessage({ type: "error", text });
    return { tone: "error", message: text };
  }

  function answerReRent(yes: boolean) {
    const ask = reRentAsk;
    setReRentAsk(null);
    reRentRef.current = null;
    setRemaining(logoutSec);
    if (!ask) return;
    if (!yes) {
      showMessage({
        type: "warning",
        text: ask.kind === "overdue" ? "책을 빌리지 않았어요" : `「${ask.title}」은(는) 빌리지 않았어요`,
      });
      return;
    }
    run(() => reallyCheckout(ask.code, ask.kind === "overdue"));
  }

  function extendRow(b: Rented) {
    run(async () => {
      const res = await kioskExtendRental(b.id);
      if (!res.success || !res.data) {
        showMessage({ type: "error", text: res.error ?? "연장에 실패했어요" });
        return;
      }
      setRentals(await getMyRentalHistory());
      showMessage({ type: "success", text: `「${b.title}」 반납일을 ${formatKDate(res.data.due_date)}로 연장했어요` });
    });
  }

  function deleteRow(b: Rented) {
    run(async () => {
      const res = await kioskDeleteRental(b.id);
      setConfirmDeleteId(null);
      if (!res.success) {
        showMessage({ type: "error", text: res.error ?? "삭제에 실패했어요" });
        return;
      }
      setJustBorrowed((prev) => prev.filter((c) => c !== b.barcode));
      setRentals(await getMyRentalHistory());
      showMessage({ type: "success", text: `「${b.title}」 대여 기록을 삭제했어요` });
    });
  }

  // 바코드 하나 처리: 화면마다 다르게 (리더기·직접 입력·카메라 공통)
  async function processCode(code: string): Promise<CameraScanOutcome> {
    const p = phaseRef.current;
    if (isMemberCardCode(code)) {
      // 처음·로그인·대출 화면에서 카드가 찍히면 그 회원으로 대출 시작 (반납 화면에서는 안내)
      if (p === "return") {
        showMessage({ type: "error", text: "반납은 책 바코드만 찍으면 돼요" });
        return { tone: "error", message: "반납은 책 바코드만 찍으면 돼요" };
      }
      return loginWithCard(code);
    }
    if (p === "return") {
      setRemaining(logoutSec);
      return doReturn(code);
    }
    if (p === "member") {
      setRemaining(logoutSec);
      return doCheckout(code);
    }
    if (p === "home" && allowReturn) {
      // 처음 화면에서 책을 바로 찍으면 반납으로
      setReturned([]);
      setRemaining(logoutSec);
      setPhase("return");
      return doReturn(code);
    }
    const text = "먼저 회원카드를 찍거나 이름을 입력해주세요";
    showMessage({ type: "error", text });
    return { tone: "error", message: text };
  }

  function handleScan(raw: string) {
    const code = normalizeScanInput(raw);
    if (!code) return;
    run(() => processCode(code));
  }

  async function handleCameraScan(raw: string): Promise<CameraScanOutcome> {
    const code = normalizeScanInput(raw);
    if (!code) return { tone: "error", message: "바코드를 읽지 못했어요" };
    setRemaining(logoutSec);
    const r = await run(() => processCode(code));
    return r ?? { tone: "info", message: "처리 중이에요. 잠시 후 다시 찍어주세요" };
  }

  useScannerInput(handleScan, scannerEnabled && !reRentAsk);

  // 이름 입력창: 리더기로 QR이 찍혀 들어오면 카드 로그인으로 처리
  function submitName() {
    const v = nameQuery.trim();
    if (!v) return;
    const asCode = normalizeScanInput(v);
    if (isMemberCardCode(asCode)) {
      setNameQuery("");
      run(() => loginWithCard(asCode));
      return;
    }
    run(async () => {
      const res = await findKioskMembersByName(v);
      if (!res.success || !res.data) {
        setCandidates([]);
        showMessage({ type: "error", text: res.error ?? "찾을 수 없어요" });
        return;
      }
      if (res.data.length === 1) {
        const r = await signInByMemberId(res.data[0].id);
        if (!r.success) {
          showMessage({ type: "error", text: r.error ?? "로그인에 실패했습니다." });
          return;
        }
        await enterMember(r.data?.name ?? res.data[0].name);
        return;
      }
      setCandidates(res.data);
    });
  }

  // 다음 학생으로 바로 넘어가기: 지금 학생 로그아웃 → 다음 학생 대출 화면
  async function goNext() {
    const next = nextMember;
    if (!next) return;
    const borrowedCount = justBorrowed.length;
    const who = memberName;
    await kioskSignOut();
    onSignedOut();
    const r = await signInByMemberId(next.id);
    if (!r.success) {
      setNextMember(null);
      setMemberName("");
      setRentals([]);
      setJustBorrowed([]);
      setPhase("login");
      showMessage({ type: "error", text: r.error ?? `${next.name} 로그인에 실패했어요. 이름을 입력해주세요` });
      return;
    }
    await enterMember(r.data?.name ?? next.name);
    showMessage(
      { type: "success", text: `${who} ${borrowedCount > 0 ? `${borrowedCount}권 대출 완료` : "대출 없이 넘어감"} → ${next.name} 차례예요` },
      5000
    );
  }

  function pickCandidate(c: Candidate) {
    run(async () => {
      const r = await signInByMemberId(c.id);
      if (!r.success) {
        showMessage({ type: "error", text: r.error ?? "로그인에 실패했습니다." });
        return;
      }
      await enterMember(r.data?.name ?? c.name);
    });
  }

  const countdown = (
    <p className="text-[clamp(0.85rem,1.8vw,1rem)] text-muted-foreground tabular-nums">
      {remaining}초 동안 아무것도 안 하면 처음 화면으로 돌아가요
    </p>
  );
  const backButton = (
    <button
      onClick={goHome}
      className="absolute top-5 left-5 flex items-center gap-1.5 rounded-full bg-card px-4 py-2.5 text-[clamp(1rem,2vw,1.15rem)] font-semibold text-foreground ring-1 ring-border hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <ArrowLeft className="size-5" />
      처음으로
    </button>
  );

  const messageArea = (
    <div className="min-h-[clamp(3.5rem,8vh,5rem)] w-full max-w-2xl flex items-center justify-center" aria-live="polite">
      {busy ? (
        <Loader2 className="size-[clamp(2.5rem,6vw,3.5rem)] animate-spin text-primary" />
      ) : message ? (
        <div
          className={`w-full flex items-center gap-3 rounded-[1.25rem] px-6 py-4 text-[clamp(1.1rem,2.8vw,1.5rem)] font-bold ${
            message.type === "success"
              ? "bg-primary text-primary-foreground"
              : message.type === "warning"
                ? "bg-amber-100 text-amber-950 ring-2 ring-amber-400"
                : "bg-destructive/10 text-destructive ring-1 ring-destructive/30"
          }`}
        >
          {message.type === "success" ? (
            <CheckCircle2 className="size-[clamp(1.4rem,3.5vw,2rem)] shrink-0" />
          ) : (
            <AlertCircle className="size-[clamp(1.4rem,3.5vw,2rem)] shrink-0" />
          )}
          <span>{message.text}</span>
        </div>
      ) : null}
    </div>
  );

  // 휴대폰·태블릿: 카메라로 찍기 (리더기가 없을 때)
  const cameraBlock = cameraOn ? (
    <div className="w-full">
      <CameraScan qr onScan={handleCameraScan} onClose={() => setCameraOn(false)} />
    </div>
  ) : (
    <Button
      variant="outline"
      size="lg"
      className="w-full h-14 rounded-[1.25rem] text-[clamp(1.05rem,2.6vw,1.3rem)] font-semibold bg-card"
      onClick={() => setCameraOn(true)}
    >
      <Camera className="size-6 mr-2" />
      카메라로 찍기
    </Button>
  );

  // 대출 화면 (로그인 후): 책 바코드 안내 + 아직 반납 안 한 책 전체 (도서관 대출 카드처럼)
  if (phase === "member") {
    const today = kstToday();
    const activeCount = rentals.filter((r) => !r.returned_at).length;
    return (
      <div className="flex-1 flex flex-col gap-[2.2vh] w-full max-w-2xl mx-auto py-[1vh]">
        {reRentAsk && (
          <div className="fixed inset-0 z-[170] bg-black/50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
            <div className="w-full max-w-lg rounded-[1.5rem] bg-background p-6 space-y-5 shadow-xl">
              <div className="flex items-start gap-3">
                <AlertCircle className="size-8 shrink-0 text-amber-500" />
                {reRentAsk.kind === "overdue" ? (
                <div className="space-y-2">
                  <p className="text-[clamp(1.2rem,3vw,1.55rem)] font-bold leading-snug break-keep">
                    반납하지 않은 연체 책이 {reRentAsk.overdueCount}권 있어요.
                  </p>
                  <p className="text-[clamp(1.05rem,2.6vw,1.3rem)] text-muted-foreground">그래도 빌릴까요?</p>
                </div>
                ) : (
                <div className="space-y-2">
                  <p className="text-[clamp(1.2rem,3vw,1.55rem)] font-bold leading-snug break-keep">
                    {formatKDate(reRentAsk.rentedAt)}에 빌렸던
                    <br />
                    <span className="font-en">「{reRentAsk.title}」</span>이에요.
                  </p>
                  {!reRentAsk.sameBarcode && (
                    <p className="text-sm text-muted-foreground">바코드는 다르지만 제목이 똑같은 책이에요.</p>
                  )}
                  <p className="text-[clamp(1.05rem,2.6vw,1.3rem)] text-muted-foreground">다시 빌릴까요?</p>
                </div>
                )}
              </div>
              <div className="flex gap-3">
                <Button
                  variant="outline"
                  className="flex-1 h-14 rounded-[1rem] text-[clamp(1.05rem,2.6vw,1.3rem)]"
                  onClick={() => answerReRent(false)}
                  autoFocus
                >
                  아니요
                </Button>
                <Button
                  className="flex-1 h-14 rounded-[1rem] text-[clamp(1.05rem,2.6vw,1.3rem)] font-bold"
                  onClick={() => answerReRent(true)}
                >
                  {reRentAsk.kind === "overdue" ? "그래도 빌리기" : "다시 빌리기"}
                </Button>
              </div>
            </div>
          </div>
        )}
        <div className="flex items-center gap-[clamp(1rem,3vw,1.6rem)] rounded-[1.75rem] bg-primary px-[clamp(1.25rem,4vw,2.25rem)] py-[clamp(1.25rem,3.5vh,2rem)] text-primary-foreground">
          <ScanBarcode className="size-[clamp(3.5rem,10vw,5.5rem)] shrink-0 opacity-90" strokeWidth={1.6} />
          <div className="min-w-0">
            <p className="text-[clamp(1.05rem,2.6vw,1.4rem)] opacity-85">{memberName} 안녕하세요!</p>
            <p className="text-[clamp(1.6rem,4.6vw,2.6rem)] font-bold leading-tight break-keep">빌릴 책의 바코드를 찍어주세요</p>
          </div>
        </div>

        {messageArea}

        {cameraBlock}

        <section className="rounded-[1.25rem] bg-card ring-1 ring-border overflow-hidden">
          <div className="flex items-baseline justify-between gap-3 px-4 py-2.5 border-b border-border">
            <h2 className="text-[clamp(1rem,2.2vw,1.2rem)] font-bold">대여 기록</h2>
            <div className="flex items-center gap-3">
              <span className="text-sm text-muted-foreground tabular-nums">
                대출 중 <b className="text-primary">{activeCount}</b>권 · 전체 {rentals.length}권
              </span>
              {allowReturn && rentals.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setEditMode((v) => !v);
                    setConfirmDeleteId(null);
                  }}
                  className={`flex items-center gap-1 rounded-full px-3 py-1 text-sm font-semibold ring-1 ${
                    editMode ? "bg-primary text-primary-foreground ring-primary" : "bg-card text-foreground ring-border hover:bg-accent"
                  }`}
                >
                  <Pencil className="size-3.5" />
                  {editMode ? "삭제 끝" : "기록 삭제"}
                </button>
              )}
            </div>
          </div>
          {editMode && (
            <p className="px-4 py-2 text-sm text-muted-foreground bg-accent/50 border-b border-border">
              삭제: 잘못 찍은 기록을 지워요
            </p>
          )}
          {rentals.length === 0 ? (
            <p className="px-4 py-6 text-center text-[clamp(0.95rem,2vw,1.1rem)] text-muted-foreground">
              아직 빌린 책이 없어요. 첫 책을 찍어볼까요?
            </p>
          ) : (
            <ul className="max-h-[46vh] overflow-y-auto divide-y divide-border">
              {rentals.map((b, i) => {
                const active = !b.returned_at;
                const overdue = active && b.due_date < today;
                const isNew = active && justBorrowed.includes(b.barcode);
                return (
                  <li
                    key={b.id || `${b.barcode}-${b.rented_at}-${i}`}
                    className={`flex items-center gap-3 px-4 py-1.5 ${active ? "" : "text-muted-foreground"}`}
                  >
                    <span
                      className={`h-5 w-1 shrink-0 rounded-full ${
                        overdue ? "bg-destructive" : isNew ? "bg-[#9dc183]" : active ? "bg-primary" : "bg-border"
                      }`}
                      aria-hidden
                    />
                    <p className={`font-en flex-1 min-w-0 truncate text-[clamp(0.95rem,2vw,1.1rem)] leading-snug ${active ? "font-semibold" : ""}`}>
                      {b.title}
                    </p>
                    {active && (
                      <span
                        className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-bold ${
                          overdue ? "bg-destructive/10 text-destructive" : isNew ? "bg-[#9dc183]/25 text-primary" : "bg-primary/10 text-primary"
                        }`}
                      >
                        {overdue ? "연체" : isNew ? "방금" : "대출 중"}
                      </span>
                    )}
                    {allowReturn && active ? (
                      <span className="shrink-0 w-[5.5rem] text-right text-sm tabular-nums">~{formatKDate(b.due_date, true)} 반납</span>
                    ) : (
                      <span className="shrink-0 w-[5.5rem] text-right text-sm tabular-nums">{formatKDate(b.rented_at, true)} 대여</span>
                    )}
                    {allowReturn && confirmDeleteId !== b.id && (active || editMode) && (
                      <span className="shrink-0 flex items-center gap-1.5">
                        {active && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => extendRow(b)}
                            className="flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-1 text-sm font-semibold text-primary hover:bg-primary/20 disabled:opacity-50"
                          >
                            <CalendarPlus className="size-4" />
                            연장
                          </button>
                        )}
                        {editMode && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setConfirmDeleteId(b.id)}
                          aria-label={`${b.title} 대여 기록 삭제`}
                          className="flex items-center gap-1 rounded-full bg-destructive/10 px-2.5 py-1 text-sm font-semibold text-destructive hover:bg-destructive/20 disabled:opacity-50"
                        >
                          <Trash2 className="size-4" />
                          삭제
                        </button>
                        )}
                      </span>
                    )}
                    {editMode && confirmDeleteId === b.id && (
                      <span className="shrink-0 flex items-center gap-1.5 rounded-full bg-destructive/5 pl-3 pr-1 py-0.5 ring-1 ring-destructive/40">
                        <span className="text-sm">{active ? "삭제하면 책이 대출 가능으로 바뀌어요" : "삭제할까요?"}</span>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => deleteRow(b)}
                          className="rounded-full bg-destructive px-3 py-1 text-sm font-bold text-white disabled:opacity-50"
                        >
                          삭제
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="rounded-full px-2.5 py-1 text-sm font-semibold ring-1 ring-border bg-card"
                        >
                          취소
                        </button>
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {nextMember && (
          <Button
            size="lg"
            variant="outline"
            className="w-full h-auto min-h-[clamp(3.5rem,8vh,5rem)] py-3 rounded-[1.25rem] bg-card border-2 border-primary text-primary hover:bg-accent flex-wrap gap-x-3 gap-y-1"
            onClick={() => run(goNext)}
            disabled={busy}
          >
            <span className="text-[clamp(1.2rem,3.2vw,1.6rem)] font-bold">{nextMember.name}(으)로 넘어가기</span>
            <span className="text-[clamp(0.9rem,2vw,1.05rem)] font-medium text-muted-foreground">
              {nextMember.group} · {nextMember.index}/{nextMember.total}
            </span>
            <ArrowRight className="size-[clamp(1.3rem,3.2vw,1.8rem)]" />
          </Button>
        )}
        <Button
          size="lg"
          variant={nextMember ? "secondary" : "default"}
          className="w-full h-[clamp(3.5rem,8vh,5rem)] text-[clamp(1.2rem,3.2vw,1.6rem)] font-bold rounded-[1.25rem]"
          onClick={() => run(finish)}
        >
          <LogOut className="size-[clamp(1.3rem,3.2vw,1.8rem)] mr-2" />
          다 빌렸어요
        </Button>
        <div className="flex flex-col items-center gap-2">
          {countdown}
          <ManualScanInput onSubmit={handleScan} placeholder="책 바코드 직접 입력" />
        </div>
      </div>
    );
  }

  // 그 외 화면은 헤더·하단 메뉴 없이 전체 화면 (크림 종이 바탕)
  return (
    <div className="fixed inset-0 z-[140] bg-background flex flex-col items-center justify-center-safe gap-[3vh] px-6 py-20 h-dvh overflow-y-auto">
      {phase === "loading" && <Loader2 className="size-10 animate-spin text-muted-foreground" />}

      {phase === "home" && (
        <>
          <div className="absolute top-5 left-6 flex items-center gap-3">
            <img src={logoUrl || "/logo.png"} alt="English Bud" className="h-[clamp(2.75rem,6vw,3.75rem)] w-auto object-contain" />
            {libraryName && (
              <p className="border-l border-border pl-3 text-[clamp(0.95rem,1.8vw,1.1rem)] font-semibold text-muted-foreground leading-tight">
                {libraryName}
              </p>
            )}
          </div>

          <h1 className="text-[clamp(2rem,5.5vw,3.25rem)] font-bold tracking-tight text-center">오늘은 무엇을 할까요?</h1>

          <div className={`grid w-full max-w-4xl gap-[clamp(0.8rem,2vw,1.4rem)] ${allowReturn ? "grid-cols-2" : "grid-cols-1"}`}>
            <button
              onClick={() => {
                setRemaining(logoutSec);
                setPhase("login");
                showMessage(null);
              }}
              className="group flex flex-col items-start justify-between gap-[5vh] rounded-[2rem] bg-primary p-[clamp(1.5rem,4vw,2.5rem)] text-left text-primary-foreground transition-transform active:scale-[0.98] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-ring/40"
            >
              <BookUp className="size-[clamp(3.5rem,9vw,5.5rem)]" strokeWidth={1.6} />
              <span className="flex flex-col gap-1">
                <span className="text-[clamp(2.6rem,7vw,4.5rem)] font-bold leading-none">대출</span>
                <span className="font-en text-[clamp(1.1rem,2.6vw,1.5rem)] font-medium opacity-75">Borrow</span>
                <span className="mt-2 text-[clamp(1rem,2.2vw,1.25rem)] opacity-90">카드 찍고 책 빌리기</span>
              </span>
            </button>
            {allowReturn && (
              <button
                onClick={() => {
                  setReturned([]);
                  setRemaining(logoutSec);
                  setPhase("return");
                  showMessage(null);
                }}
                className="group flex flex-col items-start justify-between gap-[5vh] rounded-[2rem] bg-accent p-[clamp(1.5rem,4vw,2.5rem)] text-left text-accent-foreground ring-1 ring-primary/15 transition-transform active:scale-[0.98] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-ring/40"
              >
                <BookDown className="size-[clamp(3.5rem,9vw,5.5rem)]" strokeWidth={1.6} />
                <span className="flex flex-col gap-1">
                  <span className="text-[clamp(2.6rem,7vw,4.5rem)] font-bold leading-none">반납</span>
                  <span className="font-en text-[clamp(1.1rem,2.6vw,1.5rem)] font-medium opacity-70">Return</span>
                  <span className="mt-2 text-[clamp(1rem,2.2vw,1.25rem)] opacity-90">책 바코드만 찍으면 끝</span>
                </span>
              </button>
            )}
          </div>
          <p className="text-[clamp(0.95rem,2vw,1.15rem)] text-muted-foreground">회원카드나 책을 바로 찍어도 돼요</p>
          {messageArea}
        </>
      )}

      {phase === "login" && (
        <>
          {backButton}
          <div className="flex flex-col items-center gap-[2.5vh] w-full max-w-lg">
            <div className="rounded-[1.75rem] bg-card p-[clamp(1rem,3vw,1.75rem)] ring-1 ring-border">
              <QrCode className="size-[clamp(4.5rem,13vw,7.5rem)] text-primary" strokeWidth={1.5} />
            </div>
            <div className="text-center space-y-1">
              <h1 className="text-[clamp(1.9rem,5vw,3rem)] font-bold tracking-tight">회원카드를 찍어주세요</h1>
              <p className="text-[clamp(1.05rem,2.6vw,1.4rem)] text-muted-foreground">카드가 없으면 이름을 입력해요</p>
            </div>
            <div className="w-full flex gap-2 rounded-[1.4rem] bg-card p-2 ring-1 ring-border focus-within:ring-2 focus-within:ring-ring">
              <Input
                ref={nameInputRef}
                value={nameQuery}
                onChange={(e) => {
                  setNameQuery(e.target.value);
                  setCandidates([]);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.nativeEvent.isComposing) submitName();
                }}
                aria-label="이름"
                placeholder="이름 (예: 김하늘)"
                className="h-16 border-0 bg-transparent text-2xl md:text-2xl shadow-none focus-visible:ring-0"
              />
              <Button className="h-16 px-7 rounded-[1rem] text-xl" onClick={submitName} disabled={!nameQuery.trim() || busy}>
                <Search className="size-6 mr-1" />
                찾기
              </Button>
            </div>
            {cameraBlock}
            {candidates.length > 0 && (
              <div className="w-full space-y-2">
                <p className="text-center text-muted-foreground">같은 이름이 있어요. 내 반을 골라주세요</p>
                {candidates.map((c) => (
                  <button
                    key={c.id}
                    onClick={() => pickCandidate(c)}
                    className="w-full flex items-center justify-between rounded-[1.25rem] bg-card px-6 py-4 text-xl font-semibold ring-1 ring-border hover:ring-2 hover:ring-primary active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span>{c.name}</span>
                    <span className="rounded-full bg-accent px-3 py-1 text-base text-accent-foreground">{c.group}</span>
                  </button>
                ))}
              </div>
            )}
            {messageArea}
            {countdown}
          </div>
        </>
      )}

      {phase === "return" && (
        <>
          {backButton}
          <div className="flex flex-col items-center gap-[2.5vh] w-full max-w-2xl">
            <div className="rounded-[1.75rem] bg-accent p-[clamp(1rem,3vw,1.75rem)]">
              <BookDown className="size-[clamp(4.5rem,13vw,7.5rem)] text-primary" strokeWidth={1.5} />
            </div>
            <div className="text-center space-y-1">
              <h1 className="text-[clamp(1.9rem,5vw,3rem)] font-bold tracking-tight">반납할 책을 찍어주세요</h1>
              <p className="text-[clamp(1.05rem,2.6vw,1.4rem)] text-muted-foreground">여러 권이면 한 권씩 차례로 찍어요</p>
            </div>
            {messageArea}
            {cameraBlock}
            {returned.length > 0 && (
              <section className="w-full rounded-[1.75rem] bg-card ring-1 ring-border overflow-hidden">
                <div className="flex items-baseline justify-between px-6 pt-5 pb-3 border-b border-dashed border-border">
                  <h2 className="text-[clamp(1.1rem,2.4vw,1.35rem)] font-bold">방금 반납한 책</h2>
                  <span className="font-en text-lg font-semibold text-primary tabular-nums">
                    {returned.filter((r) => !r.notRented).length}권
                  </span>
                </div>
                <ul className="divide-y divide-dashed divide-border">
                  {returned.map((r, i) => (
                    <li key={i} className={`flex items-center gap-4 px-6 py-3.5 ${r.notRented ? "opacity-60" : ""}`}>
                      {r.notRented ? (
                        <AlertCircle className="size-6 text-muted-foreground shrink-0" />
                      ) : (
                        <CheckCircle2 className="size-6 text-primary shrink-0" />
                      )}
                      <div className="flex-1 min-w-0">
                        <p className="font-en truncate text-[clamp(1.05rem,2.4vw,1.3rem)] font-semibold">{r.title}</p>
                        <p className="text-sm text-muted-foreground">
                          {r.notRented ? "대출 중인 책이 아니에요" : `${r.borrower ?? ""} 학생이 빌린 책`}
                        </p>
                      </div>
                      {r.overdue && (
                        <span className="shrink-0 rounded-full bg-destructive/10 px-3 py-1 text-sm font-bold text-destructive">연체였어요</span>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <Button
              size="lg"
              className="w-full h-[clamp(3.5rem,8vh,5rem)] text-[clamp(1.2rem,3.2vw,1.6rem)] font-bold rounded-[1.25rem]"
              onClick={goHome}
            >
              다 반납했어요
            </Button>
            {countdown}
            <ManualScanInput onSubmit={handleScan} placeholder="책 바코드 직접 입력" />
          </div>
        </>
      )}

      {phase === "bye" && (
        <div className="flex flex-col items-center gap-[3vh] text-center">
          <p className="text-[clamp(2rem,5.5vw,3.25rem)] font-bold tracking-tight">{justBorrowed.length}권 빌렸어요!</p>
          {rentals[rentals.length - 1] && (
            <div className="kiosk-stamp-in">
              <DueStamp date={rentals.filter((r) => justBorrowed.includes(r.barcode)).map((r) => r.due_date).sort()[0] ?? rentals[0].due_date} large />
            </div>
          )}
          <p className="text-[clamp(1.15rem,3vw,1.6rem)] text-muted-foreground">이 날까지 꼭 돌려주세요. 즐겁게 읽어요!</p>
        </div>
      )}

      <Link href="/admin/login" className="absolute bottom-3 right-4 text-xs text-muted-foreground/50 hover:text-muted-foreground">
        관리자
      </Link>
    </div>
  );
}

// 도서관 반납일 도장: 대출 카드에 찍는 고무도장처럼 살짝 기울어진 잉크 테두리
function DueStamp({ date, overdue = false, large = false }: { date: string; overdue?: boolean; large?: boolean }) {
  const d = new Date(date);
  const md = d.toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric" }).replace(/\.\s?/g, ".").replace(/\.$/, "");
  const wd = d.toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul", weekday: "short" });
  const color = overdue ? "text-destructive border-destructive" : "text-primary border-primary";
  return (
    <span
      className={`shrink-0 inline-flex flex-col items-center rounded-lg border-[2.5px] ${color} ${
        large ? "-rotate-6 px-8 py-4" : "-rotate-3 px-3 py-1"
      }`}
      style={{ boxShadow: "inset 0 0 0 2px var(--card)", outline: "1.5px solid currentColor", outlineOffset: "2px" }}
      aria-label={`${overdue ? "연체, 반납일 " : "반납일 "}${md} ${wd}`}
    >
      <span className={`font-semibold leading-none ${large ? "text-xl mb-1" : "text-[0.7rem]"}`}>{overdue ? "연체" : "반납일"}</span>
      <span className={`font-en font-bold leading-none tabular-nums ${large ? "text-[clamp(3.5rem,11vw,6rem)]" : "text-[clamp(1.15rem,2.5vw,1.4rem)]"}`}>
        {md}
      </span>
      <span className={`leading-none ${large ? "text-xl mt-1" : "text-[0.7rem] mt-0.5"}`}>({wd})</span>
    </span>
  );
}
