"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ScanBarcode, BookOpen } from "lucide-react";
import { cn } from "@/lib/utils";

export function BottomNav() {
  const pathname = usePathname();
  const isRentActive = pathname.startsWith("/rent");
  const isBooksActive = pathname.startsWith("/books");

  return (
    <nav className="shrink-0 border-t bg-card relative">
      <ul className="flex items-end">
        {/* 도서 */}
        <li className="flex-1">
          <Link
            href="/books"
            className={cn(
              "flex flex-col items-center gap-[0.3vh] py-[1.5vh] transition-colors",
              isBooksActive
                ? "text-primary font-semibold"
                : "text-muted-foreground"
            )}
          >
            <BookOpen className="size-[clamp(1.4rem,3.2vw,2.2rem)]" />
            <span className="text-[clamp(0.8rem,1.8vw,1.1rem)]">도서</span>
          </Link>
        </li>

        {/* 대여하기 - 가운데 동그란 버튼 */}
        <li className="flex-1 flex justify-center">
          <Link
            href="/rent"
            className="flex flex-col items-center -mt-[clamp(2rem,5vw,3.5rem)] relative"
          >
            <div
              className={cn(
                "size-[clamp(4rem,9vw,5.5rem)] rounded-[1.6rem] flex items-center justify-center transition-transform border-4 border-card",
                isRentActive
                  ? "bg-primary text-primary-foreground scale-105"
                  : "bg-primary/90 text-primary-foreground"
              )}
            >
              <ScanBarcode className="size-[clamp(1.6rem,4vw,2.6rem)]" />
            </div>
            <span
              className={cn(
                "text-[clamp(0.8rem,1.8vw,1.1rem)] mt-[0.5vh] transition-colors",
                isRentActive
                  ? "text-primary font-semibold"
                  : "text-muted-foreground"
              )}
            >
              대여하기
            </span>
          </Link>
        </li>

      </ul>
    </nav>
  );
}
