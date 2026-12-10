import { supabase } from "@/services/supabase";
import { getServiceErrorMessage } from "@/utils/serviceErrors";
import type { Task, TaskWithRelations, TaskReminder, TaskStatus, TaskPriority, Recurrence } from "@/types";
import { REMINDER_OFFSETS } from "@/utils/dateTime";
import { DEFAULT_TIMEZONE, toUtcIso, localDateStr, calendarDateKey } from "@/utils/dateTime";
import { attachTag, getTaskTags } from "@/services/tagService";
import { getSubtasks } from "@/services/subtaskService";
import { normalizePageSize, REQUIRED_TIEBREAKER, type Page } from "@/services/pagination";
import type { TaskStats } from "@/utils/dashboardAnalytics";
export interface CreateTaskInput {
  title: string;
  description?: string;
  taskDate: string;
  startTime: string;
  endTime: string;
  priority: TaskPriority;
  category?: string;
  reminderOffsets: number[];
  recurrence?: Recurrence | null;
  recurrenceUntil?: string | null;
  tagIds?: string[];
}

export interface UpdateTaskInput extends Partial<CreateTaskInput> {
  status?: TaskStatus;
  timezone?: string;
  skip_generates_next?: boolean;
}

interface TaskRow {
  id: string;
  user_id: string;
  title: string;
  description: string | null;
  task_date: string;
  start_time: string;
  end_time: string;
  start_datetime: string;
  end_datetime: string;
  duration_minutes: number;
  priority: TaskPriority;
  category: string | null;
  status: TaskStatus;
  reminder_offsets: number[];
  recurrence: Recurrence | null;
  recurrence_until: string | null;
  series_id: string | null;
  schedule_timezone: string | null;
  series_timezone_locked: boolean;
  skip_generates_next?: boolean;
  created_at: string;
  updated_at: string;
}

function mapRow(row: TaskRow): Task {
  return { ...row };
}

/** The persisted schedule columns, which must always be written as a consistent set. */
export interface TaskScheduleUpdate {
  task_date: string;
  start_time: string;
  end_time: string;
  start_datetime: string;
  end_datetime: string;
  duration_minutes: number;
}

/**
 * Builds the schedule columns from a complete `date + start + end` tuple.
 *
 * Two invariants are enforced here rather than at the database, because the
 * failure is opaque when it reaches Postgres:
 *
 * 1. **Cross-midnight tasks are not supported.** Smart Todo Task Management has no notion of an
 *    end on the following day, so `23:00 -> 01:00` cannot be represented. The
 *    schema actively forbids it (`CHECK (end_datetime > start_datetime)` and
 *    `CHECK (duration_minutes > 0)` from migration 023), so this is an existing
 *    constraint being made explicit, not a new rule. Attempting it previously
 *    produced a negative duration and a raw constraint error.
 * 2. **Start and end must differ**, so duration is always strictly positive.
 *
 * @throws Error with user-safe copy when the tuple is invalid.
 */
export function buildTaskSchedule(
  taskDate: string,
  startTime: string,
  endTime: string,
  timezone: string = DEFAULT_TIMEZONE
): TaskScheduleUpdate {
  const startMinutes = parseHhMm(startTime);
  const endMinutes = parseHhMm(endTime);

  if (startMinutes === null || endMinutes === null) {
    throw new Error("Start and end time must be in HH:mm format.");
  }

  if (startMinutes === endMinutes) {
    throw new Error("Start and end time must be different.");
  }

  if (endMinutes < startMinutes) {
    throw new Error(
      "End time must be after start time. Tasks that end the next day are not supported yet."
    );
  }

  const dateObj = new Date(taskDate + "T00:00:00");
  if (Number.isNaN(dateObj.getTime())) {
    throw new Error("Please choose a valid date.");
  }

  return {
    task_date: taskDate,
    start_time: startTime,
    end_time: endTime,
    start_datetime: toUtcIso(dateObj, startTime, timezone),
    end_datetime: toUtcIso(dateObj, endTime, timezone),
    duration_minutes: endMinutes - startMinutes,
  };
}

/** Parses "HH:mm" into minutes past midnight, or null when malformed. */
function parseHhMm(time: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(time);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
}

