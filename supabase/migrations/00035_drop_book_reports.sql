-- 독서록(북리포트) 기능 제거
-- CASCADE를 쓰지 않음: 예상하지 못한 의존 항목이 있으면 실패하도록 함
DROP VIEW IF EXISTS public.book_ratings;
DROP TABLE IF EXISTS public.book_reports;
DELETE FROM public.library_settings WHERE key = 'jelly_report';
