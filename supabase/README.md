# Database

## Student enrollment and audit history (2026-12-13)

Apply `migrations/20261213152401_student_enrollment_history.sql` before releasing the corresponding frontend. It adds server-managed departure timestamps and revisions. Previously inactive students retain their status. A departure leaves the student in the original course and preserves existing marks. A return clears the current departure timestamp. Both events remain in `student_changes`.

Approved teachers can read the enrollment journal. Triggers record the account, server time, action, course names and changed field names. Events begin at installation. Archived courses cannot receive new or transferred students, and newly inserted marks require active enrollment. Existing marks can still be corrected.

Run `tests/student_enrollment.sql` as the database owner with at least two approved teacher accounts. It exercises the authenticated role, checks RLS and rolls back all test writes. The test uses synthetic courses and students.


## Shared daily workflows (2026-10-26)

Apply `migrations/20261026174117_shared_daily_workflows.sql` after `schema.sql` before publishing this frontend. It adds `app_records` (RLS protected), a timestamp trigger, realtime publication and the existing backup reader predicate. Existing tables/policies/data are preserved. Applied to the live project on 2026-10-26.

Each browser imports its legacy lessons, syllabi, custom tasks and submissions on its first successful online load. Existing shared records win conflicts; every original local record also has a `legacy_backup` row containing device ID, original kind/key and original payload. Local legacy keys are retained. Conflicting versions can be inspected and restored by an administrator; they are never silently deleted. Migration only marks successful after all writes succeed.

Records from a device which has not opened the updated app remain on that device until it reconnects. Opening the app on each teacher's original device performs that import. Attendance edits continue to queue offline. Shared lesson/task/syllabus forms retain their content and show an explicit error if offline; retry when connected.

Verification: approved-teacher read/insert/update tested as all three allowed teacher emails inside a rolled-back database transaction; an unapproved identity could not read or insert shared records. Existing backup write-denial policies were verified RESTRICTIVE and retained.

