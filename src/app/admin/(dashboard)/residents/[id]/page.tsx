"use client";

import { useState, useEffect, useTransition } from "react";
import { ClassPicker } from "@/components/class-picker";
import { getCardMembers } from "@/app/actions/member-cards";
import { useRouter, useParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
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
import {
  ChevronLeft,
  User,
  Phone,
  Home,
  Calendar,
  Loader2,
  BookOpen,
  AlertTriangle,
  Candy,
  Plus,
  Minus,
  KeyRound,
  QrCode,
  Printer,
  RefreshCw,
  Pencil,
  StickyNote,
  Trash2,
  UserX,
} from "lucide-react";
import { DeleteRentalButton } from "@/components/delete-rental-button";
import { deleteResident, getResidentDeleteInfo, type ResidentDeleteInfo } from "@/app/actions/admin-delete";
import { Input } from "@/components/ui/input";
import { getResidentDetail } from "@/app/actions/rentals";
import { adminResetResidentPin } from "@/app/actions/auth";
import { reissueMemberCard, updateCardMemberInfo } from "@/app/actions/member-cards";
import { isMemberCardCode } from "@/lib/member-card";
import { QrCodeSvg } from "@/components/qr-code";
import { getUserJellyHistory, adminGiveJelly, adminDeductJelly } from "@/app/actions/jelly";
import { getStudentRentalHistory, type StudentReadingReport, type RentalHistoryStatus } from "@/app/actions/rental-history";
import { ClipboardCopy, Check, BarChart3 } from "lucide-react";

const HISTORY_STATUS_LABEL: Record<RentalHistoryStatus, string> = {
  renting: "대여중",
  overdue: "연체",
  returned: "반납완료",
  returned_late: "지연반납",
};
const HISTORY_STATUS_CLASS: Record<RentalHistoryStatus, string> = {
  renting: "bg-blue-100 text-blue-700 border-blue-200",
  overdue: "bg-red-100 text-red-700 border-red-200",
  returned: "bg-emerald-100 text-emerald-700 border-emerald-200",
  returned_late: "bg-amber-100 text-amber-700 border-amber-200",
};

function fmtAr(level: number | null): string {
  return level == null ? "-" : Number(level).toFixed(1);
}

// 학부모 상담용 텍스트
function buildCounselText(name: string, group: string, r: StudentReadingReport): string {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Seoul" });
  const lines: string[] = [];
  lines.push(`[${name} 학생 독서 리포트] (${today} 기준)`);
  if (group) lines.push(`반/소속: ${group}`);
  lines.push("");
  lines.push(`■ 총 대여 권수: ${r.summary.total}권 (반납 완료 ${r.summary.returned}권, 현재 대여중 ${r.summary.renting}권)`);
  if (r.firstRentedDate) lines.push(`■ 대여 기간: ${r.firstRentedDate} ~ ${r.lastRentedDate}`);
  if (r.summary.returned > 0) lines.push(`■ 평균 대여 기간: ${r.summary.avgDays}일`);
  if (r.avgArLevel != null) lines.push(`■ 평균 AR 레벨: ${r.avgArLevel.toFixed(1)}${r.topArRange ? ` (주로 읽은 구간: AR ${r.topArRange})` : ""}`);
  if (r.arDistribution.length > 0) {
    lines.push(`■ AR 레벨 분포: ${r.arDistribution.map((d) => `${d.label} ${d.count}권`).join(", ")}`);
  }
  if (r.recentBooks.length > 0) {
    lines.push("");
    lines.push("■ 최근 대여 도서");
    r.recentBooks.forEach((b, i) => {
      lines.push(`${i + 1}. ${b.title}${b.ar_level != null ? ` (AR ${fmtAr(b.ar_level)})` : ""} - ${b.rented_date}`);
    });
  }
  return lines.join("\n");
}

type ResidentData = NonNullable<Awaited<ReturnType<typeof getResidentDetail>>>;

export default function AdminResidentDetailPage() {
  const router = useRouter();
  const params = useParams();
  const userId = params.id as string;

  const [data, setData] = useState<ResidentData | null>(null);
  const [isLoading, startTransition] = useTransition();

  // Jelly state
  type JellyHistoryItem = { id: string; amount: number; reason: string; description: string | null; book_title: string | null; created_at: string };
  const [jellyBalance, setJellyBalance] = useState<number | null>(null);
  const [jellyHistory, setJellyHistory] = useState<JellyHistoryItem[]>([]);
  const [isJellyLoaded, setIsJellyLoaded] = useState(false);
  const [isJellyLoading, startJellyTransition] = useTransition();
  const [jellyAmount, setJellyAmount] = useState("");
  const [jellyDesc, setJellyDesc] = useState("");
  const [jellyMsg, setJellyMsg] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [isJellyAction, startJellyAction] = useTransition();

  // PIN 재설정 state
  const [newPin, setNewPin] = useState("");
  const [pinMsg, setPinMsg] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [isPinAction, startPinAction] = useTransition();

  function handleResetPin() {
    if (!/^\d{4}$/.test(newPin)) {
      setPinMsg({ type: "error", text: "숫자 4자리를 입력하세요." });
      return;
    }
    setPinMsg(null);
    startPinAction(async () => {
      const result = await adminResetResidentPin(userId, newPin);
      if (result.success) {
        setPinMsg({ type: "success", text: `비밀번호가 ${newPin}(으)로 재설정되었습니다.` });
        setNewPin("");
      } else {
        setPinMsg({ type: "error", text: result.error || "재설정 실패" });
      }
    });
  }

  // QR 회원카드 재발급 state
  const [reissueConfirm, setReissueConfirm] = useState(false);
  const [cardMsg, setCardMsg] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [isCardAction, startCardAction] = useTransition();

  // 카드 회원 정보 수정 state
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ name: "", group: "", book_level: "", book_count: "", contact_phone: "", memo: "" });
  const [editMsg, setEditMsg] = useState<string | null>(null);
  const [allGroups, setAllGroups] = useState<string[]>([]);
  const [isSaving, startSaving] = useTransition();

  function startEdit() {
    if (!data) return;
    const p = data.profile;
    setForm({
      name: p.name,
      group: p.dong_ho,
      book_level: p.book_level ?? "",
      book_count: p.book_count ? String(p.book_count) : "",
      contact_phone: p.contact_phone ?? "",
      memo: p.memo ?? "",
    });
    setEditMsg(null);
    setEditing(true);
    getCardMembers().then((list) => setAllGroups(list.map((m) => m.dong_ho)));
  }

  function handleSaveInfo() {
    setEditMsg(null);
    startSaving(async () => {
      const result = await updateCardMemberInfo(userId, form);
      if (!result.success) {
        setEditMsg(result.error || "저장 실패");
        return;
      }
      const fresh = await getResidentDetail(userId);
      if (fresh) setData(fresh);
      setEditing(false);
    });
  }

  function handleReissue() {
    setCardMsg(null);
    startCardAction(async () => {
      const result = await reissueMemberCard(userId);
      setReissueConfirm(false);
      if (result.success && result.data) {
        const code = result.data.code;
        setData((prev) => (prev ? { ...prev, profile: { ...prev.profile, phone_number: code } } : prev));
        setCardMsg({ type: "success", text: "새 카드가 발급되었습니다. 기존 카드는 더 이상 사용할 수 없습니다." });
      } else {
        setCardMsg({ type: "error", text: result.error || "재발급 실패" });
      }
    });
  }

  // 전체 대여 이력 + 독서 리포트
  const [report, setReport] = useState<StudentReadingReport | null>(null);
  const [copied, setCopied] = useState(false);

  function loadReport() {
    getStudentRentalHistory(userId).then((r) => setReport(r));
  }

  useEffect(() => {
    loadReport();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  async function copyCounselText() {
    if (!data || !report) return;
    const text = buildCounselText(data.profile.name, data.profile.dong_ho, report);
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
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  // 리포트 박스만 인쇄: body에 클래스를 붙여 다른 영역을 숨김
  function printReport() {
    document.body.classList.add("print-reading-report");
    const cleanup = () => {
      document.body.classList.remove("print-reading-report");
      window.removeEventListener("afterprint", cleanup);
    };
    window.addEventListener("afterprint", cleanup);
    window.print();
  }

  // 대여 기록 삭제 후 목록 새로고침
  function reloadDetail() {
    getResidentDetail(userId).then((fresh) => {
      if (fresh) setData(fresh);
    });
    loadReport();
  }

  // 회원 삭제 state
  const [deleteInfo, setDeleteInfo] = useState<ResidentDeleteInfo | null>(null);
  const [deleteName, setDeleteName] = useState("");
  const [deleteMsg, setDeleteMsg] = useState<string | null>(null);
  const [isDeleting, startDeleting] = useTransition();

  function openDeleteConfirm() {
    setDeleteMsg(null);
    setDeleteName("");
    startDeleting(async () => {
      const info = await getResidentDeleteInfo(userId);
      if (info) setDeleteInfo(info);
      else setDeleteMsg("정보를 불러오지 못했습니다.");
    });
  }

  function handleDeleteResident() {
    setDeleteMsg(null);
    startDeleting(async () => {
      const result = await deleteResident(userId);
      if (result.success) {
        router.replace("/admin/residents");
      } else {
        setDeleteMsg(result.error || "삭제 실패");
      }
    });
  }

  useEffect(() => {
    startTransition(async () => {
      const result = await getResidentDetail(userId);
      if (result) setData(result);
    });
  }, [userId]);

  if (isLoading && !data) {
    return (
      <div className="flex justify-center py-12">
        <Loader2 className="size-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!data) {
    return (
      <div className="space-y-4">
        <Button variant="ghost" onClick={() => router.back()}>
          <ChevronLeft className="size-4 mr-1" /> 뒤로
        </Button>
        <p className="text-center text-muted-foreground py-8">회원 정보를 찾을 수 없습니다.</p>
      </div>
    );
  }

  const { profile, active_rentals } = data;
  const historyRows = report?.rows ?? [];
  const maxArCount = Math.max(1, ...(report?.arDistribution.map((d) => d.count) ?? [1]));
  const isCardMember = isMemberCardCode(profile.phone_number);

  function loadJelly() {
    startJellyTransition(async () => {
      const history = await getUserJellyHistory(userId);
      setJellyHistory(history as JellyHistoryItem[]);
      // Calculate balance from first entry's running total or sum
      // We'll fetch it from the balances via a simple approach
      const total = history.reduce((sum: number, h: JellyHistoryItem) => sum + h.amount, 0);
      setJellyBalance(total);
      setIsJellyLoaded(true);
    });
  }

  function handleJellyGive() {
    const amt = parseInt(jellyAmount, 10);
    if (!amt || amt <= 0 || !jellyDesc.trim()) return;
    setJellyMsg(null);
    startJellyAction(async () => {
      const result = await adminGiveJelly(userId, amt, jellyDesc.trim());
      if (result.success) {
        setJellyMsg({ type: "success", text: `${amt} 젤리 지급 완료` });
        setJellyAmount("");
        setJellyDesc("");
        loadJelly();
        setTimeout(() => setJellyMsg(null), 2000);
      } else {
        setJellyMsg({ type: "error", text: result.error || "지급 실패" });
      }
    });
  }

  function handleJellyDeduct() {
    const amt = parseInt(jellyAmount, 10);
    if (!amt || amt <= 0 || !jellyDesc.trim()) return;
    setJellyMsg(null);
    startJellyAction(async () => {
      const result = await adminDeductJelly(userId, amt, jellyDesc.trim());
      if (result.success) {
        setJellyMsg({ type: "success", text: `${amt} 젤리 차감 완료` });
        setJellyAmount("");
        setJellyDesc("");
        loadJelly();
        setTimeout(() => setJellyMsg(null), 2000);
      } else {
        setJellyMsg({ type: "error", text: result.error || "차감 실패" });
      }
    });
  }

  function jellyReasonLabel(reason: string): string {
    switch (reason) {
      case "checkout": return "도서 대출";
      case "return": return "도서 반납";
      case "report": return "독서록 작성";
      case "quiz": return "퀴즈 정답";
      case "admin_give": return "관리자 지급";
      case "admin_deduct": return "관리자 차감";
      default: return reason;
    }
  }

  return (
    <div className="space-y-6">
      <Button variant="ghost" onClick={() => router.back()}>
        <ChevronLeft className="size-4 mr-1" /> 뒤로
      </Button>

      {/* 회원 정보 */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <User className="size-5" />
            회원 정보
            {isCardMember && !editing && (
              <Button size="sm" variant="outline" className="ml-auto" onClick={startEdit}>
                <Pencil className="size-4 mr-1" />
                수정
              </Button>
            )}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {editing ? (
            <div className="space-y-4 max-w-xl">
              {([
                ["name", "이름", 20],
                ["book_level", "도서레벨 (카드에 표시, 예: 1.1-1.5)", 40],
                ["book_count", "대여 권수 (카드에 표시)", 2],
                ["contact_phone", "보호자 휴대폰 (선택)", 20],
              ] as const).map(([key, label, max]) => (
                <div key={key} className="space-y-1.5">
                  <label className="text-sm font-medium">{label}</label>
                  <Input
                    className="h-12 text-lg"
                    value={form[key]}
                    maxLength={max}
                    inputMode={key === "contact_phone" ? "tel" : key === "book_count" ? "numeric" : undefined}
                    onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))}
                  />
                </div>
              ))}
              <div className="space-y-1.5">
                <label className="text-sm font-medium">반 (요일 → 초등부/유치부 → SC 시간·담당 선생님)</label>
                <ClassPicker
                  value={form.group}
                  existing={allGroups}
                  onChange={(v) => setForm((f) => ({ ...f, group: v }))}
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-sm font-medium">메모 (선택)</label>
                <textarea
                  className="w-full min-h-24 rounded-md border bg-transparent px-3 py-2 text-lg focus:outline-none focus:ring-2 focus:ring-ring"
                  value={form.memo}
                  maxLength={500}
                  onChange={(e) => setForm((f) => ({ ...f, memo: e.target.value }))}
                />
              </div>
              {editMsg && <p className="text-sm text-destructive">{editMsg}</p>}
              <div className="flex gap-2">
                <Button onClick={handleSaveInfo} disabled={isSaving}>
                  {isSaving && <Loader2 className="size-4 mr-1 animate-spin" />}
                  저장
                </Button>
                <Button variant="outline" onClick={() => setEditing(false)} disabled={isSaving}>
                  취소
                </Button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-4">
              <div className="flex items-center gap-2">
                <User className="size-4 text-muted-foreground" />
                <div>
                  <p className="text-sm text-muted-foreground">이름</p>
                  <p className="font-semibold">{profile.name}</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Home className="size-4 text-muted-foreground" />
                <div>
                  <p className="text-sm text-muted-foreground">{isCardMember ? "반(소속)" : "동/호수"}</p>
                  <p className="font-semibold">{profile.dong_ho}</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Phone className="size-4 text-muted-foreground" />
                <div>
                  <p className="text-sm text-muted-foreground">{isCardMember ? "카드 코드" : "연락처"}</p>
                  <p className="font-mono">{profile.phone_number}</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Calendar className="size-4 text-muted-foreground" />
                <div>
                  <p className="text-sm text-muted-foreground">가입일</p>
                  <p>{new Date(profile.created_at).toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul" })}</p>
                </div>
              </div>
              {isCardMember && (
                <>
                  <div className="flex items-center gap-2">
                    <BookOpen className="size-4 text-muted-foreground" />
                    <div>
                      <p className="text-sm text-muted-foreground">도서레벨 · 권수</p>
                      <p className="font-semibold">
                        {profile.book_level || "-"}
                        {profile.book_count ? ` · ${profile.book_count}권` : ""}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Phone className="size-4 text-muted-foreground" />
                    <div>
                      <p className="text-sm text-muted-foreground">보호자 휴대폰</p>
                      <p className="font-mono">{profile.contact_phone || "-"}</p>
                    </div>
                  </div>
                  <div className="flex items-start gap-2 col-span-2">
                    <StickyNote className="size-4 text-muted-foreground mt-1" />
                    <div className="min-w-0">
                      <p className="text-sm text-muted-foreground">메모</p>
                      <p className="whitespace-pre-wrap break-words">{profile.memo || "-"}</p>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* 학부모 상담용 독서 리포트 */}
      <style>{`
        @media print {
          @page { size: A4; margin: 14mm; }
          body.print-reading-report .admin-content > div > *:not(.reading-report-print) { display: none !important; }
          body.print-reading-report .reading-report-print { border: none !important; box-shadow: none !important; }
        }
      `}</style>
      <Card className="reading-report-print border-primary/30 bg-primary/[0.03]">
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2 text-base">
            <BarChart3 className="size-5 text-primary" />
            학부모 상담용 독서 리포트
            <span className="hidden print:inline text-sm font-normal text-muted-foreground">
              — {profile.name}{profile.dong_ho ? ` (${profile.dong_ho})` : ""} · {new Date().toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul" })} 기준
            </span>
            <div className="ml-auto flex gap-2 print:hidden">
              <Button size="sm" variant="outline" onClick={copyCounselText} disabled={!report}>
                {copied ? <Check className="size-4 mr-1 text-emerald-600" /> : <ClipboardCopy className="size-4 mr-1" />}
                {copied ? "복사됨" : "상담 텍스트 복사"}
              </Button>
              <Button size="sm" variant="outline" onClick={printReport} disabled={!report}>
                <Printer className="size-4 mr-1" />
                리포트 인쇄
              </Button>
            </div>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {!report ? (
            <div className="flex justify-center py-6">
              <Loader2 className="size-5 animate-spin text-muted-foreground" />
            </div>
          ) : report.summary.total === 0 ? (
            <p className="text-sm text-muted-foreground text-center py-4">아직 대여 기록이 없습니다.</p>
          ) : (
            <div className="space-y-5">
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                {[
                  { label: "총 대여 권수", value: `${report.summary.total}권` },
                  { label: "반납 완료", value: `${report.summary.returned}권` },
                  { label: "평균 AR 레벨", value: report.avgArLevel != null ? report.avgArLevel.toFixed(1) : "-" },
                  { label: "평균 대여 기간", value: report.summary.returned ? `${report.summary.avgDays}일` : "-" },
                ].map((c) => (
                  <div key={c.label} className="rounded-lg border bg-background p-3">
                    <p className="text-xs text-muted-foreground">{c.label}</p>
                    <p className="text-lg font-bold">{c.value}</p>
                  </div>
                ))}
              </div>

              <div className="grid md:grid-cols-2 gap-5">
                <div>
                  <p className="text-sm font-semibold mb-2">
                    AR 레벨 분포
                    {report.topArRange && (
                      <span className="ml-2 text-xs font-normal text-muted-foreground">주로 읽은 구간: AR {report.topArRange}</span>
                    )}
                  </p>
                  <div className="space-y-1.5">
                    {report.arDistribution.map((d) => (
                      <div key={d.label} className="flex items-center gap-2 text-sm">
                        <span className="w-20 shrink-0 font-mono text-xs text-muted-foreground">{d.label}</span>
                        <div className="flex-1 h-3 rounded bg-muted overflow-hidden">
                          <div
                            className="h-full bg-primary/70 print:bg-gray-500"
                            style={{ width: `${(d.count / maxArCount) * 100}%` }}
                          />
                        </div>
                        <span className="w-10 text-right text-xs">{d.count}권</span>
                      </div>
                    ))}
                  </div>
                </div>
                <div>
                  <p className="text-sm font-semibold mb-2">최근 대여 도서</p>
                  <ol className="space-y-1 text-sm">
                    {report.recentBooks.map((b, i) => (
                      <li key={i} className="flex items-center gap-2">
                        <span className="w-5 shrink-0 text-xs text-muted-foreground">{i + 1}.</span>
                        <span className="truncate flex-1">{b.title}</span>
                        {b.ar_level != null && (
                          <Badge variant="secondary" className="text-[0.65rem] px-1.5 py-0 font-mono">AR {fmtAr(b.ar_level)}</Badge>
                        )}
                        <span className="text-xs text-muted-foreground shrink-0">{b.rented_date}</span>
                      </li>
                    ))}
                  </ol>
                </div>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* QR 회원카드 */}
      {isCardMember && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <QrCode className="size-4" />
              QR 회원카드
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-wrap items-center gap-4">
              <QrCodeSvg value={profile.phone_number} className="size-32 rounded border bg-white p-1" />
              <div className="space-y-2">
                <Button onClick={() => router.push(`/admin/residents/cards?ids=${profile.id}`)}>
                  <Printer className="size-4 mr-1" />
                  카드 인쇄
                </Button>
                <p className="text-sm text-muted-foreground">같은 카드를 다시 인쇄합니다. 기존 카드도 계속 사용할 수 있어요.</p>
              </div>
            </div>
            <div className="border-t pt-3 space-y-2">
              {!reissueConfirm ? (
                <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => setReissueConfirm(true)}>
                  <RefreshCw className="size-4 mr-1" />
                  카드 재발급 (분실 시)
                </Button>
              ) : (
                <div className="flex flex-wrap items-center gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3">
                  <span className="text-sm">새 코드로 재발급하면 <b>기존 카드는 사용할 수 없습니다.</b> 진행할까요?</span>
                  <Button size="sm" variant="destructive" onClick={handleReissue} disabled={isCardAction}>
                    {isCardAction && <Loader2 className="size-4 mr-1 animate-spin" />}
                    재발급
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => setReissueConfirm(false)} disabled={isCardAction}>
                    취소
                  </Button>
                </div>
              )}
              {cardMsg && (
                <p className={`text-sm ${cardMsg.type === "success" ? "text-green-600" : "text-destructive"}`}>{cardMsg.text}</p>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {/* 비밀번호(PIN) 재설정 */}
      {!isCardMember && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <KeyRound className="size-4" />
              비밀번호(PIN) 재설정
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm text-muted-foreground">
              비밀번호는 암호화되어 저장되므로 조회할 수 없습니다. 주민이 비밀번호를 잊은 경우 새 PIN 4자리로 재설정해 주세요.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                inputMode="numeric"
                maxLength={4}
                placeholder="새 PIN 4자리"
                value={newPin}
                onChange={(e) => setNewPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
                className="w-40 font-mono tracking-widest text-lg"
              />
              <Button onClick={handleResetPin} disabled={isPinAction || newPin.length !== 4}>
                {isPinAction ? <Loader2 className="size-4 mr-1 animate-spin" /> : <KeyRound className="size-4 mr-1" />}
                재설정
              </Button>
            </div>
            {pinMsg && (
              <p className={`text-sm ${pinMsg.type === "success" ? "text-green-600" : "text-destructive"}`}>
                {pinMsg.text}
              </p>
            )}
          </CardContent>
        </Card>
      )}

      {/* 현재 대출 중 */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <BookOpen className="size-4" />
            대출 중
            <Badge variant="secondary" className="ml-1">{active_rentals.length}권</Badge>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {active_rentals.length === 0 ? (
            <p className="text-sm text-muted-foreground text-center py-4">대출 중인 도서가 없습니다.</p>
          ) : (
            <div className="space-y-2">
              {active_rentals.map((r) => (
                <div
                  key={r.id}
                  className="border rounded-lg p-3 flex items-center justify-between cursor-pointer hover:bg-muted/50"
                  onClick={() => router.push(`/admin/books/${r.book.id}`)}
                >
                  <div className="min-w-0">
                    <p className="font-medium truncate">{r.book.title}</p>
                    <p className="text-sm text-muted-foreground">
                      {r.book.barcode} · 대출: {new Date(r.rented_at).toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul" })}
                    </p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0 ml-2">
                    <Badge variant={r.is_overdue ? "destructive" : "outline"}>
                      {r.is_overdue ? (
                        <><AlertTriangle className="size-3 mr-1" />연체</>
                      ) : (
                        `~${new Date(r.due_date).toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul", month: "short", day: "numeric" })}`
                      )}
                    </Badge>
                    <DeleteRentalButton rentalId={r.id} bookTitle={r.book.title} active onDeleted={reloadDetail} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* 젤리 현황 */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Candy className="size-4 text-yellow-500" />
            젤리
            {jellyBalance !== null && (
              <Badge variant="outline" className="border-yellow-500 text-yellow-600 ml-1">
                {jellyBalance} 젤리
              </Badge>
            )}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {!isJellyLoaded ? (
            <Button variant="outline" className="w-full" onClick={loadJelly} disabled={isJellyLoading}>
              {isJellyLoading ? <Loader2 className="size-4 mr-2 animate-spin" /> : <Candy className="size-4 mr-2" />}
              젤리 현황 보기
            </Button>
          ) : (
            <div className="space-y-4">
              {/* Give/Deduct */}
              <div className="space-y-3">
                <div className="flex gap-2">
                  <Input
                    type="number"
                    placeholder="수량"
                    value={jellyAmount}
                    onChange={(e) => setJellyAmount(e.target.value)}
                    className="w-28 h-11"
                    min={1}
                  />
                  <Input
                    placeholder="사유 (필수)"
                    value={jellyDesc}
                    onChange={(e) => setJellyDesc(e.target.value)}
                    className="flex-1 h-11"
                  />
                </div>
                {(!jellyAmount || !jellyDesc.trim()) && (
                  <p className="text-xs text-muted-foreground">수량과 사유를 모두 입력해야 지급/차감이 가능합니다.</p>
                )}
                <div className="flex gap-2">
                  <Button onClick={handleJellyGive} disabled={isJellyAction || !jellyAmount || !jellyDesc.trim()} className="flex-1 h-11">
                    <Plus className="size-4 mr-1.5" />
                    지급
                  </Button>
                  <Button variant="destructive" onClick={handleJellyDeduct} disabled={isJellyAction || !jellyAmount || !jellyDesc.trim()} className="flex-1 h-11">
                    <Minus className="size-4 mr-1.5" />
                    차감
                  </Button>
                </div>
                {jellyMsg && (
                  <p className={`text-sm font-medium ${jellyMsg.type === "success" ? "text-green-600" : "text-destructive"}`}>
                    {jellyMsg.text}
                  </p>
                )}
              </div>

              {/* History */}
              {jellyHistory.length === 0 ? (
                <p className="text-sm text-muted-foreground text-center py-4">젤리 이력이 없습니다.</p>
              ) : (
                <div className="space-y-2 max-h-60 overflow-y-auto">
                  {jellyHistory.map((h) => (
                    <div key={h.id} className="border rounded-lg p-2.5 flex items-center justify-between">
                      <div className="min-w-0">
                        <p className="text-sm font-medium">{jellyReasonLabel(h.reason)}</p>
                        {(h.book_title || h.description) && (
                          <p className="text-xs text-muted-foreground truncate">{h.book_title || h.description}</p>
                        )}
                        <p className="text-xs text-muted-foreground">
                          {new Date(h.created_at).toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul", month: "short", day: "numeric", hour: "numeric", minute: "numeric" })}
                        </p>
                      </div>
                      <span className={`text-sm font-bold shrink-0 ml-2 ${h.amount > 0 ? "text-yellow-600" : "text-destructive"}`}>
                        {h.amount > 0 ? "+" : ""}{h.amount}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* 전체 대여 이력 */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            전체 대여 이력
            <span className="text-sm font-normal text-muted-foreground">
              ({historyRows.length}건)
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {!report ? (
            <div className="flex justify-center py-6">
              <Loader2 className="size-5 animate-spin text-muted-foreground" />
            </div>
          ) : historyRows.length === 0 ? (
            <p className="text-sm text-muted-foreground text-center py-4">대여 이력이 없습니다.</p>
          ) : (
            <>
              <div className="hidden md:block">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>도서명</TableHead>
                      <TableHead>AR</TableHead>
                      <TableHead>대여일</TableHead>
                      <TableHead>반납일</TableHead>
                      <TableHead className="text-right">대여 기간</TableHead>
                      <TableHead>상태</TableHead>
                      <TableHead className="w-12 text-right">삭제</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {historyRows.map((r) => (
                      <TableRow
                        key={r.id}
                        className="cursor-pointer"
                        onClick={() => router.push(`/admin/books/${r.book_id}`)}
                      >
                        <TableCell className="font-medium max-w-[280px] truncate">{r.book.title}</TableCell>
                        <TableCell className="font-mono text-sm text-muted-foreground">{fmtAr(r.book.ar_level)}</TableCell>
                        <TableCell className="text-muted-foreground">{r.rented_date}</TableCell>
                        <TableCell>{r.returned_date ?? <span className="text-blue-600 font-medium">대여중</span>}</TableCell>
                        <TableCell className="text-right font-medium">{r.days}일</TableCell>
                        <TableCell>
                          <Badge variant="outline" className={HISTORY_STATUS_CLASS[r.status]}>
                            {HISTORY_STATUS_LABEL[r.status]}
                            {r.status === "overdue" ? ` ${r.overdue_days}일` : ""}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right" onClick={(e) => e.stopPropagation()}>
                          {r.returned_date && (
                            <DeleteRentalButton rentalId={r.id} bookTitle={r.book.title} onDeleted={reloadDetail} />
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <div className="md:hidden space-y-2">
                {historyRows.map((r) => (
                  <div
                    key={r.id}
                    className="border rounded-lg p-3 space-y-1 cursor-pointer hover:bg-muted/50"
                    onClick={() => router.push(`/admin/books/${r.book_id}`)}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-medium truncate">{r.book.title}</span>
                      <Badge variant="outline" className={HISTORY_STATUS_CLASS[r.status]}>
                        {HISTORY_STATUS_LABEL[r.status]}
                        {r.status === "overdue" ? ` ${r.overdue_days}일` : ""}
                      </Badge>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs text-muted-foreground">
                        AR {fmtAr(r.book.ar_level)} · {r.rented_date} ~ {r.returned_date ?? "대여중"} · <span className="text-foreground font-medium">{r.days}일</span>
                      </p>
                      {r.returned_date && (
                        <span onClick={(e) => e.stopPropagation()}>
                          <DeleteRentalButton rentalId={r.id} bookTitle={r.book.title} onDeleted={reloadDetail} />
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {/* 회원 삭제 */}
      <Card className="border-destructive/40">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base text-destructive">
            <UserX className="size-4" />
            회원 삭제
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {!deleteInfo ? (
            <>
              <p className="text-sm text-muted-foreground">
                퇴원한 원생 등을 목록에서 지웁니다. 대여 기록·독서록·젤리도 함께 지워지고 되돌릴 수 없어요.
              </p>
              <Button variant="outline" className="text-destructive border-destructive/50" onClick={openDeleteConfirm} disabled={isDeleting}>
                {isDeleting ? <Loader2 className="size-4 mr-1 animate-spin" /> : <Trash2 className="size-4 mr-1" />}
                {profile.name} 삭제하기
              </Button>
            </>
          ) : deleteInfo.activeCount > 0 ? (
            <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 space-y-2">
              <p className="text-sm">
                아직 반납하지 않은 책이 <b>{deleteInfo.activeCount}권</b> 있어서 삭제할 수 없어요.
                위 &lsquo;대출 중&rsquo;에서 반납 처리하거나, 휴지통 버튼으로 그 대여 기록을 먼저 지워 주세요.
              </p>
              <Button size="sm" variant="outline" onClick={() => setDeleteInfo(null)}>닫기</Button>
            </div>
          ) : (
            <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 space-y-3">
              <p className="text-sm">
                <b>{profile.name}</b> 회원을 삭제하면 대여 기록 <b>{deleteInfo.rentalCount}건</b>
                {deleteInfo.reportCount > 0 && <>, 독서록 <b>{deleteInfo.reportCount}건</b></>}, 젤리 기록이 함께 지워지고
                {isCardMember && " QR 카드도 더 이상 쓸 수 없게 되며,"} <b>되돌릴 수 없습니다.</b>
              </p>
              <div className="space-y-1.5">
                <label className="text-sm">확인을 위해 이름 <b>{profile.name}</b>을(를) 입력하세요.</label>
                <Input
                  className="h-10 max-w-xs"
                  value={deleteName}
                  onChange={(e) => setDeleteName(e.target.value)}
                  placeholder={profile.name}
                />
              </div>
              <div className="flex gap-2">
                <Button
                  variant="destructive"
                  onClick={handleDeleteResident}
                  disabled={isDeleting || deleteName.trim() !== profile.name.trim()}
                >
                  {isDeleting && <Loader2 className="size-4 mr-1 animate-spin" />}
                  영구 삭제
                </Button>
                <Button variant="outline" onClick={() => setDeleteInfo(null)} disabled={isDeleting}>
                  취소
                </Button>
              </div>
            </div>
          )}
          {deleteMsg && <p className="text-sm text-destructive">{deleteMsg}</p>}
        </CardContent>
      </Card>
    </div>
  );
}
