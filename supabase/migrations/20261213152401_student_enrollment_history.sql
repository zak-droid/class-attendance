-- Existing inactive rows may be temporary suspensions. Only explicit departures get a timestamp.
alter table public.students
  add column left_at timestamptz,
  add column revision integer not null default 0,
  add constraint students_departure_requires_inactive check (not active or left_at is null);

-- Snapshots are independent of future course renames. Do not copy student contact details.
create table public.student_changes (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null,
  changed_at timestamptz not null default clock_timestamp(),
  actor_id uuid,
  actor text not null,
  action text not null check (action in ('created','edited','transferred','left','rejoined','activated','deactivated')),
  from_course_id uuid,
  from_course text,
  to_course_id uuid not null,
  to_course text not null,
  changed_fields text[] not null
);
create index student_changes_student_time on public.student_changes(student_id, changed_at desc, id desc);
alter table public.student_changes enable row level security;
revoke all on public.student_changes from public, anon, authenticated;
grant select on public.student_changes to authenticated;
create policy "Approved teachers can view student history" on public.student_changes
  for select to authenticated using ((select public.is_approved_teacher()));

create schema if not exists attendance_private;
revoke all on schema attendance_private from public, anon, authenticated;

create function attendance_private.validate_enrollment() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' or new.course_id is distinct from old.course_id or (new.active and not old.active) then
    perform 1 from public.courses where id = new.course_id and active for share;
    if not found then
      raise exception 'לא ניתן לשייך תלמיד לכיתה בארכיון. יש לבחור כיתה פעילה.' using errcode = '23514';
    end if;
  end if;

  if tg_op = 'INSERT' then
    new.revision := 0;
    new.left_at := null;
    return new;
  end if;
  if new.id is distinct from old.id then
    raise exception 'לא ניתן לשנות את מזהה התלמיד.' using errcode = '23514';
  end if;
  if new.course_id is distinct from old.course_id and
     (old.left_at is not null or new.left_at is not null or old.active <> new.active) then
    raise exception 'יש לבצע שינוי מצב והעברה בין כיתות בנפרד. לאחר עזיבה יש לחזור לקורס לפני העברה.' using errcode = '23514';
  end if;
  if new.active and new.left_at is not null then
    raise exception 'התלמיד עזב את הקורס. לחזרה יש לבחור באפשרות חזרה לקורס.' using errcode = '23514';
  elsif not new.active and old.left_at is not null then
    new.left_at := old.left_at;
  elsif new.left_at is not null then
    new.left_at := clock_timestamp();
  end if;

  new.revision := old.revision;
  if (new.name,new.email,new.course_id,new.active,new.left_at)
     is distinct from (old.name,old.email,old.course_id,old.active,old.left_at) then
    new.revision := old.revision + 1;
  end if;
  return new;
end;
$$;

-- AFTER runs only for the actual write, including legacy clients using INSERT ON CONFLICT.
create function attendance_private.record_student_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  event_type text;
  fields text[];
begin
  if tg_op = 'INSERT' then
    event_type := 'created';
    fields := '{}';
  else
    if new.revision = old.revision then return null; end if;
    event_type := case
      when old.course_id <> new.course_id then 'transferred'
      when new.left_at is not null and old.left_at is null then 'left'
      when new.active and old.left_at is not null then 'rejoined'
      when new.active <> old.active then case when new.active then 'activated' else 'deactivated' end
      else 'edited' end;
    fields := array_remove(array[
      case when new.name is distinct from old.name then 'name' end,
      case when new.email is distinct from old.email then 'email' end,
      case when new.course_id <> old.course_id then 'course_id' end,
      case when new.active <> old.active then 'active' end,
      case when new.left_at is distinct from old.left_at then 'left_at' end
    ],null);
  end if;
  insert into public.student_changes
    (student_id, actor_id, actor, action, from_course_id, from_course, to_course_id, to_course, changed_fields)
  values
    (new.id, auth.uid(), coalesce(nullif(auth.jwt()->>'email',''), auth.uid()::text, session_user::text), event_type,
     old.course_id, (select name from public.courses where id = old.course_id),
     new.course_id, (select name from public.courses where id = new.course_id), fields);
  return null;
end;
$$;

-- A stale open lesson cannot enroll a departed student. Existing marks remain editable.
create function attendance_private.validate_new_mark() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.students
    where id = new.student_id and course_id = new.course_id and active for share;
  if not found then
    raise exception 'התלמיד אינו פעיל בכיתה הזו. יש לרענן את הרשימה.' using errcode = '23514';
  end if;
  return null;
end;
$$;
revoke all on function attendance_private.validate_enrollment() from public, anon, authenticated;
revoke all on function attendance_private.record_student_change() from public, anon, authenticated;
revoke all on function attendance_private.validate_new_mark() from public, anon, authenticated;
create trigger validate_enrollment before insert or update on public.students
  for each row execute function attendance_private.validate_enrollment();
create trigger record_student_change after insert or update on public.students
  for each row execute function attendance_private.record_student_change();
create trigger validate_new_mark after insert on public.attendance_logs
  for each row execute function attendance_private.validate_new_mark();

notify pgrst, 'reload schema';
