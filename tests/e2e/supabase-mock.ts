const courses = [
  { id: "course-1", name: "מתמטיקה בדיקה", description: null, active: true },
  { id: "course-2", name: "מדעים בדיקה", description: null, active: true },
];
const students = [
  { id: "student-1", name: "יעל כהן", email: null, course_id: "course-1", active: true },
  { id: "student-2", name: "יעל לוי", email: null, course_id: "course-1", active: true },
  { id: "student-3", name: "נועה ברק", email: null, course_id: "course-2", active: true },
];
const attendance_logs = [
  { id: "log-1", student_id: "student-1", course_id: "course-1", date: "2026-10-25", time: "09:00", status: "Present", notes: null, marked_by: "e2e" },
  { id: "log-2", student_id: "student-2", course_id: "course-1", date: "2026-10-25", time: "09:00", status: "Absent", notes: null, marked_by: "e2e" },
];
const tables: Record<string, any[]> = { courses, students, attendance_logs, student_changes: [], app_records: courses.map(c => ({kind:'schedule', id:c.id, course_id:c.id, payload:{revision:'initial', updatedAt:'2026-10-26', meetings:[{id:`meeting-${c.id}`,date:'2026-10-26',topic:'מפגש בדיקה',status:'scheduled'}]}})) };
const saved = sessionStorage.getItem('e2e-database');
if (saved) for (const [name, rows] of Object.entries(JSON.parse(saved))) tables[name].splice(0, tables[name].length, ...(rows as any[]));
for (const student of tables.students) student.revision ??= 0;
const persist = () => sessionStorage.setItem('e2e-database', JSON.stringify(tables));
const session = { access_token: "e2e", user: { id: "e2e-user", email: sessionStorage.getItem('e2e-user-email') ?? "rotman555@gmail.com" } };

// Mirror the database triggers separately from the client so reloads and actor changes are observable.
function writeStudent(previous: any, values: any, actor = session.user.email) {
  const next = previous
    ? { ...previous, ...values }
    : { id: crypto.randomUUID(), active: true, ...values, left_at: null, revision: 0 };
  const destination = courses.find(c => c.id === next.course_id);
  const transferred = previous && previous.course_id !== next.course_id;
  if ((!previous || transferred || (!previous.active && next.active)) && !destination?.active) {
    return { data: null, error: { code: '23514', message: 'Course is archived' } };
  }
  const fields = previous ? ['name', 'email', 'course_id', 'active', 'left_at']
    .filter(key => (previous[key] ?? null) !== (next[key] ?? null)) : [];
  if (!previous || fields.length) {
    if (previous) next.revision++;
    let action = 'edited';
    if (!previous) action = 'created';
    else if (transferred) action = 'transferred';
    else if (fields.includes('left_at')) action = next.left_at ? 'left' : 'rejoined';
    else if (fields.includes('active')) action = next.active ? 'activated' : 'deactivated';
    tables.student_changes.push({
      id: tables.student_changes.length + 1, student_id: next.id, changed_at: new Date().toISOString(),
      actor, action, changed_fields: fields,
      from_course: courses.find(c => c.id === previous?.course_id)?.name ?? null, to_course: destination?.name ?? null,
    });
  }
  if (previous) Object.assign(previous, next);
  else tables.students.push(next);
  return { data: [{ id: next.id }], error: null };
}

