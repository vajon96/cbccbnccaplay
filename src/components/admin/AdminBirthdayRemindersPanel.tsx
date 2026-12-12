import { useMemo, useState } from "react";
import { Cake, Calendar, Check, CheckCheck, Shield } from "lucide-react";
import { resolveMediaUrl } from "../../lib/api";
import {
  type AdminBirthdayReminder,
  type UpcomingBirthdayPreview,
  formatRemainingDaysLabel,
  sanitizeBirthdayPhotoUrl,
} from "../../lib/cadetBirthday";

function ReminderAvatar({ name, photoUrl }: { name: string; photoUrl?: string }) {
  const [failed, setFailed] = useState(false);
  const src = useMemo(() => {
    const safe = sanitizeBirthdayPhotoUrl(photoUrl);
    return safe ? resolveMediaUrl(safe) : "";
  }, [photoUrl]);

  const initials = useMemo(() => {
    const parts = String(name || "")
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    if (parts.length === 0) return "BN";
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
  }, [name]);

  if (!src || failed) {
    return (
      <div className="w-12 h-12 rounded-xl bg-[#002147] border border-[#C5A059]/40 flex flex-col items-center justify-center text-[#E5C784] shrink-0">
        <Shield className="w-3.5 h-3.5 text-[#C5A059]" />
        <span className="text-[11px] font-extrabold leading-none mt-0.5">{initials}</span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={name}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="w-12 h-12 rounded-xl object-cover object-top border border-[#C5A059]/50 bg-[#00152E] shrink-0"
    />
  );
}

interface AdminBirthdayRemindersPanelProps {
  reminders: AdminBirthdayReminder[];
  upcomingWeek?: UpcomingBirthdayPreview[];
  dhakaDate?: string;
  compact?: boolean;
  onMarkRead: (id: string) => void;
  onMarkAllRead: () => void;
  onOpenNotificationsTab?: () => void;
}

export function AdminBirthdayRemindersPanel({
  reminders,
  upcomingWeek = [],
  dhakaDate,
  compact = false,
  onMarkRead,
  onMarkAllRead,
  onOpenNotificationsTab,
}: AdminBirthdayRemindersPanelProps) {
  const unreadCount = reminders.filter((r) => !r.isRead).length;

  // In compact Overview mode, hide panel cleanly when there are zero reminders & zero upcoming birthdays
  if (compact && reminders.length === 0 && upcomingWeek.length === 0) {
    return null;
  }

  const visibleReminders = compact ? reminders.slice(0, 4) : reminders;

  return (
    <section
      aria-label="Upcoming Birthday Reminders"
      data-testid="admin-birthday-reminders-panel"
      className="bg-[#061830] border border-[#C5A059]/30 rounded-2xl p-5 md:p-6 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-[#C5A059]/15 border border-[#C5A059]/35 text-[#C5A059] flex items-center justify-center shrink-0">
            <Cake size={18} />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-sm font-black uppercase tracking-wider text-white">
                Upcoming Birthday Reminder
              </h2>
              {unreadCount > 0 && (
                <span className="text-[11px] font-bold font-mono text-[#002147] bg-[#C5A059] px-2 py-0.5 rounded tabular-nums">
                  {unreadCount} new
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-400">
              Automatic informational alerts (7d, 3d, 1d &amp; birthday) · Home wishes run automatically
              {dhakaDate ? ` · BST ${dhakaDate}` : ""}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {unreadCount > 0 && (
            <button
              type="button"
              onClick={onMarkAllRead}
              className="px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] font-bold text-[#E5C784] flex items-center gap-1.5 cursor-pointer"
            >
              <CheckCheck size={13} />
              <span>Mark all read</span>
            </button>
          )}
          {compact && onOpenNotificationsTab && reminders.length > 4 && (
            <button
              type="button"
              onClick={onOpenNotificationsTab}
              className="px-3 py-1.5 rounded-xl bg-[#C5A059]/15 hover:bg-[#C5A059]/25 text-[11px] font-bold text-[#C5A059] cursor-pointer"
            >
              View all ({reminders.length})
            </button>
          )}
        </div>
      </div>

      {visibleReminders.length > 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {visibleReminders.map((item) => {
            const isToday = item.remainingDays === 0;
            return (
              <div
                key={item.id}
                data-testid={`birthday-reminder-card-${item.id}`}
                className={`rounded-xl p-4 border transition-colors flex items-start gap-3.5 ${
                  item.isRead
                    ? "bg-[#020B18]/70 border-white/10 opacity-80"
                    : isToday
                    ? "bg-[#0A2447] border-[#C5A059]/60"
                    : "bg-[#020B18] border-[#C5A059]/30"
                }`}
              >
                <ReminderAvatar name={item.cadetName} photoUrl={item.photoUrl} />

                <div className="min-w-0 flex-1 space-y-1.5 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-[#C5A059]">
                        {isToday
                          ? "Birthday Today · Home Wishes Active"
                          : `Reminder · ${item.milestoneDays} Day Schedule`}
                      </p>
                      <p className="text-sm font-extrabold text-white truncate">
                        {item.cadetName}
                      </p>
                    </div>
                    {!item.isRead && (
                      <button
                        type="button"
                        onClick={() => onMarkRead(item.id)}
                        title="Mark reminder as read"
                        aria-label={`Mark reminder for ${item.cadetName} as read`}
                        className="p-1.5 rounded-lg bg-white/5 hover:bg-[#C5A059] text-slate-300 hover:text-[#002147] transition-colors shrink-0 cursor-pointer"
                      >
                        <Check size={13} />
                      </button>
                    )}
                  </div>

                  <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-3 gap-y-1 text-[11px] text-slate-300 pt-0.5">
                    <div>
                      <dt className="text-slate-500 inline">Cadet Number: </dt>
                      <dd className="inline font-mono font-bold text-slate-100 tabular-nums">
                        {item.cadetNumber}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-500 inline">Remaining Days: </dt>
                      <dd
                        className={`inline font-mono font-bold tabular-nums ${
                          isToday ? "text-emerald-300" : "text-[#E5C784]"
                        }`}
                      >
                        {formatRemainingDaysLabel(item.remainingDays)}
                      </dd>
                    </div>
                    <div className="sm:col-span-2 flex items-center gap-1.5">
                      <Calendar size={12} className="text-[#C5A059] shrink-0" />
                      <dt className="text-slate-500 inline">Birthday Date: </dt>
                      <dd className="inline font-semibold text-white tabular-nums">
                        {item.birthdayDateFormatted}
                      </dd>
                    </div>
                  </dl>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="rounded-xl bg-[#020B18] border border-white/10 p-5 text-xs text-slate-400">
          No scheduled birthday alerts due on today&apos;s 7 / 3 / 1 / 0-day milestones.
        </div>
      )}

      {/* Next 7 Days Calendar Lookahead */}
      {!compact && upcomingWeek.length > 0 && (
        <div className="pt-3 border-t border-white/10 space-y-2.5">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
            Cadets With Birthdays in Next 7 Days ({upcomingWeek.length})
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {upcomingWeek.map((entry) => (
              <div
                key={`${entry.cadetNumber}-${entry.birthdayDateIso}`}
                className="flex items-center gap-3 p-2.5 rounded-xl bg-[#020B18] border border-white/10 text-xs"
              >
                <ReminderAvatar name={entry.cadetName} photoUrl={entry.photoUrl} />
                <div className="min-w-0 flex-1">
                  <p className="font-bold text-white truncate">{entry.cadetName}</p>
                  <p className="text-[11px] font-mono text-slate-400 tabular-nums">
                    #{entry.cadetNumber} · {entry.birthdayDateFormatted}
                  </p>
                  <p className="text-[11px] font-bold text-[#E5C784] tabular-nums">
                    {formatRemainingDaysLabel(entry.remainingDays)}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
