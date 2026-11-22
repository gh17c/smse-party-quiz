begin;

create schema if not exists quiz_admin_private;
revoke all on schema quiz_admin_private from public, anon, authenticated;

create table if not exists quiz_admin_private.administrators (
  user_id uuid primary key references auth.users (id) on delete cascade
);
alter table quiz_admin_private.administrators enable row level security;
revoke all on quiz_admin_private.administrators from public, anon, authenticated;

create or replace function quiz_admin_private.require_administrator()
returns void
language plpgsql stable security invoker
set search_path = ''
as $$
begin
  if not exists (
    select 1 from quiz_admin_private.administrators
    where user_id = auth.uid()
  ) then
    raise insufficient_privilege using message = 'Administrator access required';
  end if;
end
$$;
revoke all on function quiz_admin_private.require_administrator() from public, anon, authenticated;

create or replace function public.quiz_admin_students(search_text text, page_index integer)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
begin
  perform quiz_admin_private.require_administrator();
  if page_index is null or page_index not between 0 and 100000 then
    raise invalid_parameter_value using message = 'Invalid page';
  end if;

  return (
    with student_list as (
      select u.id as user_id, split_part(u.email, '@', 1) as student_id,
        coalesce(u.raw_user_meta_data ->> 'full_name', u.raw_user_meta_data ->> 'name', '') as full_name
      from auth.users u
      where split_part(u.email, '@', 2) = 'students.smse-party-quiz.invalid'
        and not exists (select 1 from quiz_admin_private.administrators a where a.user_id = u.id)
    ), matches as (
      select * from student_list s
      where strpos(lower(s.student_id), lower(left(trim(coalesce(search_text, '')), 64))) > 0
         or strpos(lower(s.full_name), lower(left(trim(coalesce(search_text, '')), 64))) > 0
         or trim(coalesce(search_text, '')) = ''
    ), student_page as (
      select * from matches order by student_id, user_id limit 25 offset page_index * 25
    ), summaries as (
      select s.*, h.attempts, h.test_attempts, h.last_completed_at, latest.score as latest_test_score
      from student_page s
      cross join lateral (
        select count(*) as attempts, count(*) filter (where q.mode = 'test') as test_attempts,
          max(q.completed_at) as last_completed_at
        from public.quiz_history q where q.user_id = s.user_id
      ) h
      left join lateral (
        select q.score from public.quiz_history q
        where q.user_id = s.user_id and q.mode = 'test'
        order by q.completed_at desc, q.id desc limit 1
      ) latest on true
    )
    select jsonb_build_object(
      'total', (select count(*) from matches),
      'students', coalesce((select jsonb_agg(to_jsonb(s) order by s.student_id, s.user_id) from summaries s), '[]'::jsonb)
    )
  );
end
$$;

create or replace function public.quiz_admin_attempts(student_user_id uuid, mode_filter text, page_index integer)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
begin
  perform quiz_admin_private.require_administrator();
  if page_index is null or page_index not between 0 and 100000
     or mode_filter is null or mode_filter not in ('all', 'test', 'practice', 'mistakes') then
    raise invalid_parameter_value using message = 'Invalid filter';
  end if;

  return (
    with matches as (
      select q.id, q.mode, q.topic, q.score, q.total, q.question_count, q.correct_count, q.completed_at
      from public.quiz_history q
      join auth.users u on u.id = q.user_id
      where q.user_id = student_user_id
        and split_part(u.email, '@', 2) = 'students.smse-party-quiz.invalid'
        and not exists (select 1 from quiz_admin_private.administrators a where a.user_id = u.id)
        and (mode_filter = 'all' or q.mode = mode_filter)
    ), attempt_page as (
      select * from matches order by completed_at desc, id desc limit 25 offset page_index * 25
    )
    select jsonb_build_object(
      'total', (select count(*) from matches),
      'attempts', coalesce((select jsonb_agg(to_jsonb(a) - 'id' order by a.completed_at desc, a.id desc)
                           from attempt_page a), '[]'::jsonb)
    )
  );
end
$$;

revoke all on function public.quiz_admin_students(text, integer) from public, anon, authenticated;
revoke all on function public.quiz_admin_attempts(uuid, text, integer) from public, anon, authenticated;
grant execute on function public.quiz_admin_students(text, integer) to authenticated;
grant execute on function public.quiz_admin_attempts(uuid, text, integer) to authenticated;

notify pgrst, 'reload schema';
commit;
