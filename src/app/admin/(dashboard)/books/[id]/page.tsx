"use client";

import { useState, useEffect, useTransition, useRef } from "react";
import { useRouter, useParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
  BookOpen,
  MapPin,
  Loader2,
  History,
  Sparkles,
  Pencil,
  Camera,
  X,
  Trash2,
  AlertCircle,
  Search,
} from "lucide-react";
import { getBookById, setBookFeatured, unsetBookFeatured, updateBook, deleteBook } from "@/app/actions/books";
import { getBookRentals } from "@/app/actions/rentals";
import { getPublicSettings } from "@/app/actions/settings";
import { getShelves } from "@/app/actions/shelves";
import { uploadBookCoverImage } from "@/lib/storage";
import type { Book } from "@/types";

type BookDetail = Book & { avg_rating: number | null; review_count: number; featured_until?: string | null; created_by_name?: string | null };
type RentalRecord = Awaited<ReturnType<typeof getBookRentals>>[number] & { user_id?: string };
type CoverCandidate = { source: string; title: string; authors: string; cover_url: string; isbn: string };

function calcRentalDays(rentedAt: string, returnedAt: string | null): number {
  const start = new Date(rentedAt).getTime();
  const end = returnedAt ? new Date(returnedAt).getTime() : Date.now();
  return Math.max(1, Math.ceil((end - start) / 86400000));
}

function getOverdueDays(dueDate: string): number {
  const todayStr = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Seoul" });
  const due = new Date(`${dueDate}T00:00:00+09:00`).getTime();
  const today = new Date(`${todayStr}T00:00:00+09:00`).getTime();
  return Math.floor((today - due) / 86400000);
}

