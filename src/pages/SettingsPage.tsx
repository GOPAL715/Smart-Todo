import { useEffect, useRef, useState, useMemo } from "react";
import { useNavigate, Link } from "react-router-dom";
import { useAuth } from "@/hooks/useAuthContext";
import { useTheme } from "@/hooks/useThemeContext";
import { TIMEZONE_OPTIONS, DEFAULT_TIMEZONE } from "@/utils/dateTime";
import { RETRY_LABEL } from "@/utils/retryControl";
import { ArrowLeft, Globe, Check, Search, Sun, Moon, Monitor, Bell } from "lucide-react";
import {
  getExistingPushSubscription,
  isPushConfigured,
  isPushSupported,
  subscribeToPush,
  unsubscribeFromPush,
} from "@/services/pushService";

function zoneLabel(tz: string): string {
  try {
    const city = tz.split("/").pop() ?? tz;
    const region = tz.includes("/") ? tz.split("/")[0].replace(/_/g, " ") : "UTC";
    const offset = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      timeZoneName: "shortOffset",
    })
      .formatToParts(new Date())
      .find((p) => p.type === "timeZoneName")?.value;
    return `${city.replace(/_/g, " ")} · ${region} · ${offset ?? ""}`;
  } catch {
    return tz;
  }
}

const THEME_OPTIONS = [
  { value: "light" as const, label: "Light", icon: Sun },
  { value: "dark" as const, label: "Dark", icon: Moon },
  { value: "system" as const, label: "System", icon: Monitor },
];

