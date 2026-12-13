import { test, expect, type Page } from '@playwright/test';

const database = (page: Page) => page.evaluate(() => JSON.parse(sessionStorage.getItem('e2e-database')!));
const yael = (page: Page) => page.getByTestId('student-row').filter({ hasText: 'יעל כהן' });
const openRoster = (page: Page) => page.getByRole('button', { name: 'תלמידים', exact: true }).click();
const openLesson = (page: Page) => page.locator('article').filter({ hasText: 'מתמטיקה בדיקה' })
  .getByRole('button', { name: /^(התחלת|המשך) נוכחות$/ }).click();

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-10-26T12:00:00Z'));
  await page.route('https://**/*', route => route.abort());
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'מתמטיקה בדיקה' })).toBeVisible();
});

test('leaving preserves the course and history, excludes bulk marking and allows another teacher to reinstate', async ({ page }) => {
  const original = await database(page);
  const row = yael(page);
  const dialog = page.getByRole('dialog');
  await openRoster(page);
  await row.getByRole('button', { name: /עזב\/ה את הקורס/ }).click();
  await expect(dialog).toContainText('יעל כהן');
  await dialog.getByRole('button', { name: 'ביטול' }).click();
  expect((await database(page)).students).toEqual(original.students);
  await row.getByRole('button', { name: /עזב\/ה את הקורס/ }).click();
  await dialog.getByRole('button', { name: 'אישור עזיבה' }).click();
  await expect(dialog).toHaveCount(0);
  const afterLeave = await database(page);
  expect(afterLeave.students[0]).toMatchObject({
    id: 'student-1', course_id: 'course-1', active: false, left_at: expect.stringContaining('2026-10-26'),
  });
  expect(afterLeave.attendance_logs).toEqual(original.attendance_logs);

  // A fresh session must use server data, even if a different teacher opens the lesson.
  await page.evaluate(() => {
    localStorage.clear();
    sessionStorage.setItem('e2e-user-email', 'dotanhaim@gmail.com');
  });
  await page.reload();
  await openLesson(page);
  await expect(page.getByLabel('נוכחות חדשה עבור יעל לוי')).toBeVisible();
  await expect(page.getByTestId('attendance-row')).toHaveCount(1);
  await page.getByRole('button', { name: 'סימון כל מי שטרם סומן כנוכח' }).click();
  await expect(page.getByLabel('סימון נוכחות עבור יעל לוי')).toHaveValue('Present');
  const logs = (await database(page)).attendance_logs;
  expect(logs.filter((l: any) => l.student_id === 'student-1')).toEqual([original.attendance_logs[0]]);
  await page.reload();
  await openRoster(page);
  await expect(page.getByTestId('student-row').filter({ hasText: 'יעל לוי' })).toBeVisible();
  await expect(row).toHaveCount(0);
  await page.getByRole('button', { name: /הצגת עוזבים ולא פעילים/ }).click();
  await expect(row).toContainText('עזב/ה');
  await expect(row).toContainText('26/10/2026');
  await row.getByRole('button', { name: 'עריכה' }).click();
  await expect(dialog.getByRole('combobox')).toBeDisabled();
  await expect(dialog.getByRole('combobox')).toHaveValue('course-1');
  await page.keyboard.press('Escape');
  await row.getByRole('button', { name: /היסטוריה/ }).click();
  await expect(dialog).toContainText('מפגש 2026-10-25');
  await page.keyboard.press('Escape');
  await row.getByRole('button', { name: /חזרה לקורס/ }).click();
  await dialog.getByRole('button', { name: 'אישור חזרה לקורס' }).click();
  await expect(dialog).toHaveCount(0);
  const afterReturn = await database(page);
  expect(afterReturn.students).toHaveLength(original.students.length);
  expect(afterReturn.students[0]).toMatchObject({ id: 'student-1', course_id: 'course-1', active: true, left_at: null });
  expect(afterReturn.attendance_logs).toEqual(logs);
  expect(afterReturn.student_changes.map((c: any) => [c.action, c.actor])).toEqual([
    ['left', 'rotman555@gmail.com'], ['rejoined', 'dotanhaim@gmail.com'],
  ]);

  await page.reload();
  await openRoster(page);
  await row.getByRole('button', { name: /יומן שינויים/ }).click();
  const events = dialog.getByRole('listitem');
  await expect(events).toHaveCount(2);
  await expect(events.first()).toContainText('חזרה לקורס');
  await expect(events.first()).toContainText('dotanhaim@gmail.com');
  await expect(events.last()).toContainText('עזיבת הקורס');
  await expect(events.last()).toContainText('rotman555@gmail.com');
  await expect(events.last()).toContainText('26/10/2026 14:00');
  await page.reload();
  await openLesson(page);
  await expect(page.getByLabel('נוכחות חדשה עבור יעל כהן')).toBeVisible();
});