export async function createTask(input: CreateTaskInput, userId: string, timezone: string = DEFAULT_TIMEZONE): Promise<Task> {
  const reminderOffsets = [...new Set(input.reminderOffsets)];
  assertSupportedReminderOffsets(reminderOffsets);

  // Validated before any write, so an invalid schedule can never reach the
  // database and fail there with a constraint error the user cannot interpret.
  const schedule = buildTaskSchedule(input.taskDate, input.startTime, input.endTime, timezone);

  const { data, error } = await supabase
    .from("tasks")
    .insert({
      user_id: userId,
      title: input.title,
      description: input.description ?? null,
      task_date: schedule.task_date,
      start_time: schedule.start_time,
      end_time: schedule.end_time,
      start_datetime: schedule.start_datetime,
      end_datetime: schedule.end_datetime,
      duration_minutes: schedule.duration_minutes,
      priority: input.priority,
      category: input.category ?? null,
      status: "PENDING",
      reminder_offsets: reminderOffsets,
      recurrence: input.recurrence ?? null,
      recurrence_until: input.recurrenceUntil ?? null,
      schedule_timezone: input.recurrence ? timezone : null,
      series_timezone_locked: Boolean(input.recurrence),
    })
    .select("*")
    .single();

  if (error) throw new Error(getServiceErrorMessage(error));
  const task = mapRow(data as TaskRow);

  /*
   * Reminders are created by the database, in the same transaction as this
   * insert, via `trg_create_task_reminders_on_insert` (migration 024). The
   * browser used to write them here, which made any insert that did not go
   * through this function — recurrence materialisation, a service-role insert,
   * a future caller — produce a task that would never notify.
   *
   * Offsets are still validated client-side so the user gets an immediate,
   * specific message rather than a database error; the database validates
   * independently via `tasks_reminder_offsets_valid`.
   */

  if (input.tagIds && input.tagIds.length > 0) {
    // Tags are cosmetic metadata: a failed link must not fail task creation.
    for (const tagId of input.tagIds) {
      await attachTag(task.id, tagId).catch(() => undefined);
    }
  }

  return task;
}

/*
 * Removed: `createRemindersForTask`.
 *
 * This used to build and insert reminder rows from the browser after a task
 * insert. Reminder creation is now a database invariant — the
 * `trg_create_task_reminders_on_insert` AFTER INSERT trigger (migration 024)
 * calls `public.create_task_reminders_for(NEW.id)` in the same transaction —
 * so this function was both redundant and unsafe: it could write a second,
 * divergent set of reminders, and any insert that bypassed it produced a task
 * that would never notify.
 *
 * `assertSupportedReminderOffsets` below is kept: it still runs before the
 * insert so the user gets an immediate, specific message instead of a database
 * constraint error, and it keeps `REMINDER_OFFSETS` as the single client-side
 * source of truth for the supported set.
 */

function assertSupportedReminderOffsets(offsets: number[]): void {
  const supported = new Set<number>(Object.values(REMINDER_OFFSETS));
  for (const offset of offsets) {
    if (!supported.has(offset)) {
      throw new Error(`Unsupported reminder offset: ${offset}`);
    }
  }
}

export function buildTaskUpdate(input: UpdateTaskInput): Record<string, unknown> {
  const updates: Record<string, unknown> = {};

  if (input.title !== undefined) updates.title = input.title;
  if (input.description !== undefined) updates.description = input.description ?? null;
  if (input.priority !== undefined) updates.priority = input.priority;
  if (input.category !== undefined) updates.category = input.category ?? null;
  if (input.status !== undefined) updates.status = input.status;
  if (input.skip_generates_next !== undefined) updates.skip_generates_next = input.skip_generates_next;
  if (input.recurrence !== undefined) updates.recurrence = input.recurrence;
  if (input.recurrenceUntil !== undefined) updates.recurrence_until = input.recurrenceUntil;
  if (input.reminderOffsets !== undefined) {
    const reminderOffsets = [...new Set(input.reminderOffsets)];
    assertSupportedReminderOffsets(reminderOffsets);
    updates.reminder_offsets = reminderOffsets;
  }

  /*
   * Schedule fields are written as one atomic set.
   *
   * The previous implementation applied them only when all three of
   * `taskDate`, `startTime` and `endTime` were present. A caller that supplied
   * a new date without times therefore had that date silently dropped, while
   * the UI showed the change — the change simply never persisted.
   *
   * Partial input is now rejected outright rather than merged. Merging would
   * require reading the task's existing row first, which `buildTaskUpdate` is a
   * pure function and cannot do, and every real caller (the edit form) already
   * sends the complete tuple. Failing loudly is the safer contract: it can never
   * leave `task_date`, `start_datetime` and `end_datetime` inconsistent.
   */
  const scheduleFields = [input.taskDate, input.startTime, input.endTime].filter(
    (value) => value !== undefined
  );

  if (scheduleFields.length > 0) {
    if (scheduleFields.length < 3) {
      throw new Error(
        "A task's date, start time and end time must be provided together."
      );
    }
    const timezone = input.timezone ?? DEFAULT_TIMEZONE;
    Object.assign(updates, buildTaskSchedule(input.taskDate!, input.startTime!, input.endTime!, timezone));
  }

  return updates;
}