export function SettingsPage() {
  const { user, profile, profileError, updateProfileTimezone, updateProfileEmailNotifications, refreshProfile } = useAuth();
  const { mode, setMode } = useTheme();
  const navigate = useNavigate();

  const [selected, setSelected] = useState(profile?.timezone || DEFAULT_TIMEZONE);
  const [search, setSearch] = useState("");
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  // Browser push state for this device. null = still checking; the
  // unsupported/unconfigured cases short-circuit in the render below.
  const [pushSubscribed, setPushSubscribed] = useState<boolean | null>(null);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushStatus, setPushStatus] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  // Email reminder opt-in mirrors the saved profile value; the render-adjust
  // pattern (same as timezone above) re-syncs when the profile row changes.
  const [emailEnabled, setEmailEnabled] = useState(profile?.email_notifications ?? false);
  const [prevEmailPref, setPrevEmailPref] = useState(profile?.email_notifications);
  if (profile?.email_notifications !== prevEmailPref) {
    setPrevEmailPref(profile?.email_notifications);
    if (profile?.email_notifications !== undefined) setEmailEnabled(profile.email_notifications);
  }
  const [emailBusy, setEmailBusy] = useState(false);

  useEffect(() => {
    if (!user || !isPushConfigured() || !isPushSupported()) return;
    let cancelled = false;
    void getExistingPushSubscription().then((subscription) => {
      if (!cancelled) setPushSubscribed(subscription !== null);
    });
    return () => {
      cancelled = true;
    };
  }, [user]);

  const handleEnablePush = async () => {
    if (!user) return;
    setPushBusy(true);
    setPushStatus(null);
    try {
      const result = await subscribeToPush(user.id);
      if (result.ok) {
        setPushSubscribed(true);
        setPushStatus({ tone: "success", text: "Browser notifications enabled on this device." });
      } else {
        setPushStatus({ tone: "error", text: result.error });
      }
    } finally {
      setPushBusy(false);
    }
  };

  const handleDisablePush = async () => {
    if (!user) return;
    setPushBusy(true);
    setPushStatus(null);
    try {
      const result = await unsubscribeFromPush(user.id);
      if (result.ok) {
        setPushSubscribed(false);
        setPushStatus({ tone: "success", text: "Browser notifications turned off on this device." });
      } else {
        setPushStatus({ tone: "error", text: result.error });
      }
    } finally {
      setPushBusy(false);
    }
  };

  const handleToggleEmail = async () => {
    setEmailBusy(true);
    setPushStatus(null);
    try {
      const result = await updateProfileEmailNotifications(!emailEnabled);
      if (result.ok) {
        setEmailEnabled(!emailEnabled);
        setPushStatus({
          tone: "success",
          text: emailEnabled ? "Email reminders turned off." : "Email reminders enabled.",
        });
      } else {
        setPushStatus({ tone: "error", text: result.error });
      }
    } finally {
      setEmailBusy(false);
    }
  };

  // Keep the editable selection in sync when the profile's timezone arrives
  // or changes (including after a save updates the profile). Adjusted during
  // render — React's documented pattern for this — instead of an effect, so
  // the selection is correct in the same render rather than one commit later.
  // A manual selection is untouched: this only runs when the profile value
  // itself changes.
  const profileTimezone = profile?.timezone;
  const [prevProfileTimezone, setPrevProfileTimezone] = useState(profileTimezone);
  if (profileTimezone !== prevProfileTimezone) {
    setPrevProfileTimezone(profileTimezone);
    if (profileTimezone) setSelected(profileTimezone);
  }

  const savedTimezone = profileTimezone || DEFAULT_TIMEZONE;

  // Open the list scrolled to the saved zone. The options always start with
  // the same popular zones, so without this the list looked "fixed" at the
  // top (Asia/Kolkata first) even when a different zone was saved further
  // down. Runs once, when the profile value first arrives; later selection
  // changes never move the scroll position.
  const rowRefs = useRef(new Map<string, HTMLButtonElement>());
  const scrolledToSavedRef = useRef(false);
  useEffect(() => {
    if (scrolledToSavedRef.current || !profileTimezone) return;
    const row = rowRefs.current.get(selected);
    if (!row || typeof row.scrollIntoView !== "function") return;
    scrolledToSavedRef.current = true;
    row.scrollIntoView({ block: "center" });
  }, [profileTimezone, selected]);

  const zones = useMemo(() => {
    const q = search.trim().toLowerCase();
    const all = TIMEZONE_OPTIONS;
    if (!q) return all;
    return all.filter((tz) => tz.toLowerCase().includes(q) || zoneLabel(tz).toLowerCase().includes(q));
  }, [search]);

  /**
   * Saves through the auth state rather than writing `profiles` directly.
   *
   * This screen used to issue its own update and stop there. The database
   * received the new timezone, but the in-memory profile did not, so
   * `useUserTimezone()` kept returning the old zone for the rest of the session
   * while the screen reported "Timezone updated" — and every task created after
   * that point was converted with the stale UTC offset. Delegating to
   * `updateProfileTimezone` makes the profile in auth state the single source of
   * truth, so the new zone is in effect immediately with no page reload.
   *
   * Success is only reported when the profile in memory was actually updated
   * from the row the database returned; a failure reports the mapped error
   * instead of silently pretending the save worked.
   */
  const handleSave = async () => {
    setSaving(true);
    setStatus(null);
    try {
      const result = await updateProfileTimezone(selected);
      if (result.ok) {
        setStatus({ tone: "success", text: "Timezone updated." });
      } else {
        setStatus({ tone: "error", text: result.error });
      }
    } finally {
      setSaving(false);
    }
  };

  /*
   * A profile read failure is reported by the auth context but was never shown,
   * so a user whose profile could not load was simply left with whatever the
   * screen happened to render. It is surfaced here because Settings is the one
   * place the user can act on it: the retry re-reads the same row.
   *
   * `profileError` is already mapped to safe copy by `profileService`, so no
   * further normalization is applied and no backend detail can reach this text.
   * It is suppressed while a save is in progress or has just reported its own
   * outcome, so the same failure is never shown twice.
   */
  const showProfileError =
    profileError && !saving && status === null ? profileError : "";

  const handleRetryProfile = async () => {
    await refreshProfile();
  };

  return (
    <div className="max-w-2xl mx-auto">
      <button type="button" onClick={() => navigate(-1)} className="btn-ghost mb-4 text-sm">
        <ArrowLeft size={16} />
        Back
      </button>

      <h1 className="text-2xl font-bold text-neutral-900 dark:text-neutral-100 mb-2">Settings</h1>
      <p className="text-sm text-neutral-500 dark:text-neutral-400 mb-6">
        Manage your display preferences and timezone.
      </p>

      {showProfileError && (
        <div
          role="alert"
          className="mb-6 rounded-lg bg-error-50 dark:bg-error-950 border border-error-200 dark:border-error-800 px-4 py-3 text-sm text-error-700 dark:text-error-400 flex items-center justify-between gap-3"
        >
          <span>Unable to load your settings. {showProfileError}</span>
          <button
            type="button"
            onClick={() => void handleRetryProfile()}
            className="text-sm font-medium underline shrink-0"
          >
            {RETRY_LABEL}
          </button>
        </div>
      )}

      {/* Appearance */}
      <div className="card p-6 space-y-4 mb-6">
        <div className="flex items-center gap-2">
          <Sun size={18} className="text-primary-600 dark:text-primary-400" />
          <h2 className="font-semibold text-neutral-900 dark:text-neutral-100">Appearance</h2>
        </div>

        <div className="grid grid-cols-3 gap-3">
          {THEME_OPTIONS.map((opt) => {
            const active = mode === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => setMode(opt.value)}
                aria-pressed={active}
                className={`flex flex-col items-center gap-2 rounded-xl border-2 p-4 transition-all ${
                  active
                    ? "border-primary-500 bg-primary-50 dark:bg-primary-950"
                    : "border-neutral-200 dark:border-neutral-700 hover:border-neutral-300 dark:hover:border-neutral-600 bg-white dark:bg-neutral-800"
                }`}
              >
                <opt.icon
                  size={24}
                  className={active ? "text-primary-600 dark:text-primary-400" : "text-neutral-500 dark:text-neutral-400"}
                />
                <span
                  className={`text-sm font-medium ${
                    active ? "text-primary-700 dark:text-primary-300" : "text-neutral-600 dark:text-neutral-300"
                  }`}
                >
                  {opt.label}
                </span>
                {active && (
                  <span className="w-2 h-2 rounded-full bg-primary-500" />
                )}
              </button>
            );
          })}
        </div>

        <p className="text-xs text-neutral-400">
          {mode === "system"
            ? "Following your operating system preference."
            : `Using ${mode} mode.`}
        </p>
      </div>

      {/* Timezone */}
      <div className="card p-6 space-y-4 mb-6">
        <div className="flex items-center gap-2">
          <Globe size={18} className="text-primary-600 dark:text-primary-400" />
          <h2 className="font-semibold text-neutral-900 dark:text-neutral-100">Timezone</h2>
        </div>

        <p className="text-sm text-neutral-500 dark:text-neutral-400">
          Task dates and times you enter are interpreted in your timezone, and shown
          in it across the app. Changing it does not move your existing tasks.
        </p>

        <div className="relative">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
          <input
            type="text"
            className="input pl-9"
            placeholder="Search timezones..."
            aria-label="Search timezones"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        {/*
          * Rows are a fixed 3.75rem tall (see the row button below), so the
          * container's max-height fits exactly five whole rows plus its own
          * 1px top/bottom borders. The previous max-h-72 (18rem) showed four
          * rows and sliced the fifth mid-text at the container edge.
          */}
        <div className="max-h-[calc(5*3.75rem_+_2px)] overflow-y-auto rounded-lg border border-neutral-200 dark:border-neutral-700 divide-y divide-neutral-100 dark:divide-neutral-800">
          {zones.length === 0 ? (
            <p className="p-4 text-sm text-neutral-400">No timezones match your search.</p>
          ) : (
            zones.map((tz) => {
              const isSelected = tz === selected;
              const isSaved = tz === savedTimezone;
              return (
                <button
                  key={tz}
                  ref={(el) => {
                    if (el) rowRefs.current.set(tz, el);
                    else rowRefs.current.delete(tz);
                  }}
                  type="button"
                  onClick={() => setSelected(tz)}
                  aria-pressed={isSelected}
                  aria-current={isSaved ? true : undefined}
                  className={`w-full h-[3.75rem] flex items-center justify-between gap-3 px-4 text-left transition-colors ${
                    isSelected
                      ? "bg-primary-50 dark:bg-primary-950"
                      : "hover:bg-neutral-50 dark:hover:bg-neutral-800"
                  }`}
                >
                  <div className="min-w-0">
                    <p className={`text-sm font-medium truncate ${isSelected ? "text-primary-700 dark:text-primary-400" : "text-neutral-800 dark:text-neutral-200"}`}>
                      {tz}
                      {isSaved && (
                        <span className="ml-2 inline-flex items-center rounded-full bg-neutral-100 dark:bg-neutral-800 px-1.5 py-0.5 align-middle text-[11px] font-medium text-neutral-500 dark:text-neutral-300">
                          Current
                        </span>
                      )}
                    </p>
                    <p className="text-xs text-neutral-400 truncate">{zoneLabel(tz)}</p>
                  </div>
                  {isSelected && <Check size={16} aria-hidden="true" className="text-primary-600 dark:text-primary-400 shrink-0" />}
                </button>
              );
            })
          )}
        </div>

        <p className="text-xs text-neutral-400">
          Current:{" "}
          <span className="text-neutral-600 dark:text-neutral-300 font-medium">{savedTimezone}</span>
          {selected !== savedTimezone ? (
            <>
              {" · "}Selected:{" "}
              <span className="text-neutral-600 dark:text-neutral-300 font-medium">{selected}</span>
              {" — press Save timezone to apply."}
            </>
          ) : (
            " · New tasks you create after saving will use the selected zone."
          )}
        </p>

        {status && (
          <p
            className={`text-sm rounded-lg px-3 py-2 animate-fade-in ${
              status.tone === "error"
                ? "bg-error-50 text-error-700 border border-error-200 dark:bg-error-950 dark:text-error-400 dark:border-error-800"
                : "bg-success-50 text-success-700 border border-success-200 dark:bg-success-950 dark:text-success-400 dark:border-success-800"
            }`}
          >
            {status.text}
          </p>
        )}

        <div className="flex gap-3">
          <button type="button" onClick={handleSave} disabled={saving || selected === profile?.timezone} className="btn-primary">
            {saving ? "Saving..." : "Save timezone"}
          </button>
          <Link to="/app/dashboard" className="btn-secondary">Done</Link>
        </div>
      </div>

      {/* Browser push notifications */}
      <div className="card p-6 space-y-4">
        <div className="flex items-center gap-2">
          <Bell size={18} className="text-primary-600 dark:text-primary-400" />
          <h2 className="font-semibold text-neutral-900 dark:text-neutral-100">Notifications</h2>
        </div>

        <p className="text-sm text-neutral-500 dark:text-neutral-400">
          Get a system notification when a task is about to start or is overdue,
          even when this tab is closed. In-app notifications are always kept either way.
        </p>

        {!isPushSupported() ? (
          <p className="text-sm text-neutral-400">
            Browser push notifications are not supported in this browser.
          </p>
        ) : !isPushConfigured() ? (
          <p className="text-sm text-neutral-400">
            Browser notifications are not configured for this deployment yet.
          </p>
        ) : pushSubscribed === null ? (
          <p className="text-sm text-neutral-400">Checking this device…</p>
        ) : pushSubscribed ? (
          <>
            <p className="text-sm text-neutral-600 dark:text-neutral-300">
              Enabled on this device. Reminders will also arrive as system notifications.
            </p>
            <div className="flex gap-3">
              <button type="button" onClick={handleDisablePush} disabled={pushBusy} className="btn-secondary">
                {pushBusy ? "Turning off…" : "Turn off browser notifications"}
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="text-sm text-neutral-600 dark:text-neutral-300">
              Not enabled on this device yet.
            </p>
            <div className="flex gap-3">
              <button type="button" onClick={handleEnablePush} disabled={pushBusy} className="btn-primary">
                {pushBusy ? "Enabling…" : "Enable browser notifications"}
              </button>
            </div>
          </>
        )}

        <div className="border-t border-neutral-200 dark:border-neutral-800 pt-4 space-y-3">
          <h3 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">Email reminders</h3>
          <p className="text-sm text-neutral-500 dark:text-neutral-400">
            Also email me a digest when reminders fire. Off by default; in-app
            notifications are always kept either way.
          </p>
          <div className="flex gap-3">
            <button type="button" onClick={handleToggleEmail} disabled={emailBusy} className="btn-secondary">
              {emailBusy ? "Saving..." : emailEnabled ? "Turn off email reminders" : "Enable email reminders"}
            </button>
          </div>
        </div>

        {pushStatus && (
          <p
            role="status"
            className={`text-sm rounded-lg px-3 py-2 animate-fade-in ${
              pushStatus.tone === "error"
                ? "bg-error-50 text-error-700 border border-error-200 dark:bg-error-950 dark:text-error-400 dark:border-error-800"
                : "bg-success-50 text-success-700 border border-success-200 dark:bg-success-950 dark:text-success-400 dark:border-success-800"
            }`}
          >
            {pushStatus.text}
          </p>
        )}
      </div>
    </div>
  );
}