test('archived destinations are hidden and a transfer requires explicit confirmation with both course names', async ({ page }) => {
  await page.evaluate(() => {
    const db = JSON.parse(sessionStorage.getItem('e2e-database')!);
    db.courses.push({ id: 'archive', name: 'טסט', active: false, description: null });
    sessionStorage.setItem('e2e-database', JSON.stringify(db));
  });
  await page.reload();
  await openRoster(page);
  const original = await database(page);
  const dialog = page.getByRole('dialog');
  await yael(page).getByRole('button', { name: /עריכה/ }).click();
  const courses = dialog.getByRole('combobox');
  await expect(courses).toHaveValue('course-1');
  await expect(courses.locator('option[value="archive"]')).toHaveCount(0);
  await courses.selectOption('course-2');
  await dialog.getByRole('button', { name: 'שמירת פרטים' }).click();
  const confirm = dialog.getByRole('button', { name: 'אישור העברה' });
  await expect(confirm).toBeVisible();
  await expect(dialog).toContainText('מתמטיקה בדיקה');
  await expect(dialog).toContainText('מדעים בדיקה');
  expect((await database(page)).students).toEqual(original.students);
  await confirm.click();
  await expect(dialog).toHaveCount(0);
  await page.reload();
  await openRoster(page);
  await expect(yael(page)).toContainText('מדעים בדיקה');
  await page.evaluate(() => sessionStorage.setItem('e2e-fail-student_changes', '1'));
  await yael(page).getByRole('button', { name: /יומן שינויים/ }).click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await page.evaluate(() => sessionStorage.removeItem('e2e-fail-student_changes'));
  await dialog.getByRole('button', { name: 'ניסיון נוסף' }).click();
  await expect(dialog).toContainText('העברה בין כיתות');
  await expect(dialog).toContainText('מתמטיקה בדיקה');
  await expect(dialog).toContainText('מדעים בדיקה');
  await expect(dialog).toContainText('rotman555@gmail.com');
  const db = await database(page);
  expect(db.student_changes).toHaveLength(1);
  expect(db.students[0]).toMatchObject({ id: 'student-1', course_id: 'course-2', active: true });
  expect(db.attendance_logs).toEqual(original.attendance_logs);
});

test('a rejected departure can be retried without false confirmation or duplicate audit entries', async ({ page }) => {
  await openRoster(page);
  const dialog = page.getByRole('dialog');
  await yael(page).getByRole('button', { name: /עזב\/ה את הקורס/ }).click();
  await page.evaluate(() => sessionStorage.setItem('e2e-fail-students', '1'));
  const confirm = dialog.getByRole('button', { name: 'אישור עזיבה' });
  await confirm.click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  const rejected = await database(page);
  expect(rejected.students[0].active).toBe(true);
  expect(rejected.student_changes).toHaveLength(0);
  await confirm.click();
  await expect(dialog).toHaveCount(0);
  expect((await database(page)).student_changes).toMatchObject([{ action: 'left' }]);
});

test('a stale enrollment confirmation cannot overwrite another teacher’s newer revision', async ({ page }) => {
  await openRoster(page);
  const dialog = page.getByRole('dialog');
  await yael(page).getByRole('button', { name: /עזב\/ה את הקורס/ }).click();
  await page.evaluate(() => sessionStorage.setItem('e2e-concurrent-student', 'student-1'));
  await dialog.getByRole('button', { name: 'אישור עזיבה' }).click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  const db = await database(page);
  expect(db.students[0]).toMatchObject({ name: 'יעל כהן לוי', active: true, revision: 1 });
  expect(db.student_changes).toMatchObject([{ action: 'edited', actor: 'dotanhaim@gmail.com', changed_fields: ['name'] }]);
});

test('a legacy inactive student can move out of an archived class without silently becoming active', async ({ page }) => {
  await page.evaluate(() => {
    const db = JSON.parse(sessionStorage.getItem('e2e-database')!);
    db.courses[0].active = false;
    db.students[0].active = false;
    sessionStorage.setItem('e2e-database', JSON.stringify(db));
  });
  await page.reload();
  await openRoster(page);
  const row = yael(page);
  const dialog = page.getByRole('dialog');
  await page.getByLabel('בחירת כיתה לתלמידים').selectOption('course-1');
  await page.getByRole('button', { name: /הצגת עוזבים ולא פעילים/ }).click();
  await expect(row).toContainText('בארכיון');
  await expect(row).toContainText('לא פעיל');
  await expect(row.getByRole('button', { name: 'הפעלה' })).toHaveCount(0);
  await row.getByRole('button', { name: 'עריכה' }).click();
  const course = dialog.getByRole('combobox');
  await expect(course).toHaveValue('course-1');
  await course.selectOption('course-2');
  await dialog.getByRole('button', { name: 'שמירת פרטים' }).click();
  await dialog.getByRole('button', { name: 'ביטול' }).click();
  await expect(course).toHaveValue('course-2');
  expect((await database(page)).student_changes).toHaveLength(0);
  await dialog.getByRole('button', { name: 'שמירת פרטים' }).click();
  await dialog.getByRole('button', { name: 'אישור העברה' }).click();
  await expect(dialog).toHaveCount(0);
  expect((await database(page)).students[0]).toMatchObject({ active: false, course_id: 'course-2' });
  await page.getByLabel('בחירת כיתה לתלמידים').selectOption('course-2');
  await row.getByRole('button', { name: 'הפעלה' }).click();
  await dialog.getByRole('button', { name: 'אישור הפעלה' }).click();
  await expect(dialog).toHaveCount(0);
  const db = await database(page);
  expect(db.students[0]).toMatchObject({ active: true, course_id: 'course-2', left_at: null });
  expect(db.student_changes.map((c: any) => c.action)).toEqual(['transferred', 'activated']);
});
