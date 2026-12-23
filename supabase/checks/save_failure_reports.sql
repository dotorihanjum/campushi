-- #127 저장 실패 알리기 검사. 검사용 빈 DB에 roles → 모든 마이그레이션을 적용한 뒤 실행한다. 운영 DB에서 실행하지 않는다. 모두 롤백한다.
begin;
set local role service_role;
do $$
declare
  a constant text := repeat('a', 64);
  b constant text := repeat('b', 64);
begin
  -- 1. 같은 실패를 두 번 보내도 성공으로 답한다(한 줄만 남는지는 아래에서 본다).
  if not public.report_save_failure(a, 'khu-cse|이산구조', '사유', 'abc1234') then raise exception '알리기가 저장되지 않음'; end if;
  if not public.report_save_failure(a, 'khu-cse|이산구조', '사유', 'abc1234') then raise exception '같은 알리기가 거부됨'; end if;
  -- 2. 하루 한도 20건. 이미 보낸 것은 한도를 넘은 뒤에도 성공이고, 다른 학생에게는 영향이 없다.
  for i in 2..20 loop
    if not public.report_save_failure(a, 'khu-cse|이산구조', '사유 ' || i, 'abc1234') then raise exception '한도 안인데 거부됨: %', i; end if;
  end loop;
  if public.report_save_failure(a, 'khu-cse|이산구조', '사유 21', 'abc1234') then raise exception '하루 한도가 없음'; end if;
  if not public.report_save_failure(a, 'khu-cse|이산구조', '사유', 'abc1234') then raise exception '이미 보낸 알리기가 한도에 막힘'; end if;
  if not public.report_save_failure(b, 'khu-cse|이산구조', '사유', 'abc1234') then raise exception '다른 학생이 막힘'; end if;
  raise notice '통과: 중복은 한 번만, 하루 20건 한도';
  -- 3. 표시가 아닌 값(계정 id, 이메일 등)이나 너무 긴 사유는 들어가지 않는다.
  begin
    perform public.report_save_failure('student@example.test', 'khu-cse|이산구조', '사유', 'abc1234');
    raise exception '표시가 아닌 값이 통과함';
  exception when check_violation then null; end;
  begin
    perform public.report_save_failure(b, 'khu-cse|이산구조', repeat('가', 201), 'abc1234');
    raise exception '긴 사유가 통과함';
  exception when check_violation then null; end;
  raise notice '통과: 잘못된 값 거부';
end;
$$;
reset role;
do $$ begin
  if (select count(*) from public.save_failure_reports where reporter = repeat('a', 64)) <> 20 then raise exception '남은 줄 수가 다름'; end if;
  if exists (select 1 from unnest(array['anon', 'authenticated', 'service_role']) r, unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE']) p
             where has_table_privilege(r, 'public.save_failure_reports', p)) then raise exception '표에 직접 닿는 역할이 있음'; end if;
  if has_function_privilege('anon', 'public.report_save_failure(text,text,text,text)', 'execute')
     or has_function_privilege('authenticated', 'public.report_save_failure(text,text,text,text)', 'execute') then raise exception '알리기 함수 노출'; end if;
  raise notice '통과: 표는 함수로만, 브라우저 역할에는 권한 없음';
end $$;
rollback;