export function getOwnedTasks(tasks: Task[], userId: string | undefined): Task[] {
  return userId ? tasks.filter((task) => task.user_id === userId) : [];
}

export async function updateTask(taskId: string, input: UpdateTaskInput): Promise<Task> {
  /*
   * When the caller is also changing tags, authorization is resolved BEFORE any
   * write. Previously the task row was updated first and permission was only
   * discovered afterwards, so a denied attempt could still have persisted a
   * partial change before failing.
   */
  if (input.tagIds !== undefined) {
    await assertCanEditTaskTags(taskId);
  }

  const updates = buildTaskUpdate(input);

  const { data, error } = await supabase
    .from("tasks")
    .update(updates)
    .eq("id", taskId)
    .select("*")
    .single();

  if (error) throw new Error(getServiceErrorMessage(error));
  const task = mapRow(data as TaskRow);

  // Pending reminders are rebuilt transactionally by the database trigger when
  // the owner changes schedule fields or reminder offsets. Sent reminders are
  // intentionally left untouched by that trigger.
  if (input.tagIds !== undefined) {
    await syncTaskTags(taskId, input.tagIds);
  }

  return task;
}

/**
 * Makes a task's tag links match `tagIds` exactly.
 *
 * Authorization is resolved up front, before any write, using the same
 * `get_task_access` RPC the rest of the app relies on (added in migration 015).
 * Previously the function discovered it had no permission only when an RLS
 * policy rejected a write, which could happen *after* some tags had already
 * been attached — leaving a partially updated task.
 *
 * A VIEW collaborator, or anyone with no relationship to the task, is now
 * rejected before the first mutation. This does not replace or weaken RLS: the
 * database policies remain the enforcement boundary, and the explicit check
 * exists so the user gets a clear message instead of a mid-loop failure.
 *
 * The writes themselves are still individual statements, because the app has no
 * transactional RPC for this and adding one would mean a schema change. The
 * up-front permission check plus RLS makes a partial application unlikely, and
 * a failure is reported to the caller rather than swallowed.
 */
async function syncTaskTags(taskId: string, tagIds: string[]): Promise<void> {
  const uniqueIds = [...new Set(tagIds)];
  const idCandidates = uniqueIds.length > 0 ? uniqueIds : ["00000000-0000-0000-0000-000000000000"];

  // The `tags` select policy is RLS-scoped to the signed-in user, so this can
  // only ever return the caller's own tags. Unknown or foreign ids are dropped
  // rather than failing the save.
  const { data: ownTags, error: ownError } = await supabase
    .from("tags")
    .select("id")
    .in("id", idCandidates);
  if (ownError) throw new Error(getServiceErrorMessage(ownError));
  const allowed = new Set((ownTags ?? []).map((row: { id: string }) => row.id));

  const { data: linkRows, error: linkError } = await supabase
    .from("task_tags")
    .select("tag_id")
    .eq("task_id", taskId);
  if (linkError) throw new Error(getServiceErrorMessage(linkError));
  const current = new Set((linkRows ?? []).map((row: { tag_id: string }) => row.tag_id));

  // Attach first, detach second: if a single statement fails, the task is left
  // with a superset of its tags rather than silently losing them.
  for (const tagId of allowed) {
    if (!current.has(tagId)) await attachTag(taskId, tagId);
  }
  for (const tagId of current) {
    if (!allowed.has(tagId)) {
      const { error: detachError } = await supabase
        .from("task_tags")
        .delete()
        .eq("task_id", taskId)
        .eq("tag_id", tagId);
      if (detachError) throw new Error(getServiceErrorMessage(detachError));
    }
  }
}

