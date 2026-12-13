import { useEffect, useState } from "react";
import { changeEnrollment, getStudentHistory } from "./cloud-data";
import { Modal } from "./components";
import type { Course, Student, StudentChange } from "./types";

const dateFormat = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Jerusalem", dateStyle: "short" });
const timeFormat = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Jerusalem", timeStyle: "short" });

const rowButton = "min-h-11 rounded-xl border border-white/25 px-2 text-xs font-bold text-white hover:bg-white/10";

export function StudentRow({
  student, course, onHistory, onEdit, onChanges, onEnrollment,
}: {
  student: Student;
  course?: Course;
  onHistory: () => void;
  onEdit: () => void;
  onChanges: () => void;
  onEnrollment: () => void;
}) {
  const status = student.active ? "פעיל" : student.leftAt ? "עזב/ה" : "לא פעיל";
  return (
    <div data-testid="student-row" role="group" aria-label={student.name}
      className="space-y-2 rounded-2xl border border-white/15 bg-[#005580] p-3">
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1 break-words">
          <p dir="auto" className="font-bold text-white">{student.name}</p>
          <p className="text-xs leading-5 text-[#D4EAF4]">
            {course?.name}{course && !course.active && " (בארכיון)"} · {status}
            {!student.active && student.leftAt && <> · <time dir="ltr" dateTime={student.leftAt}>{dateFormat.format(new Date(student.leftAt))}</time></>}
          </p>
        </div>
        <button type="button" className={rowButton} onClick={onHistory}
          aria-label={`היסטוריה עבור ${student.name}`}>היסטוריה</button>
      </div>
      <div className="flex flex-wrap gap-1.5">
        <button type="button" className={rowButton} onClick={onEdit}>עריכה</button>
        <button type="button" className={rowButton} onClick={onChanges}>יומן שינויים</button>
        {course?.active && (
          <button type="button" className={`${rowButton} flex-1 bg-[#003859]`} onClick={onEnrollment}>
            {student.active ? "עזב/ה את הקורס" : student.leftAt ? "חזרה לקורס" : "הפעלה"}
          </button>
        )}
      </div>
      {!course?.active && (
        <p className="text-xs text-[#D4EAF4]">{student.leftAt
          ? "כדי לחזור לקורס יש לשחזר תחילה את הכיתה מהארכיון."
          : "אפשר להעביר לכיתה פעילה דרך ״עריכה״ או לשחזר את הכיתה מהארכיון."}</p>
      )}
    </div>
  );
}

export function EnrollmentModal({ student, course, onClose, onSaved }: {
  student: Student;
  course?: Course;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const action = student.active ? "leave" : student.leftAt ? "rejoin" : "activate";
  const save = async () => {
    if (saving || !course?.active) return;
    setSaving(true);
    setError("");
    try {
      await changeEnrollment(student, action);
      await onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "השינוי לא נשמר. נסו שוב.");
      setSaving(false);
    }
  };
  return (
    <Modal title={student.active ? "עזיבת הקורס" : student.leftAt ? "חזרה לקורס" : "הפעלה מחדש"} onClose={() => { if (!saving) onClose(); }}>
      <div className="space-y-4 text-sm">
        <p className="break-words text-base font-bold">
          {student.active ? <>לסמן ש־<bdi>{student.name}</bdi> עזב/ה את הקורס ״{course?.name}״?</> :
            <>להחזיר את <bdi>{student.name}</bdi> לרשימת הנוכחות של ״{course?.name}״?</>}
        </p>
        <p>{student.active
          ? "השם יוסר מרשימות הנוכחות החדשות. היסטוריית הנוכחות תישמר בכיתה הזו. אפשר להחזיר לקורס דרך ״הצגת עוזבים ולא פעילים״."
          : "השם יופיע שוב ברשימות הנוכחות. כל הדיווחים הקודמים יישמרו."}</p>
        {error && <p role="alert" className="font-bold text-red-800">{error}</p>}
        {!course?.active && <p role="alert" className="font-bold text-red-800">הכיתה אינה פעילה. יש לשחזר אותה מהארכיון לפני שינוי מצב התלמיד.</p>}
        <div className="flex gap-2">
          <button type="button" disabled={saving} onClick={onClose} className="min-h-12 rounded-xl border border-slate-300 px-5 font-bold">ביטול</button>
          <button type="button" disabled={saving || !course?.active} onClick={save}
            className="min-h-12 flex-1 rounded-xl bg-[#005580] px-3 font-extrabold text-white disabled:opacity-60">
            {saving ? "שומר..." : student.active ? "אישור עזיבה" : student.leftAt ? "אישור חזרה לקורס" : "אישור הפעלה"}
          </button>
        </div>
      </div>
    </Modal>
  );
}

const changeLabels: Record<StudentChange["action"], string> = {
  created: "הוספה לכיתה", edited: "עריכת פרטים", transferred: "העברה בין כיתות",
  left: "עזיבת הקורס", rejoined: "חזרה לקורס", deactivated: "השבתה", activated: "הפעלה מחדש",
};
const fieldLabels: Record<string, string> = {
  name: "שם מלא", full_name: "שם מלא", email: "אימייל", course_id: "כיתה", active: "מצב פעילות", left_at: "מועד עזיבה",
};

export function StudentChangesModal({ student, onClose }: { student: Student; onClose: () => void }) {
  const [changes, setChanges] = useState<StudentChange[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    getStudentHistory(student.id)
      .then(rows => { if (!cancelled) setChanges(rows); })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [student.id, attempt]);
  return (
    <Modal title="יומן שינויים" onClose={onClose}>
      <p dir="auto" className="break-words font-bold">{student.name}</p>
      <p className="mb-2 text-xs leading-5 text-slate-600">היומן מתעד שינויים בפרטי התלמיד ובשיוך לכיתה מאז הפעלת התיעוד. השעות לפי שעון ישראל.</p>
      {failed ? (
        <div role="alert" className="text-sm">
          לא ניתן לטעון את היומן.
          <button className="min-h-11 px-3 font-bold underline" onClick={() => { setFailed(false); setAttempt(a => a + 1); }}>ניסיון נוסף</button>
        </div>
      ) : !changes ? <p role="status">טוען שינויים...</p> : !changes.length ? <p>טרם תועדו שינויים.</p> : (
        <ol className="divide-y divide-slate-200">
          {changes.map(change => {
            const when = new Date(change.changedAt);
            const fields = change.changedFields.map(field => fieldLabels[field]).filter(Boolean);
            return (
              <li key={change.id} className="space-y-1 break-words py-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <strong>{changeLabels[change.action]}</strong>
                  <time dateTime={change.changedAt} dir="ltr" className="text-xs text-slate-600">{dateFormat.format(when)} {timeFormat.format(when)}</time>
                </div>
                <p>{change.action === "transferred" ? <>מ־{change.fromCourse} אל {change.toCourse}</> : change.toCourse || change.fromCourse}</p>
                {fields.length > 0 && change.action !== "created" && <p className="text-xs text-slate-600">שדות שהשתנו • {fields.join(", ")}</p>}
                <p className="text-xs">בוצע על ידי <bdi className="font-bold">{change.actor || "לא ידוע"}</bdi></p>
              </li>
            );
          })}
        </ol>
      )}
    </Modal>
  );
}
