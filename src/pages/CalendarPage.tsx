import { useState, useMemo, type DragEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getTasksByDateRange, groupTasksByDate, updateTask } from "@/services/taskService";
import type { Task } from "@/types";
import { queryKeys } from "@/services/queryKeys";
import { useUserTimezone } from "@/hooks/useUserTimezone";
import { useAuth } from "@/hooks/useAuthContext";
import {
  getCalendarMonthAnchor,
  getCalendarGridRange,
  getCalendarWeekRange,
  dateFromDateStr,
  toDateStr,
} from "@/utils/dashboardAnalytics";
import { format, isSameMonth, formatTime, localDateStr } from "@/utils/dateTime";
import { Link } from "react-router-dom";
import { ChevronLeft, ChevronRight, Plus, AlertTriangle, RotateCw } from "lucide-react";
import { getServiceErrorMessage } from "@/utils/serviceErrors";
import { getActionErrorMessage } from "@/utils/appError";
import { getDayCellLabel } from "@/utils/notificationPanel";
import { RETRY_LABEL } from "@/utils/retryControl";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function CalendarPage() {
  const userTimezone = useUserTimezone();
  const { user } = useAuth();

  /*
   * The anchor is derived from the user's configured timezone, not the browser's.
   * Previously `new Date()` seeded the state, so a user whose device timezone
   * differed from their profile timezone could open the calendar on the wrong
   * month. `localDateStr` is the same helper the rest of the app uses, so the
   * calendar and the "Today" highlight always agree.
   */
  const todayStr = localDateStr(new Date(), userTimezone);
  const [monthAnchor, setMonthAnchor] = useState(() => getCalendarMonthAnchor(todayStr));
  const [selectedDate, setSelectedDate] = useState(() => dateFromDateStr(todayStr));

  type CalendarViewMode = "month" | "week" | "day";
  const [viewMode, setViewModeState] = useState<CalendarViewMode>(() => {
    const stored = localStorage.getItem("calendar-view");
    return stored === "week" || stored === "day" ? stored : "month";
  });
  const setViewMode = (mode: CalendarViewMode) => {
    localStorage.setItem("calendar-view", mode);
    setViewModeState(mode);
  };

  const { days: calendarDays, startStr: gridStart, endStr: gridEnd } = useMemo(
    () => getCalendarGridRange(monthAnchor),
    [monthAnchor]
  );
  const weekRange = useMemo(() => getCalendarWeekRange(selectedDate), [selectedDate]);

  // One bounded query covers whichever range the active view shows.
  const rangeStartStr =
    viewMode === "month" ? gridStart : viewMode === "week" ? weekRange.startStr : toDateStr(selectedDate);
  const rangeEndStr =
    viewMode === "month" ? gridEnd : viewMode === "week" ? weekRange.endStr : toDateStr(selectedDate);

  const shiftMonth = (delta: number) => {
    setMonthAnchor((current) => {
      const shifted = new Date(current);
      shifted.setUTCMonth(shifted.getUTCMonth() + delta);
      return shifted;
    });
  };

  const addDays = (date: Date, delta: number) => {
    const next = new Date(date);
    next.setUTCDate(next.getUTCDate() + delta);
    return next;
  };

  const shiftStep = (delta: number) => {
    if (viewMode === "month") shiftMonth(delta);
    else if (viewMode === "week") setSelectedDate((current) => addDays(current, delta * 7));
    else setSelectedDate((current) => addDays(current, delta));
  };

  /*
   * One bounded range query for the whole grid, replacing the previous per-day
   * loop (35–42 sequential requests per month). The bounds come from the grid
   * itself, so trailing/leading days outside the month are always covered.
   */
  const {
    data: tasks = [],
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: queryKeys.taskList(user?.id, `calendar-${rangeStartStr}-${rangeEndStr}-${userTimezone}`),
    queryFn: () => getTasksByDateRange(rangeStartStr, rangeEndStr),
    staleTime: 30_000,
    enabled: !!user,
  });

  const tasksByDate = useMemo(() => groupTasksByDate(tasks), [tasks]);

  const selectedTasks = tasksByDate[toDateStr(selectedDate)] ?? [];

  const loadErrorMessage = isError ? getServiceErrorMessage(error) : "";

  // Drag-to-reschedule: tasks in the selected-day list are draggable onto
  // day cells. The schedule tuple (date + existing wall-clock times in the
  // user's zone) goes through updateTask, so reminders rebuild via the
  // existing database trigger. Completed/cancelled tasks are refused here
  // with an explanation instead of silently failing.
  const queryClient = useQueryClient();
  const [draggedTaskId, setDraggedTaskId] = useState<string | null>(null);
  const [dropDateStr, setDropDateStr] = useState<string | null>(null);
  const [moveError, setMoveError] = useState("");

  const rescheduleMutation = useMutation({
    mutationFn: ({ task, dateStr }: { task: Task; dateStr: string }) =>
      updateTask(task.id, {
        taskDate: dateStr,
        startTime: task.start_time,
        endTime: task.end_time,
        timezone: userTimezone,
      }),
    onSuccess: (_data, vars) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.taskRoot() });
      setSelectedDate(dateFromDateStr(vars.dateStr));
    },
    onError: (e) => setMoveError(getActionErrorMessage(e, "Could not move task.")),
  });

  const handleDropOnDate = (e: DragEvent<HTMLElement>, dateStr: string) => {
    e.preventDefault();
    const taskId = e.dataTransfer.getData("text/plain") || draggedTaskId;
    setDropDateStr(null);
    setDraggedTaskId(null);
    if (!taskId) return;
    const task = tasks.find((t) => t.id === taskId);
    if (!task || task.task_date === dateStr) return;
    if (task.status === "COMPLETED" || task.status === "CANCELLED") {
      setMoveError("Completed or cancelled tasks can't be rescheduled.");
      return;
    }
    setMoveError("");
    rescheduleMutation.mutate({ task, dateStr });
  };

  const handleTaskDragStart = (e: DragEvent<HTMLElement>, taskId: string) => {
    setDraggedTaskId(taskId);
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", taskId);
  };

  const handleTaskDragEnd = () => {
    setDraggedTaskId(null);
    setDropDateStr(null);
  };

  const dayDropProps = (dateStr: string) => ({
    onDragOver: (e: DragEvent<HTMLElement>) => {
      if (!draggedTaskId) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      if (dropDateStr !== dateStr) setDropDateStr(dateStr);
    },
    onDragLeave: () => {
      if (dropDateStr === dateStr) setDropDateStr(null);
    },
    onDrop: (e: DragEvent<HTMLElement>) => handleDropOnDate(e, dateStr),
  });

  const renderTaskCard = (task: Task) => (
    <Link
      key={task.id}
      to={`/app/tasks/${task.id}`}
      draggable
      title="Drag to another day to reschedule"
      onDragStart={(e) => handleTaskDragStart(e, task.id)}
      onDragEnd={handleTaskDragEnd}
      className={`block p-3 rounded-lg border border-neutral-100 dark:border-neutral-800 hover:border-neutral-200 dark:hover:border-neutral-700 hover:bg-neutral-50 dark:hover:bg-neutral-800/50 transition-colors cursor-grab ${draggedTaskId === task.id ? "opacity-50" : ""}`}
    >
      <div className="flex items-center gap-2 mb-1">
        <span className={`w-2 h-2 rounded-full ${
          task.priority === "URGENT" ? "bg-error-600" :
          task.priority === "HIGH" ? "bg-error-500" :
          task.priority === "MEDIUM" ? "bg-warning-500" : "bg-success-500"
        }`} />
        <span className="text-sm font-medium text-neutral-900 dark:text-neutral-100">{task.title}</span>
      </div>
      <p className="text-xs text-neutral-500 dark:text-neutral-400 ml-4">
        {formatTime(task.start_datetime, userTimezone)} - {formatTime(task.end_datetime, userTimezone)}
      </p>
      <span className={`badge mt-1.5 ml-4 ${
        task.status === "COMPLETED" ? "bg-success-100 text-success-700 dark:bg-success-950 dark:text-success-400" :
        task.status === "OVERDUE" ? "bg-error-100 text-error-700 dark:bg-error-950 dark:text-error-400" :
        task.status === "IN_PROGRESS" ? "bg-primary-100 text-primary-700 dark:bg-primary-950 dark:text-primary-400" :
        task.status === "CANCELLED" ? "bg-neutral-100 text-neutral-500 dark:bg-neutral-800 dark:text-neutral-500" :
        "bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-400"
      }`}>
        {task.status.replace("_", " ").toLowerCase()}
      </span>
    </Link>
  );

  const renderSelectedTasksList = () =>
    selectedTasks.length === 0 ? (
      <div className="text-center py-8 text-neutral-400">
        <p className="text-sm">
          {isLoading
            ? "Loading tasks..."
            : isError
            ? "Tasks could not be loaded"
            : "No tasks for this date"}
        </p>
      </div>
    ) : (
      <>
        <p className="text-xs text-neutral-400 mb-3">
          Drag a task onto another day to reschedule it.
        </p>
        <div className="space-y-3">{selectedTasks.map(renderTaskCard)}</div>
      </>
    );

  return (
    <div className="max-w-5xl mx-auto space-y-5">
      <div className="flex items-center justify-between flex-wrap gap-4">
        <h1 className="text-2xl font-bold text-neutral-900 dark:text-neutral-100">Calendar</h1>
        <Link to="/app/tasks/new" className="btn-primary">
          <Plus size={16} />
          New Task
        </Link>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Calendar */}
        <div className="lg:col-span-2 card p-4 sm:p-6">
          {/* View switch + period navigation (step unit follows the view) */}
          <div className="flex items-center justify-between flex-wrap gap-3 mb-4">
            <h2 className="text-lg font-semibold text-neutral-900 dark:text-neutral-100">
              {viewMode === "month"
                ? format(monthAnchor, "MMMM yyyy")
                : viewMode === "week"
                ? `${format(weekRange.days[0], "d MMMM")} – ${format(weekRange.days[6], "d MMMM yyyy")}`
                : format(selectedDate, "d MMMM yyyy")}
            </h2>
            <div className="flex items-center gap-3 flex-wrap">
              <div
                className="flex rounded-lg border border-neutral-200 dark:border-neutral-700 p-0.5"
                role="group"
                aria-label="Calendar view"
              >
                {(["month", "week", "day"] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setViewMode(mode)}
                    aria-pressed={viewMode === mode}
                    className={`px-3 py-1.5 text-sm rounded-md capitalize ${
                      viewMode === mode
                        ? "bg-primary-600 text-white"
                        : "text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                    }`}
                  >
                    {mode}
                  </button>
                ))}
              </div>
              <div className="flex gap-1">
                <button
                  type="button"
                  onClick={() => shiftStep(-1)}
                  className="p-2 rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-800"
                  aria-label={viewMode === "month" ? "Previous month" : viewMode === "week" ? "Previous week" : "Previous day"}
                >
                  <ChevronLeft size={18} className="text-neutral-600 dark:text-neutral-400" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMonthAnchor(getCalendarMonthAnchor(todayStr));
                    setSelectedDate(dateFromDateStr(todayStr));
                  }}
                  className="px-3 py-1.5 text-sm rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-600 dark:text-neutral-400"
                >
                  Today
                </button>
                <button
                  type="button"
                  onClick={() => shiftStep(1)}
                  className="p-2 rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-800"
                  aria-label={viewMode === "month" ? "Next month" : viewMode === "week" ? "Next week" : "Next day"}
                >
                  <ChevronRight size={18} className="text-neutral-600 dark:text-neutral-400" aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>

          {/* Loading / error banner */}
          {isLoading && (
            <div
              role="status"
              aria-live="polite"
              className="flex items-center gap-2 text-sm text-neutral-500 dark:text-neutral-400 mb-3"
            >
              <span className="w-4 h-4 border-2 border-primary-600 border-t-transparent rounded-full animate-spin" />
              Loading tasks...
            </div>
          )}

          {isError && (
            <div
              role="alert"
              className="mb-3 rounded-lg bg-error-50 dark:bg-error-950 border border-error-200 dark:border-error-800 px-4 py-3 text-sm text-error-700 dark:text-error-400"
            >
              <p className="flex items-start gap-2">
                <AlertTriangle size={16} className="shrink-0 mt-0.5" />
                <span>{loadErrorMessage}</span>
              </p>
              <button
                type="button"
                onClick={() => void refetch()}
                className="btn-secondary mt-3"
              >
                <RotateCw size={16} />
                {RETRY_LABEL}
              </button>
            </div>
          )}

          {moveError && (
            <div
              role="alert"
              className="mb-3 rounded-lg bg-error-50 dark:bg-error-950 border border-error-200 dark:border-error-800 px-4 py-3 text-sm text-error-700 dark:text-error-400"
            >
              {moveError}
            </div>
          )}

          {viewMode === "month" && (
            <>
          {/* Weekday headers */}
          <div className="grid grid-cols-7 mb-2">
            {WEEKDAYS.map((day) => (
              <div key={day} className="text-center text-xs font-medium text-neutral-400 py-2">
                {day}
              </div>
            ))}
          </div>

          {/* Days grid */}
          <div className="grid grid-cols-7 gap-1">
            {calendarDays.map((day) => {
              // Day keys are derived in UTC so the grid never shifts with the
              // browser's offset; `todayStr` supplies the user's own today.
              const dateStr = toDateStr(day);
              const dayTasks = tasksByDate[dateStr] ?? [];
              const isToday = dateStr === todayStr;
              const isSelected = dateStr === toDateStr(selectedDate);
              const inMonth = isSameMonth(day, monthAnchor);

              return (
                <button
                  key={dateStr}
                  type="button"
                  onClick={() => setSelectedDate(day)}
                  aria-label={getDayCellLabel(day, dayTasks.length, (d) => format(d, "d MMMM yyyy"))}
                  aria-pressed={isSelected}
                  onDragOver={(e) => {
                    if (!draggedTaskId) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "move";
                    if (dropDateStr !== dateStr) setDropDateStr(dateStr);
                  }}
                  onDragLeave={() => {
                    if (dropDateStr === dateStr) setDropDateStr(null);
                  }}
                  onDrop={(e) => handleDropOnDate(e, dateStr)}
                  className={`min-h-[60px] sm:min-h-[80px] p-1.5 rounded-lg border transition-all text-left ${dropDateStr === dateStr ? "ring-2 ring-primary-500 " : ""}${
                    isSelected
                      ? "border-primary-500 bg-primary-50 dark:bg-primary-950"
                      : isToday
                      ? "border-primary-300 dark:border-primary-700 bg-primary-50/30 dark:bg-primary-950/30"
                      : "border-neutral-100 dark:border-neutral-800 hover:border-neutral-200 dark:hover:border-neutral-700 hover:bg-neutral-50 dark:hover:bg-neutral-800/50"
                  } ${!inMonth ? "opacity-40" : ""}`}
                >
                  <span className={`text-xs font-medium ${isToday ? "text-primary-600 dark:text-primary-400" : "text-neutral-600 dark:text-neutral-400"}`}>
                    {format(day, "d")}
                  </span>
                  <div className="mt-1 space-y-0.5">
                    {dayTasks.slice(0, 3).map((t) => (
                      <div
                        key={t.id}
                        className={`text-[10px] px-1 py-0.5 rounded truncate ${
                          t.priority === "URGENT"
                            ? "bg-error-200 text-error-800 dark:bg-error-900 dark:text-error-300 font-semibold"
                            : t.priority === "HIGH"
                            ? "bg-error-100 text-error-700 dark:bg-error-950 dark:text-error-400"
                            : t.priority === "MEDIUM"
                            ? "bg-warning-100 text-warning-700 dark:bg-warning-950 dark:text-warning-400"
                            : "bg-success-100 text-success-700 dark:bg-success-950 dark:text-success-400"
                        }`}
                      >
                        {t.title}
                      </div>
                    ))}
                    {dayTasks.length > 3 && (
                      <p className="text-[10px] text-neutral-400 px-1">+{dayTasks.length - 3} more</p>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
            </>
          )}

          {viewMode === "week" && (
            <div className="overflow-x-auto">
              <div className="min-w-[640px]">
                <div className="grid grid-cols-7 mb-2">
                  {WEEKDAYS.map((day) => (
                    <div key={day} className="text-center text-xs font-medium text-neutral-400 py-2">
                      {day}
                    </div>
                  ))}
                </div>
                <div className="grid grid-cols-7 gap-1">
                  {weekRange.days.map((day) => {
                    const dateStr = toDateStr(day);
                    const dayTasks = tasksByDate[dateStr] ?? [];
                    const isToday = dateStr === todayStr;
                    const isSelected = dateStr === toDateStr(selectedDate);
                    return (
                      <div
                        key={dateStr}
                        {...dayDropProps(dateStr)}
                        className={`min-h-[180px] rounded-lg border p-1.5 flex flex-col ${
                          isSelected
                            ? "border-primary-500 bg-primary-50 dark:bg-primary-950"
                            : isToday
                            ? "border-primary-300 dark:border-primary-700 bg-primary-50/30 dark:bg-primary-950/30"
                            : "border-neutral-100 dark:border-neutral-800"
                        } ${dropDateStr === dateStr ? "ring-2 ring-primary-500" : ""}`}
                      >
                        <button
                          type="button"
                          onClick={() => setSelectedDate(day)}
                          aria-label={getDayCellLabel(day, dayTasks.length, (d) => format(d, "d MMMM yyyy"))}
                          aria-pressed={isSelected}
                          className="text-left mb-1"
                        >
                          <span className="block text-[10px] font-medium text-neutral-400">
                            {WEEKDAYS[day.getUTCDay()]}
                          </span>
                          <span className={`text-sm font-medium ${isToday ? "text-primary-600 dark:text-primary-400" : "text-neutral-700 dark:text-neutral-300"}`}>
                            {format(day, "d")}
                          </span>
                        </button>
                        <div className="space-y-1 overflow-y-auto">
                          {dayTasks.map((task) => (
                            <Link
                              key={task.id}
                              to={`/app/tasks/${task.id}`}
                              draggable
                              title="Drag to another day to reschedule"
                              onDragStart={(e) => handleTaskDragStart(e, task.id)}
                              onDragEnd={handleTaskDragEnd}
                              className={`block text-[11px] px-1.5 py-1 rounded truncate cursor-grab ${
                                task.priority === "URGENT"
                                  ? "bg-error-200 text-error-800 dark:bg-error-900 dark:text-error-300 font-semibold"
                                  : task.priority === "HIGH"
                                  ? "bg-error-100 text-error-700 dark:bg-error-950 dark:text-error-400"
                                  : task.priority === "MEDIUM"
                                  ? "bg-warning-100 text-warning-700 dark:bg-warning-950 dark:text-warning-400"
                                  : "bg-success-100 text-success-700 dark:bg-success-950 dark:text-success-400"
                              } ${draggedTaskId === task.id ? "opacity-50" : ""}`}
                            >
                              {task.title} · {formatTime(task.start_datetime, userTimezone)}
                            </Link>
                          ))}
                          {dayTasks.length === 0 && (
                            <p className="text-[10px] text-neutral-400 px-1 pt-1">No tasks</p>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {viewMode === "day" && renderSelectedTasksList()}
        </div>

        {/* Selected date tasks (hidden in Day view, which shows the same list) */}
        {viewMode !== "day" && (
        <div className="card p-4 sm:p-6">
          <h2 className="font-semibold text-neutral-900 dark:text-neutral-100 mb-1">
            {format(selectedDate, "d MMMM yyyy")}
          </h2>
          <p className="text-xs text-neutral-400 mb-4">
            {selectedTasks.length} task{selectedTasks.length !== 1 ? "s" : ""}
          </p>
          {renderSelectedTasksList()}
        </div>
        )}
      </div>
    </div>
  );
}