/**
 * Confirms the caller may modify this task's tag links.
 *
 * @throws Error with user-safe copy when the caller is not the owner and does
 * not hold an EDIT share. A VIEW share is rejected here rather than by RLS.
 */
async function assertCanEditTaskTags(taskId: string): Promise<void> {
  const { data, error } = await supabase.rpc("get_task_access", { p_task_id: taskId });
  if (error) throw new Error(getServiceErrorMessage(error));

  const access = data as { ok?: boolean; is_owner?: boolean; permission?: string } | null;
  if (!access?.ok) {
    throw new Error("You do not have permission to change this task.");
  }
  if (!access.is_owner && access.permission !== "EDIT") {
    throw new Error("You do not have permission to change this task.");
  }
}

export async function deleteTask(taskId: string): Promise<void> {
  const { error } = await supabase.from("tasks").delete().eq("id", taskId);
  if (error) throw new Error(getServiceErrorMessage(error));
}

export async function getTask(taskId: string): Promise<TaskWithRelations | null> {
  const { data, error } = await supabase
    .from("tasks")
    .select("*")
    .eq("id", taskId)
    .maybeSingle();
  if (error) throw new Error(getServiceErrorMessage(error));
  const task = data ? mapRow(data as TaskRow) : null;
  if (!task) return null;
  const [tags, subtasks] = await Promise.all([
    getTaskTags(taskId).catch(() => []),
    getSubtasks(taskId).catch(() => []),
  ]);
  return { ...task, tags, subtasks };
}

/**
 * The outcome of loading a task together with its relations.
 *
 * `tagsLoaded` exists so the edit form can tell "this task genuinely has no
 * tags" apart from "the tag request failed". Conflating the two is what made a
 * transient network error silently detach every tag from a task.
 */
export interface EditableTaskLoad {
  task: TaskWithRelations | null;
  tagsLoaded: boolean;
  subtasksLoaded: boolean;
}

/**
 * Loads a task for editing, reporting whether each relation request actually
 * succeeded instead of substituting an empty list on failure.
 *
 * `getTask` above deliberately degrades relations to `[]` for read-only
 * display, where showing a task without its tags is a cosmetic problem. That is
 * unacceptable in the edit form, because the form writes tags back: an empty
 * list produced by a failure would be submitted as "this task has no tags" and
 * delete them. Callers must therefore block saving while `tagsLoaded` is false.
 */
export async function getTaskForEdit(taskId: string): Promise<EditableTaskLoad> {
  const task = await getTaskBase(taskId);
  if (!task) return { task: null, tagsLoaded: true, subtasksLoaded: true };

  const [tagsResult, subtasksResult] = await Promise.allSettled([
    getTaskTags(taskId),
    getSubtasks(taskId),
  ]);

  return {
    task: {
      ...task,
      tags: tagsResult.status === "fulfilled" ? tagsResult.value : [],
      subtasks: subtasksResult.status === "fulfilled" ? subtasksResult.value : [],
    },
    tagsLoaded: tagsResult.status === "fulfilled",
    subtasksLoaded: subtasksResult.status === "fulfilled",
  };
}

/** The task row on its own, with no relation loading. */
async function getTaskBase(taskId: string): Promise<Task | null> {
  const { data, error } = await supabase
    .from("tasks")
    .select("*")
    .eq("id", taskId)
    .maybeSingle();
  if (error) throw new Error(getServiceErrorMessage(error));
  return data ? mapRow(data as TaskRow) : null;
}

export async function getTaskReminders(taskId: string): Promise<TaskReminder[]> {
  const { data, error } = await supabase
    .from("task_reminders")
    .select("*")
    .eq("task_id", taskId)
    .order("reminder_time", { ascending: true });
  if (error) throw new Error(getServiceErrorMessage(error));
  return (data ?? []) as TaskReminder[];
}

