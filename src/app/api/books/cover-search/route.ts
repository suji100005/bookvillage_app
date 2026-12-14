import { NextRequest, NextResponse } from "next/server";

export type CoverCandidate = {
  source: "Open Library" | "Apple Books" | "Google Books";
  title: string;
  authors: string;
  cover_url: string;
  isbn: string;
};

function normalizeAuthor(author: string): string {
  const a = author.trim();
  if (a.includes(",")) {
    const [last, first] = a.split(",", 2).map((s) => s.trim());
    if (first) return `${first} ${last}`;
  }
  return a;
}

async function fetchJson<T>(url: string, timeoutMs = 6000): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { "User-Agent": "EnglishBudLibrary/1.0" },
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function searchOpenLibrary(title: string, author: string): Promise<CoverCandidate[]> {
  const params = new URLSearchParams({
    title,
    limit: "6",
    fields: "title,author_name,cover_i,isbn",
  });
  if (author) params.set("author", normalizeAuthor(author));
  const data = await fetchJson<{
    docs?: { title?: string; author_name?: string[]; cover_i?: number; isbn?: string[] }[];
  }>(`https://openlibrary.org/search.json?${params.toString()}`);

  const seen = new Set<number>();
  const results: CoverCandidate[] = [];
  for (const doc of data?.docs ?? []) {
    if (!doc.cover_i || seen.has(doc.cover_i)) continue;
    seen.add(doc.cover_i);
    const isbns = doc.isbn ?? [];
    const isbn13 = isbns.find((x) => x.length === 13) ?? isbns[0] ?? "";
    results.push({
      source: "Open Library",
      title: doc.title ?? "",
      authors: (doc.author_name ?? []).slice(0, 2).join(", "),
      cover_url: `https://covers.openlibrary.org/b/id/${doc.cover_i}-M.jpg`,
      isbn: isbn13,
    });
  }
  return results;
}

async function searchAppleBooks(title: string, author: string): Promise<CoverCandidate[]> {
  const term = author ? `${title} ${normalizeAuthor(author)}` : title;
  const params = new URLSearchParams({ media: "ebook", limit: "6", term });
  const data = await fetchJson<{
    results?: { trackName?: string; artistName?: string; artworkUrl100?: string }[];
  }>(`https://itunes.apple.com/search?${params.toString()}`);

  const results: CoverCandidate[] = [];
  for (const item of data?.results ?? []) {
    if (!item.artworkUrl100) continue;
    results.push({
      source: "Apple Books",
      title: item.trackName ?? "",
      authors: item.artistName ?? "",
      cover_url: item.artworkUrl100.replace("100x100bb", "400x400bb"),
      isbn: "",
    });
  }
  return results;
}

async function searchGoogleBooks(title: string, author: string): Promise<CoverCandidate[]> {
  const normAuth = normalizeAuthor(author);
  const lastToken = normAuth.split(/\s+/).pop() ?? "";
  const q = lastToken ? `intitle:${title} inauthor:${lastToken}` : `intitle:${title}`;
  const params = new URLSearchParams({ q, maxResults: "5", printType: "books" });
  const data = await fetchJson<{
    items?: {
      volumeInfo?: {
        title?: string;
        authors?: string[];
        imageLinks?: { thumbnail?: string; smallThumbnail?: string };
        industryIdentifiers?: { type?: string; identifier?: string }[];
      };
    }[];
  }>(`https://www.googleapis.com/books/v1/volumes?${params.toString()}`);

  const results: CoverCandidate[] = [];
  for (const item of data?.items ?? []) {
    const vi = item.volumeInfo;
    const rawThumb = vi?.imageLinks?.thumbnail ?? vi?.imageLinks?.smallThumbnail;
    if (!rawThumb) continue;
    const cover_url = rawThumb.replace(/^http:\/\//, "https://").replace("&edge=curl", "");
    const ids = vi?.industryIdentifiers ?? [];
    const isbn =
      ids.find((x) => x.type === "ISBN_13")?.identifier ??
      ids.find((x) => x.type === "ISBN_10")?.identifier ??
      "";
    results.push({
      source: "Google Books",
      title: vi?.title ?? "",
      authors: (vi?.authors ?? []).slice(0, 2).join(", "),
      cover_url,
      isbn,
    });
  }
  return results;
}

export async function GET(req: NextRequest) {
  const title = (req.nextUrl.searchParams.get("title") ?? "").trim();
  const author = (req.nextUrl.searchParams.get("author") ?? "").trim();
  if (!title) {
    return NextResponse.json({ candidates: [] });
  }

  const [ol, ab, gb] = await Promise.all([
    searchOpenLibrary(title, author),
    searchAppleBooks(title, author),
    searchGoogleBooks(title, author),
  ]);

  // If author-filtered Open Library returned nothing, retry title-only
  const olFinal = ol.length > 0 || !author ? ol : await searchOpenLibrary(title, "");

  const seenUrls = new Set<string>();
  const candidates: CoverCandidate[] = [];
  for (const c of [...olFinal, ...ab, ...gb]) {
    if (seenUrls.has(c.cover_url)) continue;
    seenUrls.add(c.cover_url);
    candidates.push(c);
    if (candidates.length >= 12) break;
  }

  return NextResponse.json({ candidates });
}
