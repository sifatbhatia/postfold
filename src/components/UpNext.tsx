import { useEffect, useState } from "react";
import { format } from "date-fns";
import { openUrl } from "@tauri-apps/plugin-opener";
import { CalendarClock, CheckCircle2, Mail, Video } from "lucide-react";
import { api, type EventRow, type TaskRow, type ThreadRow } from "../lib/api";
import { useStore } from "../lib/store";
import { dayStart, nowSec, relDay, utcDateToLocal } from "../lib/util";
import { Dot } from "./ui";

function Section({ title, icon, children, action }: { title: string; icon: React.ReactNode; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <section className="mb-6">
      <div className="mb-2 flex items-center gap-2 text-[12px] font-semibold uppercase tracking-wide text-muted">
        {icon}
        {title}
        <span className="ml-auto normal-case tracking-normal">{action}</span>
      </div>
      <div className="rounded-xl border border-line">{children}</div>
    </section>
  );
}

export function UpNext() {
  const { version, go, openThread, handleError, counts } = useStore();
  const [events, setEvents] = useState<EventRow[]>([]);
  const [tasks, setTasks] = useState<TaskRow[]>([]);
  const [needs, setNeeds] = useState<ThreadRow[]>([]);
  const [now, setNow] = useState(nowSec());

  useEffect(() => {
    const t = setInterval(() => setNow(nowSec()), 30000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    const from = dayStart(nowSec());
    Promise.all([api.listEvents(from, from + 3 * 86400), api.listTasks(), api.listThreads({ role: "inbox", view: "needs", limit: 6 })])
      .then(([e, t, n]) => { setEvents(e); setTasks(t); setNeeds(n); })
      .catch(handleError);
  }, [version]); // eslint-disable-line react-hooks/exhaustive-deps

  const upcoming = events.filter((e) => (e.allDay ? utcDateToLocal(e.end) : e.end) >= now).sort((a, b) => a.start - b.start).slice(0, 12);
  const due = tasks.filter((t) => !t.done && t.due > 0 && utcDateToLocal(t.due) <= dayStart(now));
  const next = upcoming.find((e) => !e.allDay);
  const greeting = new Date().getHours() < 12 ? "Good morning" : new Date().getHours() < 18 ? "Good afternoon" : "Good evening";

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-[760px] px-4 py-5 md:px-8 md:py-8">
        <h1 className="text-[22px] font-semibold">{greeting}</h1>
        <p className="mb-6 mt-1 text-muted">
          {format(new Date(), "EEEE, MMMM d")} · {counts.needs} need{counts.needs === 1 ? "s" : ""} your reply · {due.length} task{due.length === 1 ? "" : "s"} due
        </p>

        {next && (
          <div className="mb-6 flex items-center gap-4 rounded-xl border border-accent/30 bg-accent/5 p-4">
            <div className="text-center">
              <div className="text-[11px] uppercase text-accent">{next.start <= now ? "Now" : "Next"}</div>
              <div className="text-[18px] font-semibold tabular-nums">{format(new Date(next.start * 1000), "HH:mm")}</div>
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[14px] font-semibold">{next.title}</div>
              <div className="truncate text-muted">{relDay(next.start)}{next.location ? ` · ${next.location}` : ""}{next.attendees.length ? ` · ${next.attendees.length} guests` : ""}</div>
            </div>
            {next.meetUrl && <button className="btn btn-primary" onClick={() => openUrl(next.meetUrl)}><Video size={13} /> Join</button>}
          </div>
        )}

        <Section title="Schedule" icon={<CalendarClock size={14} />} action={<button className="text-accent" onClick={() => go("calendar")}>Open calendar</button>}>
          {upcoming.length === 0 ? <div className="p-4 text-muted">Nothing scheduled in the next 3 days.</div> : upcoming.map((e) => (
            <div key={e.id} className="flex items-center gap-3 border-b border-line px-4 py-2 last:border-0">
              <span className="w-24 shrink-0 text-muted max-md:w-20">{relDay(e.allDay ? utcDateToLocal(e.start) : e.start)}</span>
              <span className="w-20 shrink-0 tabular-nums max-md:w-14">{e.allDay ? "All day" : format(new Date(e.start * 1000), "HH:mm")}</span>
              <span className="flex-1 truncate font-medium">{e.title}</span>
              {e.meetUrl && <button className="icon-btn" title="Join" onClick={() => openUrl(e.meetUrl)}><Video size={14} /></button>}
            </div>
          ))}
        </Section>

        <Section title="Tasks due" icon={<CheckCircle2 size={14} />} action={<button className="text-accent" onClick={() => go("tasks")}>Open tasks</button>}>
          {due.length === 0 ? <div className="p-4 text-muted">No tasks due today.</div> : due.map((t) => (
            <div key={t.id} className="flex items-center gap-3 border-b border-line px-4 py-2 last:border-0">
              <button
                className="size-[17px] shrink-0 rounded-full border border-strong hover:border-ok"
                onClick={async () => { await api.saveTask({ ...t, done: true }); useStore.getState().refresh(); }}
              />
              <span className="flex-1 truncate">{t.title}</span>
              <span className={utcDateToLocal(t.due) < dayStart(now) ? "text-danger" : "text-muted"}>{relDay(utcDateToLocal(t.due))}</span>
            </div>
          ))}
        </Section>

        <Section title="Needs you" icon={<Mail size={14} />} action={<button className="text-accent" onClick={() => go("mail")}>Open mail</button>}>
          {needs.length === 0 ? <div className="p-4 text-muted">You're all caught up.</div> : needs.map((r) => (
            <button key={r.id} onClick={() => openThread(r)} className="flex w-full items-center gap-3 border-b border-line px-4 py-2 text-left last:border-0 hover:bg-hover max-md:flex-wrap max-md:gap-y-0.5">
              <span className="w-32 shrink-0 truncate font-medium max-md:w-auto max-md:min-w-0 max-md:flex-1">{r.fromName || r.fromAddr}</span>
              <span className="flex-1 truncate max-md:order-last max-md:basis-full max-md:text-muted">{r.subject}</span>
              {r.action && <span className="flex shrink-0 items-center gap-1.5 rounded-full border border-line px-2 text-[12px] text-muted"><Dot color="var(--warn)" size={6} />{r.action}</span>}
            </button>
          ))}
        </Section>
      </div>
    </div>
  );
}