/**
 * Lightweight task rows for the dashboard productivity panel.
 *
 * This is a deliberate, minimal column set: the panel only needs the schedule
 * date, status and the created/updated timestamps. Selecting `*` here would ship
 * every full task row for the range on each range switch.
 */
export interface AnalyticsTaskRow {
  id: string;
  user_id: string;
  task_date: string;
  status: TaskStatus;
  created_at: string;
  updated_at: string;
}

/**
 * Tasks scheduled inside an inclusive `yyyy-MM-dd` range, with only the columns
 * the productivity panel needs.
 *
 * This replaced a client-side filter over the user's entire task history: the
 * dashboard previously fetched every task the account has ever had, then
 * re-scanned the whole array each time the range was toggled. Bounding the query
 * to the range means the transferred payload scales with the range (at most one
 * month) rather than with the account's lifetime task count.
 */
export async function getAnalyticsTasks(
  startDate: string,
  endDate: string
): Promise<AnalyticsTaskRow[]> {
  const { data, error } = await supabase
    .from("tasks")
    .select("id, user_id, task_date, status, created_at, updated_at")
    .gte("task_date", startDate)
    .lte("task_date", endDate)
    .order("task_date", { ascending: true });
  if (error) throw new Error(getServiceErrorMessage(error));
  return (data ?? []) as AnalyticsTaskRow[];
}

/**
 * Rows fetched per page of the task list.
 *
 * This replaces the former `TASK_LIST_LIMIT` of 500, which was a hard ceiling:
 * an account with more tasks simply had no way to see the rest, because the
 * service returned what fitted and nothing reported that anything was missing.
 * The same protection against transferring an entire history is retained — one
 * page is still bounded — but the remainder is now reachable through "Load
 * more" and the exact total is displayed, so the bound is visible rather than
 * silent.
 *
 * SCOPE: this bounds one page of the UI task list. Lifetime aggregates are
 * unaffected — see `getLifetimeTaskStats`, which counts in Postgres.
 */
export const TASK_PAGE_SIZE = 100;

/**
 * Rows fetched for the dashboard's overdue section.
 *
 * The dashboard renders a fixed-height overdue panel, so showing the first N is
 * an intentional presentation choice, not a truncation defect. It was previously
 * invisible, though: the dashboard now also shows the exact overdue total, so a
 * user with more overdue tasks than fit is told so.
 */
export const OVERDUE_DISPLAY_LIMIT = 100;

/**
 * Exact lifetime task counts for the signed-in user.
 *
 * These MUST NOT be derived from `listTasks()`, which is capped by
 * `TASK_LIST_LIMIT` for UI performance. Counting a capped page would silently
 * under-report lifetime totals for any account with more tasks than the cap,
 * so the counts are pushed to Postgres instead.
 *
 * Uses PostgREST's `count: "exact", head: true` — the same capability already
 * used by `getUnreadCount` in notificationService. It transfers no rows at all
 * (only a count in the response header), so it is both exact and cheap, and it
 * needs no new RPC and no migration.
 *
 * RLS still applies: the `select_own_tasks` policy plus the explicit
 * `user_id` filter means a user can only ever count their own tasks, and tasks
 * shared *with* them are correctly excluded from personal lifetime metrics.
 */
export async function getLifetimeTaskStats(userId: string): Promise<TaskStats> {
  const count = async (build: (query: ReturnType<typeof baseQuery>) => ReturnType<typeof baseQuery>) => {
    const { count: value, error } = await build(baseQuery()).eq("user_id", userId);
    if (error) throw new Error(getServiceErrorMessage(error));
    return value ?? 0;
  };

  const [total, completed, pending, inProgress, overdue, urgent, high] = await Promise.all([
    count((query) => query),
    count((query) => query.eq("status", "COMPLETED")),
    count((query) => query.eq("status", "PENDING")),
    count((query) => query.eq("status", "IN_PROGRESS")),
    count((query) => query.eq("status", "OVERDUE")),
    count((query) => query.eq("priority", "URGENT")),
    count((query) => query.eq("priority", "HIGH")),
  ]);

  return { total, completed, pending, inProgress, overdue, urgent, high };
}

function baseQuery() {
  return supabase.from("tasks").select("id", { count: "exact", head: true });
}