export default function AdminBookDetailPage() {
  const router = useRouter();
  const params = useParams();
  const bookId = params.id as string;

  const [book, setBook] = useState<BookDetail | null>(null);
  const [rentals, setRentals] = useState<RentalRecord[]>([]);
  const [isLoading, startTransition] = useTransition();
  const [isFeaturing, startFeaturing] = useTransition();

  // 수정 다이얼로그
  const [editOpen, setEditOpen] = useState(false);
  const [ef, setEf] = useState({ title: "", author: "", publisher: "", location_group: "", location_detail: "", description: "", cover_image: "" });
  const [shelfNames, setShelfNames] = useState<string[]>([]);
  const [isUploading, setIsUploading] = useState(false);
  const [editError, setEditError] = useState("");
  const [isSaving, startSave] = useTransition();
  const editFileRef = useRef<HTMLInputElement>(null);
  const [coverCandidates, setCoverCandidates] = useState<CoverCandidate[]>([]);
  const [isSearchingCover, setIsSearchingCover] = useState(false);
  const [coverSearchDone, setCoverSearchDone] = useState(false);

  // 삭제 다이얼로그 (유치원 모드: 대출 중인 책도 분실로 처리해 삭제)
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [isDeleting, startDelete] = useTransition();
  const [kindergarten, setKindergarten] = useState(false);

  function loadBook() {
    startTransition(async () => {
      const [bookData, rentalData] = await Promise.all([
        getBookById(bookId),
        getBookRentals(bookId),
      ]);
      if (bookData) setBook(bookData as BookDetail);
      setRentals(rentalData);
    });
  }

  useEffect(() => {
    loadBook();
    getShelves().then((data) => {
      setShelfNames((data as { name: string; type: string }[]).filter((s) => s.type !== "label").map((s) => s.name));
    });
    getPublicSettings().then((s) => setKindergarten(s.site_type === "kindergarten"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookId]);

  function openEdit() {
    if (!book) return;
    setEf({
      title: book.title || "",
      author: book.author || "",
      publisher: book.publisher || "",
      location_group: book.location_group || "",
      location_detail: book.location_detail || "",
      description: book.description || "",
      cover_image: book.cover_image || "",
    });
    setEditError("");
    setCoverCandidates([]);
    setCoverSearchDone(false);
    setEditOpen(true);
  }

  async function handleSearchCovers() {
    if (!ef.title.trim()) return;
    setIsSearchingCover(true);
    setCoverSearchDone(false);
    try {
      const qs = new URLSearchParams({ title: ef.title.trim(), author: ef.author.trim() });
      const res = await fetch(`/api/books/cover-search?${qs.toString()}`);
      const json = await res.json();
      setCoverCandidates(json.candidates ?? []);
      setCoverSearchDone(true);
    } catch {
      setCoverCandidates([]);
      setCoverSearchDone(true);
    } finally {
      setIsSearchingCover(false);
    }
  }

  async function handleEditUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsUploading(true);
    try {
      const url = await uploadBookCoverImage(file);
      if (url) setEf((p) => ({ ...p, cover_image: url }));
      else setEditError("이미지 업로드에 실패했습니다.");
    } finally {
      setIsUploading(false);
      if (editFileRef.current) editFileRef.current.value = "";
    }
  }

  function handleSaveEdit() {
    if (!ef.title.trim()) { setEditError("도서명을 입력해주세요."); return; }
    setEditError("");
    startSave(async () => {
      const fd = new FormData();
      fd.set("title", ef.title);
      fd.set("author", ef.author);
      fd.set("publisher", ef.publisher);
      fd.set("location_group", ef.location_group);
      fd.set("location_detail", ef.location_detail);
      fd.set("description", ef.description);
      fd.set("cover_image", ef.cover_image);
      const result = await updateBook(bookId, fd);
      if (!result.success) { setEditError(result.error || "수정에 실패했습니다."); return; }
      setEditOpen(false);
      loadBook();
    });
  }

  function handleDelete(lost = false) {
    setDeleteError("");
    startDelete(async () => {
      const result = await deleteBook(bookId, { lost });
      if (!result.success) { setDeleteError(result.error || "삭제에 실패했습니다."); return; }
      setDeleteOpen(false);
      router.replace("/admin/books");
    });
  }

  if (isLoading && !book) {
    return (
      <div className="flex justify-center py-12">
        <Loader2 className="size-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!book) {
    return (
      <div className="space-y-4">
        <Button variant="ghost" onClick={() => router.back()}>
          <ChevronLeft className="size-4 mr-1" />
          뒤로
        </Button>
        <p className="text-center text-muted-foreground py-8">도서를 찾을 수 없습니다.</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* 상단 네비 */}
      <Button variant="ghost" onClick={() => router.back()}>
        <ChevronLeft className="size-4 mr-1" />
        뒤로
      </Button>

      {/* 도서 정보 */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <CardTitle className="text-lg">도서 정보</CardTitle>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" onClick={openEdit}>
                <Pencil className="size-4 mr-1" />
                정보 수정
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="text-destructive hover:text-destructive"
                onClick={() => { setDeleteError(""); setDeleteOpen(true); }}
              >
                <Trash2 className="size-4 mr-1" />
                삭제
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex gap-4">
            {book.cover_image ? (
              <img
                src={book.cover_image}
                alt={book.title}
                className="w-24 h-36 object-cover rounded shrink-0"
              />
            ) : (
              <div className="w-24 h-36 bg-muted rounded shrink-0 flex items-center justify-center">
                <BookOpen className="size-8 text-muted-foreground" />
              </div>
            )}
            <div className="space-y-1.5 min-w-0">
              <h2 className="text-xl font-bold">{book.title}</h2>
              <p className="text-muted-foreground">{book.author}</p>
              {book.publisher && (
                <p className="text-sm text-muted-foreground">출판사: {book.publisher}</p>
              )}
              <Badge variant={book.is_available ? "default" : "secondary"}>
                {book.is_available ? "대출 가능" : "대출 중"}
              </Badge>
              {book.avg_rating !== null && (
                <p className="text-sm">
                  {"★".repeat(Math.round(book.avg_rating))}{" "}
                  <span className="text-muted-foreground">
                    {book.avg_rating.toFixed(1)} ({book.review_count}개 리뷰)
                  </span>
                </p>
              )}
            </div>
          </div>

          {/* 상세 정보 그리드 */}
          <div className="grid grid-cols-2 gap-3 text-sm">
            <div>
              <p className="text-muted-foreground">바코드</p>
              <p className="font-mono">{book.barcode}</p>
            </div>
            {book.isbn && (
              <div>
                <p className="text-muted-foreground">ISBN</p>
                <p className="font-mono">{book.isbn}</p>
              </div>
            )}
            {(book.ar_level !== null || book.ar_quiz_no) && (
              <div>
                <p className="text-muted-foreground">AR</p>
                <p className="font-semibold">
                  {book.ar_level !== null ? `BL ${book.ar_level}` : "-"}
                  {book.ar_points !== null ? ` · ${book.ar_points}pt` : ""}
                  {book.interest_level ? ` · ${book.interest_level}` : ""}
                </p>
                {book.ar_quiz_no && <p className="text-xs text-muted-foreground font-mono">Quiz #{book.ar_quiz_no}</p>}
              </div>
            )}
            <div>
              <p className="text-muted-foreground flex items-center gap-1">
                <MapPin className="size-3" />
                서가 위치
              </p>
              <p className="font-semibold">
                {book.location_group}{book.location_detail ? ` > ${book.location_detail}` : ""}
              </p>
            </div>
            {book.created_at && (
              <div>
                <p className="text-muted-foreground">등록일</p>
                <p>
                  {new Date(book.created_at).toLocaleDateString("ko-KR")}
                </p>
              </div>
            )}
            {book.created_by_name && (
              <div>
                <p className="text-muted-foreground">등록자</p>
                <p className="font-medium">{book.created_by_name}</p>
              </div>
            )}
          </div>

          {book.description && (
            <div>
              <p className="text-sm text-muted-foreground mb-1">설명</p>
              <p className="text-sm">{book.description}</p>
            </div>
          )}

          {/* 신작 지정 */}
          <div className="flex items-center gap-2 pt-2 border-t">
            {book.featured_until && new Date(book.featured_until) >= new Date(new Date().toISOString().split('T')[0]) ? (
              <>
                <Badge variant="outline" className="border-yellow-500 text-yellow-600">
                  <Sparkles className="size-3 mr-1" />
                  신작 지정 (~{new Date(book.featured_until).toLocaleDateString("ko-KR", { month: "short", day: "numeric" })})
                </Badge>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={isFeaturing}
                  onClick={() => {
                    startFeaturing(async () => {
                      const result = await unsetBookFeatured(bookId);
                      if (result.success) setBook((prev) => prev ? { ...prev, featured_until: null } : prev);
                    });
                  }}
                >
                  {isFeaturing ? <Loader2 className="size-3 animate-spin" /> : "해제"}
                </Button>
              </>
            ) : (
              <Button
                size="sm"
                variant="outline"
                disabled={isFeaturing}
                onClick={() => {
                  startFeaturing(async () => {
                    const result = await setBookFeatured(bookId);
                    if (result.success) {
                      const until = new Date();
                      until.setDate(until.getDate() + 14);
                      setBook((prev) => prev ? { ...prev, featured_until: until.toISOString().split('T')[0] } : prev);
                    }
                  });
                }}
              >
                {isFeaturing ? <Loader2 className="size-3 mr-1 animate-spin" /> : <Sparkles className="size-3 mr-1" />}
                신작 지정
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {/* 대출 이력 */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <History className="size-4" />
            대출 이력
            <span className="text-sm font-normal text-muted-foreground">
              ({rentals.length}건)
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {rentals.length === 0 ? (
            <p className="text-sm text-muted-foreground text-center py-6">
              대출 이력이 없습니다.
            </p>
          ) : (
            <>
              {/* Desktop table */}
              <div className="hidden md:block">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>대출자</TableHead>
                      <TableHead>반/소속</TableHead>
                      <TableHead>대출일</TableHead>
                      <TableHead>반납예정일</TableHead>
                      <TableHead>대여 기간</TableHead>
                      <TableHead className="text-right">반납일 / 상태</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rentals.map((r) => {
                      const days = calcRentalDays(r.rented_at, r.returned_at);
                      const overdueDays = r.returned_at ? 0 : getOverdueDays(r.due_date);
                      return (
                        <TableRow key={r.id}>
                          <TableCell
                            className="font-medium text-primary cursor-pointer hover:underline"
                            onClick={() => r.user_id && router.push(`/admin/residents/${r.user_id}`)}
                          >
                            {r.user.name}
                          </TableCell>
                          <TableCell className="text-muted-foreground">{r.user.dong_ho}</TableCell>
                          <TableCell className="text-muted-foreground">
                            {new Date(r.rented_at).toLocaleDateString("ko-KR")}
                          </TableCell>
                          <TableCell className="text-muted-foreground">
                            {new Date(r.due_date).toLocaleDateString("ko-KR")}
                          </TableCell>
                          <TableCell className="text-muted-foreground">
                            {r.returned_at ? `${days}일` : `${days}일째`}
                          </TableCell>
                          <TableCell className="text-right">
                            {r.returned_at ? (
                              new Date(r.returned_at).toLocaleDateString("ko-KR")
                            ) : overdueDays > 0 ? (
                              <Badge variant="destructive">{overdueDays}일 연체</Badge>
                            ) : (
                              <Badge variant="secondary">대출 중</Badge>
                            )}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
              {/* Mobile cards */}
              <div className="md:hidden space-y-2">
                {rentals.map((r) => {
                  const days = calcRentalDays(r.rented_at, r.returned_at);
                  const overdueDays = r.returned_at ? 0 : getOverdueDays(r.due_date);
                  return (
                    <div key={r.id} className="border rounded-lg p-3 space-y-1">
                      <div className="flex items-center justify-between">
                        <span
                          className="text-sm font-medium text-primary cursor-pointer hover:underline"
                          onClick={() => r.user_id && router.push(`/admin/residents/${r.user_id}`)}
                        >
                          {r.user.name} ({r.user.dong_ho})
                        </span>
                        {r.returned_at ? (
                          <span className="text-xs text-muted-foreground">
                            반납: {new Date(r.returned_at).toLocaleDateString("ko-KR")} ({days}일)
                          </span>
                        ) : overdueDays > 0 ? (
                          <Badge variant="destructive" className="text-xs">{overdueDays}일 연체</Badge>
                        ) : (
                          <Badge variant="secondary" className="text-xs">대출 중 ({days}일째)</Badge>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {new Date(r.rented_at).toLocaleDateString("ko-KR")} ~ {new Date(r.due_date).toLocaleDateString("ko-KR")}
                      </p>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {/* 도서 삭제 다이얼로그 */}
      <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="text-xl">도서 삭제</DialogTitle>
          </DialogHeader>
          {(() => {
            const rented = rentals.some((r) => !r.returned_at);
            const cancel = (
              <Button variant="outline" className="flex-1 h-12" onClick={() => setDeleteOpen(false)} disabled={isDeleting}>
                {rented && !kindergarten ? "닫기" : "취소"}
              </Button>
            );
            return (
              <div className="space-y-4 mt-2">
                {rented ? (
                  <div className="flex items-start gap-2 rounded-lg border border-destructive/50 bg-destructive/10 p-4">
                    <AlertCircle className="size-5 text-destructive shrink-0 mt-0.5" />
                    <p className="text-base text-destructive">
                      {kindergarten ? (
                        <>
                          &quot;{book.title}&quot;은(는) 지금 대출 중이에요.
                          <br />
                          잃어버린 책이면 반납하지 않고 분실로 처리해 삭제할 수 있어요.
                        </>
                      ) : (
                        "현재 대출 중인 도서는 삭제할 수 없습니다."
                      )}
                    </p>
                  </div>
                ) : (
                  <p className="text-lg text-muted-foreground">&quot;{book.title}&quot;을(를) 정말 삭제하시겠습니까?</p>
                )}
                {deleteError && <p className="text-sm text-destructive">{deleteError}</p>}
                <div className="flex gap-3">
                  {cancel}
                  {(!rented || kindergarten) && (
                    <Button variant="destructive" className="flex-1 h-12" onClick={() => handleDelete(rented)} disabled={isDeleting}>
                      {isDeleting ? <Loader2 className="size-4 mr-1 animate-spin" /> : <Trash2 className="size-4 mr-1" />}
                      {rented ? "분실 처리 후 삭제" : "삭제"}
                    </Button>
                  )}
                </div>
              </div>
            );
          })()}
        </DialogContent>
      </Dialog>

      {/* 도서 정보 수정 다이얼로그 */}
      <input ref={editFileRef} type="file" accept="image/*" className="hidden" onChange={handleEditUpload} />
      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent className="sm:max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-xl">도서 정보 수정</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="flex gap-4">
              {/* 표지 */}
              <div className="flex flex-col items-center gap-2 shrink-0">
                {ef.cover_image ? (
                  <div className="relative">
                    <img src={ef.cover_image} alt="" className="w-24 h-32 object-cover rounded border" />
                    <button type="button" className="absolute -top-2 -right-2 bg-background border rounded-full p-0.5" onClick={() => setEf((p) => ({ ...p, cover_image: "" }))}>
                      <X className="size-3.5" />
                    </button>
                  </div>
                ) : (
                  <button type="button" onClick={() => editFileRef.current?.click()} disabled={isUploading}
                    className="w-24 h-32 rounded border-2 border-dashed border-muted-foreground/30 flex flex-col items-center justify-center gap-1 hover:border-primary/50 transition-colors">
                    {isUploading ? <Loader2 className="size-5 animate-spin text-muted-foreground" /> : (<><Camera className="size-5 text-muted-foreground" /><span className="text-[10px] text-muted-foreground">표지</span></>)}
                  </button>
                )}
                {ef.cover_image && (
                  <Button variant="ghost" size="sm" className="text-xs h-7" onClick={() => editFileRef.current?.click()} disabled={isUploading}>직접 업로드</Button>
                )}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="text-xs h-7 px-2"
                  onClick={handleSearchCovers}
                  disabled={isSearchingCover || !ef.title.trim()}
                >
                  {isSearchingCover ? <Loader2 className="size-3 mr-1 animate-spin" /> : <Search className="size-3 mr-1" />}
                  표지 검색
                </Button>
              </div>
              {/* 기본 정보 */}
              <div className="flex-1 space-y-2.5 min-w-0">
                <div className="space-y-1">
                  <label className="text-sm font-medium">도서명 *</label>
                  <Input value={ef.title} onChange={(e) => setEf((p) => ({ ...p, title: e.target.value }))} className="h-10" />
                </div>
                <div className="space-y-1">
                  <label className="text-sm font-medium">저자</label>
                  <Input value={ef.author} onChange={(e) => setEf((p) => ({ ...p, author: e.target.value }))} className="h-10" />
                </div>
                <div className="space-y-1">
                  <label className="text-sm font-medium">출판사</label>
                  <Input value={ef.publisher} onChange={(e) => setEf((p) => ({ ...p, publisher: e.target.value }))} className="h-10" />
                </div>
              </div>
            </div>

            {/* 표지 자동 검색 결과 */}
            {(isSearchingCover || coverSearchDone) && (
              <div className="rounded-lg border bg-muted/30 p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-muted-foreground">
                    표지 검색 결과 (클릭하면 적용)
                  </span>
                  <button
                    type="button"
                    className="text-xs text-muted-foreground hover:text-foreground"
                    onClick={() => { setCoverCandidates([]); setCoverSearchDone(false); }}
                  >
                    닫기
                  </button>
                </div>
                {isSearchingCover ? (
                  <div className="flex items-center justify-center py-4 text-xs text-muted-foreground gap-2">
                    <Loader2 className="size-4 animate-spin" />
                    표지를 찾는 중...
                  </div>
                ) : coverCandidates.length === 0 ? (
                  <p className="text-xs text-muted-foreground text-center py-3">
                    검색된 표지가 없습니다. 직접 업로드해 주세요.
                  </p>
                ) : (
                  <div className="grid grid-cols-4 gap-2 max-h-48 overflow-y-auto">
                    {coverCandidates.map((c) => {
                      const selected = ef.cover_image === c.cover_url;
                      return (
                        <button
                          key={c.cover_url}
                          type="button"
                          onClick={() => setEf((p) => ({ ...p, cover_image: c.cover_url }))}
                          className={`flex flex-col items-center gap-1 rounded border p-1 text-left transition-colors ${
                            selected ? "border-primary bg-primary/10 ring-1 ring-primary" : "bg-background hover:border-primary/50"
                          }`}
                          title={`${c.title} (${c.authors || "-"}) - ${c.source}`}
                        >
                          <img src={c.cover_url} alt={c.title} className="w-full h-20 object-cover rounded-sm" />
                          <span className="text-[10px] leading-tight line-clamp-1 w-full text-center text-muted-foreground">
                            {c.source}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-sm font-medium">서가</label>
                <select
                  value={ef.location_group}
                  onChange={(e) => setEf((p) => ({ ...p, location_group: e.target.value }))}
                  className="w-full h-10 rounded-md border bg-background px-3 text-sm"
                >
                  <option value="">선택 안 함</option>
                  {shelfNames.map((n) => <option key={n} value={n}>{n}</option>)}
                  {ef.location_group && !shelfNames.includes(ef.location_group) && (
                    <option value={ef.location_group}>{ef.location_group}</option>
                  )}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-sm font-medium">상세 위치</label>
                <Input value={ef.location_detail} onChange={(e) => setEf((p) => ({ ...p, location_detail: e.target.value }))} className="h-10" placeholder="예: A-3" />
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-sm font-medium">설명</label>
              <textarea value={ef.description} onChange={(e) => setEf((p) => ({ ...p, description: e.target.value }))} className="w-full min-h-24 rounded-md border bg-background px-3 py-2 text-sm" />
            </div>

            {editError && <p className="text-sm text-destructive">{editError}</p>}

            <div className="flex gap-3">
              <Button variant="outline" className="flex-1 h-11" onClick={() => setEditOpen(false)} disabled={isSaving}>취소</Button>
              <Button className="flex-1 h-11 font-semibold" onClick={handleSaveEdit} disabled={isSaving || !ef.title.trim()}>
                {isSaving ? <Loader2 className="size-4 mr-1 animate-spin" /> : null}저장
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
