-- Run as database owner. All data changes, including audit events, are rolled back.
begin;
do $test$
declare
  teacher record;
  student uuid := gen_random_uuid();
  src uuid := gen_random_uuid();
  dest uuid := gen_random_uuid();
  archive uuid := gen_random_uuid();
  attempts integer := 0;
  events text[];
  previous_actor text;
begin
  insert into public.courses (id, name, active) values
    (src, 'QA-a-' || src, true), (dest, 'QA-b-' || dest, true), (archive, 'QA-c-' || archive, false);
  for teacher in select u.id, u.email from auth.users u join public.teacher_access t
    on lower(u.email) = lower(t.email) where t.active order by u.id
  loop
    attempts := attempts + 1;
    perform set_config('request.jwt.claims', json_build_object('role','authenticated','sub',teacher.id,'email',teacher.email)::text,true);
    set local role authenticated;
    if not public.is_approved_teacher() then raise exception 'teacher not recognized'; end if;
    student := gen_random_uuid();
    insert into public.students (id, course_id, name, active) values (student, src, 'QA enrollment', true);
    if public.start_attendance(src, current_date - 1, '10:00') <> 1 then raise exception 'missing initial mark'; end if;
    update public.attendance_logs set notes = 'QA note' where student_id = student;
    update public.students set active = false, left_at = '2000-01-01' where id = student and revision = 0;
    if not exists(select from public.students where id = student and course_id = src and not active
        and left_at >= transaction_timestamp() and revision = 1) then raise exception 'departure timestamp'; end if;
    if public.start_attendance(src, current_date, '10:00') <> 0 then raise exception 'marked leaver'; end if;
    update public.students set active = true, left_at = null where id = student and revision = 0;
    if found then raise exception 'stale write'; end if;
    begin
      insert into public.attendance_logs(student_id,course_id,date,time,status) values(student,src,current_date,'10:00','Present');
      raise exception 'stale mark accepted';
    exception when check_violation then null; end;
    update public.attendance_logs set status = 'Late' where student_id = student and course_id = src;
    update public.students set active = true, left_at = null where id = student and revision = 1;
    if public.start_attendance(src, current_date, '10:00') <> 1 then raise exception 'missing rejoin'; end if;
    begin
      update public.students set course_id = archive where id = student;
      raise exception 'archived transfer accepted';
    exception when check_violation then null; end;
    begin
      insert into public.students(id,course_id,name,active) values(gen_random_uuid(),archive,'QA',true);
      raise exception 'archived insert accepted';
    exception when check_violation then null; end;
    update public.students set name = 'QA enrollment edited' where id = student;
    update public.students set course_id = dest where id = student;
    update public.students set active = false where id = student;
    update public.students set active = true where id = student;
    update public.students set name = name where id = student;
    if (select count(*) from public.attendance_logs where student_id = student and course_id = src) <> 2
       or not exists(select from public.attendance_logs where student_id = student and date = current_date - 1
        and course_id = src and notes = 'QA note' and status = 'Late') then raise exception 'lost history'; end if;
    select array_agg(action order by changed_at) into events from public.student_changes
      where student_id = student and actor_id = teacher.id and actor = teacher.email and changed_at >= transaction_timestamp();
    if events is distinct from array['created','left','rejoined','edited','transferred','deactivated','activated']
       or not exists(select from public.student_changes where student_id = student and action = 'transferred'
        and from_course_id = src and to_course_id = dest and from_course = 'QA-a-' || src and to_course = 'QA-b-' || dest
        and changed_fields = array['course_id']) then raise exception 'audit mismatch %', events; end if;
    if previous_actor is not null and not exists(select from public.student_changes
        where actor = previous_actor and to_course_id = dest) then raise exception 'history not shared'; end if;
    previous_actor := teacher.email;
    begin
      update public.student_changes set actor = 'QA' where student_id = student;
      raise exception 'history writable';
    exception when insufficient_privilege then null; end;
    reset role;
  end loop;
  if attempts < 2 then raise exception 'need at least two teacher accounts'; end if;
  perform set_config('request.jwt.claims', json_build_object('role','authenticated','sub',gen_random_uuid(),'email','qa-denied@example.invalid')::text,true);
  set local role authenticated;
  if exists(select from public.student_changes where student_id = student) then raise exception 'history public'; end if;
  reset role;
  if has_table_privilege('anon','public.student_changes','SELECT')
     or has_table_privilege('authenticated','public.student_changes','INSERT,UPDATE,DELETE,TRUNCATE')
     then raise exception 'excess grants'; end if;
end;
$test$;
select 'enrollment checks passed' as result, count(*) as test_events, count(distinct actor_id) as test_teachers
  from public.student_changes where changed_at >= transaction_timestamp();
rollback;
