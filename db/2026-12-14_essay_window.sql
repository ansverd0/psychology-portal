-- Окно эссе: когда участнику доступны четыре вопроса.
-- Правило METHOD-FREEZE §6: эссе открывается на следующий день после последнего
-- экзамена группы и доступно 14 дней. Если дедлайнов ещё нет — запасное окно
-- 30.01–15.02 (закрывается 16.02 в 00:00 МСК).
-- Аддитивно: новые таблицы/колонки не нужны, только RPC.
-- Применение: node scripts/db-exec.mjs db/2026-12-14_essay_window.sql --dry-run
--             node scripts/db-exec.mjs db/2026-12-14_essay_window.sql

begin;

create or replace function public.essay_state(p_key text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_group text;
  v_course smallint;
  v_done boolean;
  v_last_exam timestamptz;
  v_open timestamptz;
  v_close timestamptz;
  v_source text;
begin
  select group_code, course, essay_done
    into v_group, v_course, v_done
    from users_profiles
   where user_key = p_key;
  if not found then
    raise exception 'unknown user_key';
  end if;

  -- Сначала срок для своей группы, затем — общий срок курса (group_code пустой).
  select max(due_at)
    into v_last_exam
    from deadlines
   where kind = 'exam'
     and due_at is not null
     and v_group is not null
     and group_code = v_group;

  if v_last_exam is null and v_course is not null then
    select max(due_at)
      into v_last_exam
      from deadlines
     where kind = 'exam'
       and due_at is not null
       and group_code is null
       and course = v_course;
  end if;

  if v_last_exam is not null then
    -- Календарный день после последнего экзамена, 00:00 по Москве.
    v_open := (
      (date_trunc('day', v_last_exam at time zone 'Europe/Moscow') + interval '1 day')
      at time zone 'Europe/Moscow'
    );
    v_close := v_open + interval '14 days';
    v_source := 'deadlines';
  else
    v_open := '2027-01-30 00:00:00'::timestamp at time zone 'Europe/Moscow';
    v_close := '2027-02-16 00:00:00'::timestamp at time zone 'Europe/Moscow';
    v_source := 'fallback';
  end if;

  return jsonb_build_object(
    'group_code', v_group,
    'course', v_course,
    'essay_done', v_done,
    'essay_submitted', v_done,
    'open_at', v_open,
    'close_at', v_close,
    'is_open', now() >= v_open and now() < v_close,
    'window_source', v_source,
    'server_now', now()
  );
end;
$$;

revoke all on function public.essay_state(text) from public;
grant execute on function public.essay_state(text) to anon, authenticated;

commit;
