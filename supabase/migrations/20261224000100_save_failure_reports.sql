-- #127 저장 실패 알리기(2026-11-26 회의, 11-27 원준 확인). 학생이 "개발자에게 알리기"를 누르면 과목·거절 사유·앱 버전·시각만 남긴다.
-- 누구인지는 남기지 않는다: reporter는 서버 비밀키로 만든 하루짜리 표시라 날이 바뀌면 달라지고, 표만 보고 계정을 찾을 수 없다.
-- 같은 실패의 연속 전송과 하루 한도를 막는 데만 쓴다.
create table public.save_failure_reports (
  id bigint generated always as identity primary key,
  course_key text not null check (char_length(course_key) between 3 and 300),
  reason text not null check (char_length(reason) between 1 and 200),
  app_version text not null check (char_length(app_version) between 1 and 40),
  reporter text not null check (reporter ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  -- 같은 학생이 같은 날 같은 과목의 같은 사유를 여러 번 보내도 한 줄만 남는다.
  unique (reporter, course_key, reason)
);
comment on table public.save_failure_reports is '저장 실패 알리기(#127). 서버 함수(report_save_failure)로만 쓰고, 대시보드에서 읽는다.';

-- 표에는 아무 역할도 직접 닿지 않는다. 아래 security definer 함수만 쓴다.
revoke all on table public.save_failure_reports from public, anon, authenticated, service_role;
alter table public.save_failure_reports enable row level security;

-- 남겼거나 이미 있으면 true, 하루 한도(20건)를 넘으면 false.
create function public.report_save_failure(p_reporter text, p_course_key text, p_reason text, p_app_version text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(p_reporter, 127));
  if exists (select 1 from public.save_failure_reports where reporter = p_reporter and course_key = p_course_key and reason = p_reason) then
    return true;
  end if;
  if (select count(*) from public.save_failure_reports where reporter = p_reporter) >= 20 then
    return false;
  end if;
  insert into public.save_failure_reports (reporter, course_key, reason, app_version) values (p_reporter, p_course_key, p_reason, p_app_version);
  return true;
end;
$$;
revoke all on function public.report_save_failure(text, text, text, text) from public, anon, authenticated;
grant execute on function public.report_save_failure(text, text, text, text) to service_role;