function query(table: string) {
  let action = "select"; let payload: any; let opts: any = {};
  const filters: ((r: any) => boolean)[] = [];
  const orders: [string, boolean][] = [];
  let start = 0, end = 999;
  const q: any = {
    select: () => q, abortSignal: () => q,
    order: (key: string, options?: any) => { orders.push([key, options?.ascending !== false]); return q; },
    range: (from: number, to: number) => { start=from; end=to; return q; },
    upsert: (row: any, options?: any) => { action = "upsert"; payload = row; opts=options ?? {}; return q; },
    insert: (row: any) => { action = "insert"; payload = row; return q; },
    update: (row: any) => { action = "update"; payload = row; return q; },
    eq: (key: string, value: any) => { filters.push(r => (key.includes('->>') ? r[key.split('->>')[0]]?.[key.split('->>')[1]] : r[key]) === value); return q; },
    neq: (key: string, value: any) => { filters.push(r => r[key] !== value); return q; },
    single: async () => { const res = await q.execute(); return { data: res.data?.[0] ?? null, error: res.error ?? (res.data?.length ? null : { message: "No row returned", code: "PGRST116" }) }; },
    execute: async () => { const result = await q.run(); persist(); return result; },
    run: async () => {
      if (table === 'app_records' && payload?.kind === 'session' && sessionStorage.getItem('e2e-slow-finish')) {
        sessionStorage.removeItem('e2e-slow-finish'); await new Promise(resolve=>setTimeout(resolve,400));
      }
      const failKey = table === 'courses' ? 'e2e-fail-course' : `e2e-fail-${table}`;
      if (table === 'student_changes' && sessionStorage.getItem(failKey)) return { data: null, error: { message: 'History unavailable' } };
      if (action !== 'select' && sessionStorage.getItem(failKey)) { sessionStorage.removeItem(failKey); return { data: null, error: { message: 'Simulated database rejection', code: '42501' } }; }
      const rows = tables[table] ?? [];
      if (table === 'students' && action === 'insert') return writeStudent(null, payload);
      if (table === 'students' && action === 'update') {
        const concurrentId = sessionStorage.getItem('e2e-concurrent-student');
        const concurrent = rows.find(r => r.id === concurrentId);
        if (concurrent) {
          sessionStorage.removeItem('e2e-concurrent-student');
          writeStudent(concurrent, { name: 'יעל כהן לוי' }, 'dotanhaim@gmail.com');
        }
        const matches = rows.filter(r => filters.every(f => f(r)));
        if (matches.length !== 1) return { data: [], error: null };
        return writeStudent(matches[0], payload);
      }
      if (table === 'app_records' && action === 'update' && payload?.kind === 'schedule' && sessionStorage.getItem('e2e-concurrent-schedule')) {
        sessionStorage.removeItem('e2e-concurrent-schedule');
        const current = rows.find(r => r.kind === 'schedule' && r.id === payload.id);
        if (current) current.payload = {...current.payload, revision:'other-teacher',sourceName:'עדכון ממורה אחר'};
      }
      if (action === "insert") { if (rows.some(r => r.kind === payload.kind && r.id === payload.id)) return {data:null,error:{message:'duplicate'}}; rows.push(payload); return {data:[payload],error:null}; }
      if (action === "upsert") {
        const result = [];
        for (const value of Array.isArray(payload) ? payload : [payload]) {
          const keys = (opts.onConflict ?? 'id').split(',');
          const hit = rows.find(r => keys.every((key: string) => (key.includes('->>') ? r[key.split('->>')[0]]?.[key.split('->>')[1]] : r[key]) === value[key]));
          if (hit) { if (!opts.ignoreDuplicates) Object.assign(hit, value); result.push({...hit}); }
          else { const row = {id: crypto.randomUUID(), ...value}; rows.push(row); result.push({...row}); }
        }
        return { data: result, error: null };
      }
      const hit = rows.filter(r => filters.every(f => f(r)));
      if (action === "update") { hit.forEach(r => Object.assign(r,payload)); return {data: hit.map(r => ({...r})), error:null}; }
      hit.sort((a,b) => { for (const [key,asc] of orders) { const cmp=String(a[key]).localeCompare(String(b[key])); if(cmp) return asc ? cmp : -cmp; } return 0; });
      return { data: hit.slice(start,end+1).map(r => ({...r})), error:null };
    },
    then: (resolve: any, reject: any) => q.execute().then(resolve, reject),
  };
  return q;
}
export const isSupabaseConfigured = true;
export const supabase: any = {
  auth: {
    getSession: async () => ({ data: { session }, error: null }),
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    signOut: async () => ({ error: null }),
  },
  from: (table: string) => query(table),
  rpc: async (name: string, args: any) => {
    if (name === "start_attendance") for (const s of students.filter((x) => x.course_id === args.p_course_id && x.active && courses.some(c => c.id === x.course_id && c.active))) {
      const id = `log-${Date.now()}-${s.id}`;
      if (!attendance_logs.some((l) => l.student_id === s.id && l.course_id === args.p_course_id && l.date === args.p_date)) attendance_logs.push({ id, student_id: s.id, course_id: args.p_course_id, date: args.p_date, time: args.p_time, status: "Present", notes: null, marked_by: "e2e" });
    }
    persist();
    return { data: null, error: null };
  },
  channel: () => ({ on() { return this; }, subscribe() { return this; } }), removeChannel: async () => {},
};