export async function listTasks(filters?: {
  status?: TaskStatus;
  priority?: TaskPriority;
  category?: string;
}): Promise<Task[]> {
  const firstPage = await listTasksPage({ filters, offset: 0, limit: TASK_PAGE_SIZE });
  return firstPage.rows;
}

/**
 * One page of the task list, plus the exact total for the whole list.
 *
 * The previous implementation applied `.limit(TASK_LIST_LIMIT)` and returned
 * only the rows it got, so an account with more tasks than the cap saw a list
 * that ended at row 500 with no indication that rows 501+ existed. The cap was
 * a genuine protection against a full-history transfer, but it was silent, which
 * is what this replaces: the total is now counted in Postgres and surfaced, and
 * the caller can load further pages on demand.
 *
 * Filtering by status/priority/category is applied in the database, exactly as
 * before, so a paged query never mixes those constraints with a client-side
 * pass. Everything else — the tab filter, search, tag and category filtering,
 * the sort modes, and the Phase 13B smart ranking — remains client-side over the
 * accumulated rows, because moving that into SQL would change what "smart"
 * means and is explicitly out of scope here.
 *
 * `count: "exact"` is the same capability already used by `getLifetimeTaskStats`
 * and `getUnreadCount`, so the total is exact and transfers no extra rows.
 */
export async function listTasksPage(options?: {
  filters?: { status?: TaskStatus; priority?: TaskPriority; category?: string };
  offset?: number;
  limit?: number;
}): Promise<Page<Task>> {
  const limit = normalizePageSize(options?.limit, TASK_PAGE_SIZE);
  const offset = Math.max(0, options?.offset ?? 0);

  let query = supabase
    .from("tasks")
    .select("*", { count: "exact" })
    .order("start_datetime", { ascending: true })
    // Total order: start_datetime is not unique, so without this the boundary
    // between two pages is arbitrary and rows can be duplicated or skipped.
    .order(REQUIRED_TIEBREAKER, { ascending: true });

  const filters = options?.filters;
  if (filters?.status) query = query.eq("status", filters.status);
  if (filters?.priority) query = query.eq("priority", filters.priority);
  if (filters?.category) query = query.eq("category", filters.category);

  const { data, error, count } = await query.range(offset, offset + limit - 1);
  if (error) throw new Error(getServiceErrorMessage(error));

  return { rows: (data ?? []).map(mapRow), total: count ?? 0 };
}

export async function getTodayTasks(timezone: string = DEFAULT_TIMEZONE): Promise<Task[]> {
  const { data, error } = await supabase
    .from("tasks")
    .select("*")
    .eq("task_date", localToday(timezone))
    .order("start_datetime", { ascending: true });
  if (error) throw new Error(getServiceErrorMessage(error));
  return (data ?? []).map(mapRow);
}

/**
 * How many upcoming rows to fetch for the dashboard preview.
 *
 * This is an intentional presentation limit, **not** a truncation defect, and is
 * deliberately left as a plain `.limit()` rather than paginated. The dashboard
 * renders a fixed-size "Upcoming Tasks" preview and then slices it again
 * (`upcomingTasks.slice(0, 6)`), so the 20 rows are a small buffer for that
 * panel — there is no list on this screen for a user to "load more" into, and
 * the complete set of upcoming tasks is already reachable, untruncated, through
 * the task list's own "Upcoming" tab.
 *
 * Unlike the task list and the notification panel, this screen is not a
 * complete-dataset view, so a count would be information without a purpose. The
 * `id` tiebreaker is still added, so the preview is deterministic rather than
 * arbitrary when two tasks share a start time.
 */
export const UPCOMING_PREVIEW_LIMIT = 20;

export async function getUpcomingTasks(): Promise<Task[]> {
  const now = new Date().toISOString();
  const { data, error } = await supabase
    .from("tasks")
    .select("*")
    .gt("start_datetime", now)
    .neq("status", "CANCELLED")
    .neq("status", "COMPLETED")
    .order("start_datetime", { ascending: true })
    .order(REQUIRED_TIEBREAKER, { ascending: true })
    .limit(UPCOMING_PREVIEW_LIMIT);
  if (error) throw new Error(getServiceErrorMessage(error));
  return (data ?? []).map(mapRow);
}

