"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Loader2, CameraOff, AlertTriangle, CheckCircle2, Info } from "lucide-react";

export type CameraScanOutcome = { tone: "ok" | "info" | "error"; title?: string; message: string };

type Scanner = {
  pause: (v?: boolean) => void;
  resume: () => void;
  stop: () => Promise<void>;
};

// 브라우저 내장 바코드 인식기 (안드로이드 크롬 등). 타입 정의가 없어 필요한 만큼만 선언
type NativeDetector = { detect: (src: CanvasImageSource) => Promise<{ rawValue: string }[]> };
type NativeDetectorCtor = {
  new (opts: { formats: string[] }): NativeDetector;
  getSupportedFormats?: () => Promise<string[]>;
};

const SAME_CODE_MS = 3000; // 같은 책을 연달아 인식하지 않도록
const RESULT_MS = 900; // 성공 결과를 잠깐 보여주고 다음 책
const NATIVE_SCAN_MS = 200; // 내장 인식기로 원본 화질 프레임을 읽는 간격
const ZOOM_STEPS = [1, 2, 3];

// 휴대폰 카메라 연속 스캔: 인식하면 바로 onScan 처리 → 결과 잠깐 표시 → 다음 책.
// 실패는 직접 확인하고 넘어가도록 멈춘다.
//
// 인식률 보완 (회원카드 QR이 카드·폰에 따라 잘 안 읽히던 문제)
// - html5-qrcode는 인식 영역(qrbox)을 '화면 크기(CSS px)'로 줄여서 읽는다. 예전 QR 영역은 높이 ~130px로 납작해서
//   카드를 멀리 들어야 했고, 19.5mm QR이 칸당 3~4px 정도로만 찍혀 카드(무늬)·인쇄 상태에 따라 실패.
//   → QR 모드는 정사각형으로 크게.
// - 가까이 초점을 못 잡는 폰(최소 초점거리가 긴 아이폰 등)용 확대(2배/3배). QR 모드는 지원되면 2배로 시작.
// - 내장 인식기(BarcodeDetector)가 있으면 줄이지 않은 원본 프레임도 따로 읽음.
// - 연속 자동초점 요청, 좌우반전 재시도 끔(카드·책은 뒤집혀 보이지 않음 → 그만큼 더 자주 읽음).
export function CameraScan({
  onScan,
  onClose,
  qr = false,
}: {
  onScan: (code: string) => Promise<CameraScanOutcome>;
  onClose: () => void;
  /** 회원카드 QR도 함께 인식 (키오스크) */
  qr?: boolean;
}) {
  const elId = useRef(`camera-scan-${Math.random().toString(36).slice(2)}`).current;
  const scannerRef = useRef<Scanner | null>(null);
  const busyRef = useRef(false);
  const lastRef = useRef<{ code: string; at: number }>({ code: "", at: 0 });
  const onScanRef = useRef(onScan);
  const [shown, setShown] = useState<{ barcode: string; outcome: CameraScanOutcome | null } | null>(null);
  const [cameraError, setCameraError] = useState(false);
  const [zoom, setZoom] = useState<{ value: number; steps: number[] } | null>(null);

  useEffect(() => {
    onScanRef.current = onScan;
  }, [onScan]);

  useEffect(() => {
    let cancelled = false;
    let nativeTimer: ReturnType<typeof setTimeout> | undefined;

    (async () => {
      try {
        const { Html5Qrcode, Html5QrcodeSupportedFormats } = await import("html5-qrcode");
        if (cancelled) return;
        const scanner = new Html5Qrcode(elId, {
          formatsToSupport: [
            Html5QrcodeSupportedFormats.EAN_13,
            Html5QrcodeSupportedFormats.EAN_8,
            Html5QrcodeSupportedFormats.CODE_128,
            Html5QrcodeSupportedFormats.CODE_39,
            ...(qr ? [Html5QrcodeSupportedFormats.QR_CODE] : []),
          ],
          useBarCodeDetectorIfSupported: true,
          verbose: false,
        });
        scannerRef.current = scanner as unknown as Scanner;
        await scanner.start(
          { facingMode: "environment" },
          {
            fps: 12,
            disableFlip: true,
            // 뒷카메라 + 연속 자동초점 (지원하지 않는 폰은 초점 설정만 무시됨)
            videoConstraints: {
              facingMode: "environment",
              advanced: [{ focusMode: "continuous" } as unknown as MediaTrackConstraintSet],
            },
            qrbox: (vw: number, vh: number) => {
              if (qr) {
                // 회원카드 QR + 책 바코드: 크게, 정사각형
                const side = Math.floor(Math.max(Math.min(vw, vh) * 0.85, 120));
                return { width: Math.min(side, vw), height: Math.min(side, vh) };
              }
              const width = Math.floor(Math.min(vw * 0.9, 480));
              return { width, height: Math.floor(Math.min(vh * 0.6, Math.max(width * 0.55, 130))) };
            },
          },
          (code: string) => handleDecode(code),
          () => {}
        );
        if (cancelled) return;

        const video = document.querySelector<HTMLVideoElement>(`#${elId} video`);
        const track = (video?.srcObject as MediaStream | null)?.getVideoTracks?.()[0];

        // 확대 (지원하는 폰만 버튼 표시)
        if (track) {
          try {
            const caps = (track.getCapabilities?.() ?? {}) as MediaTrackCapabilities & {
              zoom?: { min: number; max: number };
            };
            const range = caps.zoom;
            if (range && range.max > range.min) {
              const steps = ZOOM_STEPS.filter((z) => z >= range.min && z <= range.max);
              if (steps.length > 1) {
                let start = qr && steps.includes(2) ? 2 : steps[0];
                if (start !== 1) {
                  try {
                    await applyZoom(track, start);
                  } catch {
                    start = steps[0];
                  }
                }
                if (!cancelled) setZoom({ value: start, steps });
              }
            }
          } catch {
            /* 확대 미지원 */
          }
        }

        // 내장 인식기로 원본 프레임 읽기 (html5-qrcode는 화면 크기로 줄여서 읽음)
        const Detector = (window as unknown as { BarcodeDetector?: NativeDetectorCtor }).BarcodeDetector;
        if (video && Detector) {
          const wanted = ["ean_13", "ean_8", "code_128", "code_39", ...(qr ? ["qr_code"] : [])];
          let formats = wanted;
          try {
            const supported = await Detector.getSupportedFormats?.();
            if (supported) formats = wanted.filter((f) => supported.includes(f));
          } catch {
            /* 그대로 */
          }
          if (formats.length > 0 && !cancelled) {
            const detector = new Detector({ formats });
            const loop = async () => {
              if (cancelled) return;
              if (!busyRef.current && video.readyState >= 2 && !video.paused) {
                try {
                  const found = await detector.detect(video);
                  const code = found.find((b) => b.rawValue)?.rawValue;
                  if (code && !cancelled) handleDecode(code);
                } catch {
                  /* 다음 프레임 */
                }
              }
              nativeTimer = setTimeout(loop, NATIVE_SCAN_MS);
            };
            nativeTimer = setTimeout(loop, NATIVE_SCAN_MS);
          }
        }
      } catch {
        if (!cancelled) setCameraError(true);
      }
    })();
    return () => {
      cancelled = true;
      if (nativeTimer) clearTimeout(nativeTimer);
      scannerRef.current?.stop().catch(() => {});
      scannerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function applyZoom(track: MediaStreamTrack, value: number) {
    // 확대와 자동초점을 따로 넣어야 한쪽을 지원하지 않아도 다른 쪽은 적용됨
    return track.applyConstraints({
      advanced: [{ zoom: value } as unknown as MediaTrackConstraintSet, { focusMode: "continuous" } as unknown as MediaTrackConstraintSet],
    });
  }

  async function changeZoom(value: number) {
    const video = document.querySelector<HTMLVideoElement>(`#${elId} video`);
    const track = (video?.srcObject as MediaStream | null)?.getVideoTracks?.()[0];
    if (!track) return;
    try {
      await applyZoom(track, value);
      setZoom((z) => (z ? { ...z, value } : z));
    } catch {
      /* 무시 */
    }
  }

  async function handleDecode(raw: string) {
    const code = raw.trim();
    const now = Date.now();
    if (!code || busyRef.current) return;
    if (code === lastRef.current.code && now - lastRef.current.at < SAME_CODE_MS) return;
    busyRef.current = true;
    lastRef.current = { code, at: now };
    try {
      scannerRef.current?.pause(true);
    } catch {
      /* 이미 멈춤 */
    }
    navigator.vibrate?.(60);
    setShown({ barcode: code, outcome: null });
    const outcome = await onScanRef.current(code);
    setShown({ barcode: code, outcome });
    if (outcome.tone !== "error") setTimeout(next, RESULT_MS);
  }

  function next() {
    setShown(null);
    lastRef.current.at = Date.now();
    busyRef.current = false;
    try {
      scannerRef.current?.resume();
    } catch {
      /* 이미 실행 중 */
    }
  }

  const outcome = shown?.outcome ?? null;

  return (
    <div className="rounded-xl border overflow-hidden bg-black">
      {cameraError ? (
        <div className="bg-background p-6 text-center space-y-3">
          <CameraOff className="size-10 mx-auto text-muted-foreground" />
          <p className="font-semibold">카메라를 켤 수 없어요</p>
          <p className="text-sm text-muted-foreground">브라우저 주소창의 카메라 권한을 허용한 뒤 다시 시도하세요. (https 주소에서만 동작해요)</p>
          <Button variant="outline" onClick={onClose}>닫기</Button>
        </div>
      ) : (
        <>
          <div className="relative">
            <div id={elId} className="w-full min-h-[260px]" />

            {shown && (
              <div className="absolute inset-0 bg-black/70 flex items-end sm:items-center justify-center p-3">
                <div className="w-full max-w-md rounded-2xl bg-background p-4 space-y-3 shadow-xl">
                  {!outcome ? (
                    <div className="flex items-center justify-center gap-2 py-6">
                      <Loader2 className="size-6 animate-spin text-primary" />
                      <span className="font-mono">{shown.barcode}</span>
                    </div>
                  ) : (
                    <>
                      <div className="flex items-start gap-2">
                        {outcome.tone === "ok" ? (
                          <CheckCircle2 className="size-6 text-green-600 shrink-0" />
                        ) : outcome.tone === "info" ? (
                          <Info className="size-6 text-sky-600 shrink-0" />
                        ) : (
                          <AlertTriangle className="size-6 text-destructive shrink-0" />
                        )}
                        <div className="min-w-0">
                          {outcome.title && <p className="font-bold line-clamp-2">{outcome.title}</p>}
                          <p className={outcome.tone === "error" ? "text-destructive font-semibold" : "text-sm"}>{outcome.message}</p>
                        </div>
                      </div>
                      {outcome.tone === "error" && (
                        <Button className="w-full h-12 text-base" onClick={next}>{qr ? "다시 찍기" : "다음 책 찍기"}</Button>
                      )}
                    </>
                  )}
                </div>
              </div>
            )}

            <div className="absolute top-2 right-2">
              <Button size="sm" variant="secondary" onClick={onClose}>카메라 끄기</Button>
            </div>

            {zoom && !shown && (
              <div className="absolute bottom-2 left-1/2 -translate-x-1/2 flex gap-1 rounded-full bg-black/55 p-1">
                {zoom.steps.map((z) => (
                  <button
                    key={z}
                    type="button"
                    onClick={() => changeZoom(z)}
                    className={`min-w-11 h-9 rounded-full px-2 text-sm font-semibold ${
                      zoom.value === z ? "bg-white text-black" : "text-white"
                    }`}
                  >
                    {z}배
                  </button>
                ))}
              </div>
            )}
          </div>
          <p className="bg-background px-3 py-2 text-xs text-muted-foreground">
            {qr
              ? "카드를 네모 안에 크게 비추세요. 흐리면 조금 떨어뜨리거나 확대를 바꿔 보고, 코팅 빛 반사가 생기면 살짝 기울이세요."
              : "바코드를 네모 안에 비추세요. 흐리면 조금 떨어뜨리거나 확대를 바꿔 보세요."}
          </p>
        </>
      )}
    </div>
  );
}