export async function getOverdueTasks(): Promise<Task[]> {
  const firstPage = await getOverdueTasksPage();
  return firstPage.rows;
}

/**
 * The first `OVERDUE_DISPLAY_LIMIT` overdue tasks, plus the exact overdue total.
 *
 * The dashboard renders a fixed-size "Overdue" section, so the first-N
 * presentation is intentional and retained. What was missing was any signal that
 * more existed: with the old `.limit(OVERDUE_LIST_LIMIT)` a user with 140
 * overdue tasks saw 100 and no indication of the other 40, which read as "all
 * of them". The exact count now comes from the same `count: "exact"` the total
 * uses, so no extra round trip and no change to the rows that are shown.
 *
 * "Overdue" still means `status = 'OVERDUE'` — that value is maintained by the
 * existing status-transition trigger — and the `end_datetime` ordering and its
 * ascending direction are unchanged, so the same tasks appear in the same
 * order. The date handling is untouched: no timezone conversion happens here.
 */
export async function getOverdueTasksPage(options?: {
  limit?: number;
}): Promise<Page<Task>> {
  const limit = normalizePageSize(options?.limit, OVERDUE_DISPLAY_LIMIT);

  const { data, error, count } = await supabase
    .from("tasks")
    .select("*", { count: "exact" })
    .eq("status", "OVERDUE")
    .order("end_datetime", { ascending: true })
    // Same reasoning as the task list: end_datetime is not unique, so the id
    // tiebreaker is what makes the first-N selection stable.
    .order(REQUIRED_TIEBREAKER, { ascending: true })
    .limit(limit);

  if (error) throw new Error(getServiceErrorMessage(error));

  return { rows: (data ?? []).map(mapRow), total: count ?? 0 };
}

function localToday(timezone: string): string {
  return localDateStr(new Date(), timezone);
}

/**
 * All tasks whose `task_date` falls inside the inclusive `YYYY-MM-DD` range.
 *
 * The calendar used to call `getTasksByDate` once per grid cell, which is 35–42
 * sequential round trips to render a single month. This performs one range
 * query instead. It is the same `tasks` select under the same RLS policies, so
 * the caller still sees exactly the rows their permissions allow.
 */
export async function getTasksByDateRange(startDate: string, endDate: string): Promise<Task[]> {
  const { data, error } = await supabase
    .from("tasks")
    .select("*")
    .gte("task_date", startDate)
    .lte("task_date", endDate)
    .order("start_datetime", { ascending: true });
  if (error) throw new Error(getServiceErrorMessage(error));
  return (data ?? []).map(mapRow);
}

/** Inclusive first/last `YYYY-MM-DD` keys covered by a set of calendar days. */
export function calendarRange(days: Date[]): { start: string; end: string } | null {
  if (days.length === 0) return null;
  return {
    start: calendarDateKey(days[0]),
    end: calendarDateKey(days[days.length - 1]),
  };
}

/**
 * Buckets tasks by their `task_date` for calendar rendering.
 *
 * Pure and exported so the grouping rule is unit testable without a DOM or a
 * network call. Days with no tasks are simply absent from the map, which is what
 * lets an empty day render normally.
 */
export function groupTasksByDate(tasks: Task[]): Record<string, Task[]> {
  const map: Record<string, Task[]> = {};
  for (const task of tasks) {
    if (!task.task_date) continue;
    const bucket = map[task.task_date];
    if (bucket) {
      bucket.push(task);
    } else {
      map[task.task_date] = [task];
    }
  }
  return map;
}

export async function startTask(taskId: string): Promise<Task> {
  return updateTask(taskId, { status: "IN_PROGRESS" });
}

export async function completeTask(taskId: string): Promise<Task> {
  return updateTask(taskId, { status: "COMPLETED" });
}

export async function cancelTask(taskId: string): Promise<Task> {
  return updateTask(taskId, { status: "CANCELLED" });
}

/**
 * Skip one occurrence of a recurring series without ending it: the row is
 * cancelled with skip_generates_next set, so the scheduler still generates
 * the following occurrence when this one's end passes (migration 028).
 * A plain cancelTask leaves the flag false and ends the series.
 */
export async function skipRecurringOccurrence(taskId: string): Promise<Task> {
  return updateTask(taskId, { status: "CANCELLED", skip_generates_next: true });
}
