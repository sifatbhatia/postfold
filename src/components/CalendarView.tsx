import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { addDays, addMonths, addWeeks, endOfMonth, endOfWeek, format, isSameDay, isSameMonth, isToday, startOfDay, startOfMonth, startOfWeek } from "date-fns";
import { openUrl } from "@tauri-apps/plugin-opener";
import { ChevronLeft, ChevronRight, Clock, MapPin, Plus, Trash2, Users, Video } from "lucide-react";
import { api, type Addr, type CalendarRow, type EventRow } from "../lib/api";
import { useStore } from "../lib/store";
import { cx } from "../lib/util";
import { Modal, Spinner, Toggle } from "./ui";
import { RecipientInput } from "./RecipientInput";

type View = "day" | "week" | "month";
const HOUR = 48;

const pad = (n: number) => String(n).padStart(2, "0");
const toLocalInput = (ts: number) => format(new Date(ts * 1000), "yyyy-MM-dd'T'HH:mm");
const toDateInput = (ts: number) => new Date(ts * 1000).toISOString().slice(0, 10);
const fromLocalInput = (s: string) => Math.floor(new Date(s).getTime() / 1000);
const fromDateInput = (s: string) => Math.floor(Date.parse(s + "T00:00:00Z") / 1000);
const utcToLocalDate = (ts: number) => {
  const d = new Date(ts * 1000);
  return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
};
const key = (d: Date) => format(d, "yyyy-MM-dd");

interface Occ {
  e: EventRow;
  startMin: number;
  endMin: number;
  col: number;
  cols: number;
}

function eventsForDay(events: EventRow[], day: Date) {
  const k = key(day);
  const allDay: EventRow[] = [];
  const timed: { e: EventRow; startMin: number; endMin: number }[] = [];
  const d0 = startOfDay(day).getTime() / 1000;
  const d1 = d0 + 86400;
  for (const e of events) {
    if (e.allDay) {
      const s = utcToLocalDate(e.start);
      const en = utcToLocalDate(e.end);
      if (k >= key(s) && k < key(en)) allDay.push(e);
      else if (key(s) === key(en) && k === key(s)) allDay.push(e);
    } else if (e.start < d1 && e.end > d0) {
      timed.push({ e, startMin: Math.max(0, (e.start - d0) / 60), endMin: Math.min(1440, (e.end - d0) / 60) });
    }
  }
  timed.sort((a, b) => a.startMin - b.startMin || b.endMin - a.endMin);
  const out: Occ[] = [];
  let group: Occ[] = [];
  let groupEnd = -1;
  const flush = () => {
    const cols = Math.max(1, ...group.map((g) => g.col + 1));
    group.forEach((g) => (g.cols = cols));
    out.push(...group);
    group = [];
  };
  for (const t of timed) {
    if (t.startMin >= groupEnd && group.length) flush();
    const used = new Set(group.filter((g) => g.endMin > t.startMin).map((g) => g.col));
    let col = 0;
    while (used.has(col)) col++;
    group.push({ ...t, col, cols: 1 });
    groupEnd = Math.max(groupEnd, t.endMin);
  }
  if (group.length) flush();
  return { allDay, timed: out };
}

function MiniMonth({ cursor, onPick }: { cursor: Date; onPick: (d: Date) => void }) {
  const [m, setM] = useState(startOfMonth(cursor));
  useEffect(() => setM(startOfMonth(cursor)), [cursor]);
  const days: Date[] = [];
  for (let d = startOfWeek(m, { weekStartsOn: 1 }); d <= endOfWeek(endOfMonth(m), { weekStartsOn: 1 }); d = addDays(d, 1)) days.push(d);
  return (
    <div>
      <div className="mb-1 flex items-center justify-between px-1">
        <span className="font-semibold">{format(m, "MMMM yyyy")}</span>
        <span>
          <button className="icon-btn size-6" onClick={() => setM(addMonths(m, -1))}><ChevronLeft size={14} /></button>
          <button className="icon-btn size-6" onClick={() => setM(addMonths(m, 1))}><ChevronRight size={14} /></button>
        </span>
      </div>
      <div className="grid grid-cols-7 text-center text-[11px] text-subtle">
        {["M", "T", "W", "T", "F", "S", "S"].map((d, i) => <div key={i} className="py-1">{d}</div>)}
        {days.map((d) => (
          <button
            key={d.toISOString()}
            onClick={() => onPick(d)}
            className={cx("mx-auto grid size-6 place-items-center rounded-full text-[12px]", isToday(d) ? "bg-accent text-accent-fg" : isSameDay(d, cursor) ? "bg-selected text-fg" : isSameMonth(d, m) ? "text-fg hover:bg-hover" : "text-subtle hover:bg-hover")}
          >
            {d.getDate()}
          </button>
        ))}
      </div>
    </div>
  );
}

function EventModal({ init, calendars, onClose }: { init: Partial<EventRow>; calendars: CalendarRow[]; onClose: () => void }) {
  const { accounts, handleError, refresh } = useStore();
  const writable = calendars.filter((c) => c.writable);
  const isNew = !init.id;
  const [title, setTitle] = useState(init.title ?? "");
  const [allDay, setAllDay] = useState(init.allDay ?? false);
  const [start, setStart] = useState(init.allDay ? toDateInput(init.start!) : toLocalInput(init.start!));
  const [end, setEnd] = useState(init.allDay ? toDateInput((init.end ?? init.start!) - (init.end ? 86400 : 0)) : toLocalInput(init.end!));
  const [calId, setCalId] = useState(init.calendarId || writable.find((c) => c.isPrimary)?.id || writable[0]?.id || "local");
  const [location, setLocation] = useState(init.location ?? "");
  const [desc, setDesc] = useState(init.description ?? "");
  const [guests, setGuests] = useState<Addr[]>((init.attendees ?? []).map((a) => ({ name: a.name, address: a.email })));
  const [meet, setMeet] = useState(false);
  const [busy, setBusy] = useState(false);
  const cal = calendars.find((c) => c.id === calId);
  const remote = !!cal?.accountId;
  const me = accounts.find((a) => a.id === cal?.accountId)?.email.toLowerCase();
  const mine = init.attendees?.find((a) => a.email.toLowerCase() === me);

  const onStart = (v: string) => {
    if (!allDay) {
      const diff = fromLocalInput(end) - fromLocalInput(start);
      setStart(v);
      const ns = fromLocalInput(v);
      if (!isNaN(ns)) setEnd(toLocalInput(ns + (diff > 0 ? diff : 3600)));
    } else setStart(v);
  };

  const save = async () => {
    setBusy(true);
    try {
      const s = allDay ? fromDateInput(start) : fromLocalInput(start);
      const e = allDay ? fromDateInput(end) + 86400 : fromLocalInput(end);
      await api.saveEvent({ ...init, title: title.trim() || "(No title)", allDay, start: s, end: Math.max(e, s + 60), calendarId: calId, location, description: desc, attendees: guests.map((g) => ({ email: g.address, name: g.name, status: "" })), addMeet: meet });
      await refresh();
      onClose();
    } catch (err) {
      handleError(err);
    } finally {
      setBusy(false);
    }
  };
  const del = async () => {
    setBusy(true);
    try {
      await api.deleteEvent(init.id!);
      await refresh();
      onClose();
    } catch (err) {
      handleError(err);
      setBusy(false);
    }
  };
  const rsvp = async (r: "accept" | "decline" | "tentative") => {
    try {
      await api.rsvpEvent(init.id!, r);
      await refresh();
      onClose();
    } catch (err) {
      handleError(err);
    }
  };

  return (
    <Modal
      title={isNew ? "New event" : "Edit event"}
      onClose={onClose}
      width={540}
      footer={
        <>
          {!isNew && <button className="btn btn-danger mr-auto" onClick={del} disabled={busy}><Trash2 size={13} /> Delete</button>}
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" onClick={save} disabled={busy}>{busy && <Spinner />} Save</button>
        </>
      }
    >
      <div className="space-y-3">
        <input autoFocus className="field h-10 text-[16px] font-medium" placeholder="Event title" value={title} onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === "Enter" && save()} />
        {init.meetUrl && (
          <button className="btn btn-primary" onClick={() => openUrl(init.meetUrl!)}><Video size={13} /> Join meeting</button>
        )}
        {mine && !isNew && (
          <div className="flex items-center gap-2 rounded-lg bg-sunken p-2">
            <span className="text-muted">Going?</span>
            {(["accept", "tentative", "decline"] as const).map((r) => (
              <button key={r} className="btn h-6 capitalize" onClick={() => rsvp(r)}>{r === "accept" ? "Yes" : r === "decline" ? "No" : "Maybe"}</button>
            ))}
            <span className="ml-auto text-[12px] text-muted">Currently: {mine.status || "pending"}</span>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Clock size={14} className="text-muted" />
          <input type={allDay ? "date" : "datetime-local"} className="field min-w-0 flex-1 basis-44 max-md:basis-[calc(100%-1.5rem)]" value={start} onChange={(e) => onStart(e.target.value)} />
          <span className="text-muted max-md:hidden">to</span>
          <input type={allDay ? "date" : "datetime-local"} className="field min-w-0 flex-1 basis-44 max-md:ml-[22px] max-md:basis-[calc(100%-1.5rem)]" value={end} onChange={(e) => setEnd(e.target.value)} />
        </div>
        <label className="flex items-center gap-2 pl-6">
          <Toggle checked={allDay} onChange={(v) => {
            setAllDay(v);
            if (v) { setStart(start.slice(0, 10)); setEnd(end.slice(0, 10)); }
            else { setStart(`${start.slice(0, 10)}T09:00`); setEnd(`${start.slice(0, 10)}T10:00`); }
          }} />
          All day
        </label>
        <div className="flex items-center gap-2">
          <Users size={14} className="text-muted" />
          <div className="flex-1 rounded-lg border border-line-strong px-2"><RecipientInput value={guests} onChange={setGuests} placeholder="Add guests" /></div>
        </div>
        <div className="flex items-center gap-2">
          <MapPin size={14} className="text-muted" />
          <input className="field" placeholder="Location" value={location} onChange={(e) => setLocation(e.target.value)} />
        </div>
        {isNew && remote && (
          <label className="flex items-center gap-2 pl-6">
            <Toggle checked={meet} onChange={setMeet} />
            Add video conference link
          </label>
        )}
        <textarea className="field" rows={3} placeholder="Description" value={desc} onChange={(e) => setDesc(e.target.value)} />
        <div className="flex items-center gap-2">
          <span className="w-4" />
          <select className="field" value={calId} onChange={(e) => setCalId(e.target.value)}>
            {writable.map((c) => (
              <option key={c.id} value={c.id}>{c.name}{c.accountId ? ` (${accounts.find((a) => a.id === c.accountId)?.email ?? ""})` : ""}</option>
            ))}
          </select>
          {cal && <span className="size-3 shrink-0 rounded-full" style={{ background: cal.color }} />}
        </div>
      </div>
    </Modal>
  );
}

export function CalendarView() {
  const { version, handleError, accounts, setSyncing } = useStore();
  const [view, setView] = useState<View>((localStorage.getItem("cal.view") as View) || (window.innerWidth < 720 ? "day" : "week"));
  const [cursor, setCursor] = useState(new Date());
  const [events, setEvents] = useState<EventRow[]>([]);
  const [cals, setCals] = useState<CalendarRow[]>([]);
  const [modal, setModal] = useState<Partial<EventRow> | null>(null);
  const [now, setNow] = useState(new Date());
  const scroller = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ day: Date; a: number; b: number } | null>(null);

  const range = useMemo(() => {
    if (view === "month") return { from: startOfWeek(startOfMonth(cursor), { weekStartsOn: 1 }), to: endOfWeek(endOfMonth(cursor), { weekStartsOn: 1 }) };
    if (view === "week") return { from: startOfWeek(cursor, { weekStartsOn: 1 }), to: endOfWeek(cursor, { weekStartsOn: 1 }) };
    return { from: startOfDay(cursor), to: new Date(addDays(startOfDay(cursor), 1).getTime() - 1) };
  }, [view, cursor]);

  useEffect(() => {
    localStorage.setItem("cal.view", view);
  }, [view]);
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    api.listCalendars().then(setCals).catch(handleError);
  }, [version]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    api
      .listEvents(Math.floor(range.from.getTime() / 1000) - 86400, Math.floor(range.to.getTime() / 1000) + 86400)
      .then(setEvents)
      .catch(handleError);
  }, [range, version, cals]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (view !== "month") scroller.current?.scrollTo({ top: HOUR * 7.5 });
  }, [view]);

  const sync = async () => {
    setSyncing(true);
    try {
      await api.syncCalendarAll();
    } catch (e) {
      handleError(e);
    } finally {
      setSyncing(false);
    }
  };

  const step = (d: number) => setCursor((c) => (view === "month" ? addMonths(c, d) : view === "week" ? addWeeks(c, d) : addDays(c, d)));
  const days: Date[] = [];
  for (let d = range.from; d <= range.to && days.length < 42; d = addDays(d, 1)) days.push(d);
  const colorOf = (e: EventRow) => cals.find((c) => c.id === e.calendarId)?.color ?? "#6366f1";
  const title = view === "month" ? format(cursor, "MMMM yyyy") : view === "week" ? `${format(range.from, "MMM d")} – ${format(range.to, format(range.from, "MMM") === format(range.to, "MMM") ? "d, yyyy" : "MMM d, yyyy")}` : format(cursor, "EEE, MMM d");

  const newAt = (d: Date, minutes: number, dur = 60) => {
    const s = Math.floor(startOfDay(d).getTime() / 1000) + minutes * 60;
    setModal({ start: s, end: s + dur * 60, allDay: false });
  };
  const openEvent = (e: EventRow) => setModal(e);

  const dragMinutes = useCallback((ev: React.MouseEvent<HTMLDivElement>) => {
    const r = ev.currentTarget.getBoundingClientRect();
    const y = ev.clientY - r.top;
    return Math.max(0, Math.min(1439, Math.round(((y / HOUR) * 60) / 15) * 15));
  }, []);

  useEffect(() => {
    if (!drag) return;
    const up = () => {
      const a = Math.min(drag.a, drag.b);
      const b = Math.max(drag.a, drag.b);
      setDrag(null);
      newAt(drag.day, a, b - a <= 15 ? 60 : b - a);
    };
    window.addEventListener("mouseup", up, { once: true });
    return () => window.removeEventListener("mouseup", up);
  }, [drag]); // eslint-disable-line react-hooks/exhaustive-deps

  const nowTop = (now.getHours() * 60 + now.getMinutes()) * (HOUR / 60);
  const hasRemote = accounts.some((a) => a.auth === "oauth");

  return (
    <div className="flex h-full min-w-0">
      <div className="hidden w-[232px] shrink-0 flex-col gap-4 border-r border-line p-4 lg:flex">
        <button className="btn btn-primary justify-center" onClick={() => newAt(cursor, 9 * 60)}><Plus size={14} /> New event</button>
        <MiniMonth cursor={cursor} onPick={setCursor} />
        <div>
          <div className="mb-1 text-[11px] font-medium uppercase tracking-wide text-subtle">Calendars</div>
          {cals.map((c) => (
            <label key={c.id} className="flex h-7 cursor-default items-center gap-2 rounded-md px-1 hover:bg-hover">
              <input
                type="checkbox"
                checked={c.visible}
                onChange={async (e) => {
                  setCals((x) => x.map((y) => (y.id === c.id ? { ...y, visible: e.target.checked } : y)));
                  await api.setCalendarVisible(c.id, e.target.checked);
                  useStore.getState().refresh();
                }}
                style={{ accentColor: c.color }}
              />
              <span className="flex-1 truncate">{c.name}</span>
            </label>
          ))}
          {!hasRemote && <div className="mt-2 text-[12px] text-muted">Sign in with Google or Microsoft to sync calendars. Local events work offline.</div>}
        </div>
        {hasRemote && <button className="btn justify-center" onClick={sync}>Sync calendars</button>}
      </div>

      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 px-5 py-2 max-md:px-3 md:h-12 md:flex-nowrap md:py-0">
          <h2 className="min-w-0 flex-1 truncate text-[15px] font-semibold max-md:basis-full md:flex-none">{title}</h2>
          <div className="flex items-center">
            <button className="icon-btn" onClick={() => step(-1)}><ChevronLeft size={16} /></button>
            <button className="btn h-6 text-[12px]" onClick={() => setCursor(new Date())}>Today</button>
            <button className="icon-btn" onClick={() => step(1)}><ChevronRight size={16} /></button>
          </div>
          <div className="ml-auto flex rounded-lg border border-line p-0.5">
            {(["day", "week", "month"] as View[]).map((v) => (
              <button key={v} onClick={() => setView(v)} className={cx("h-6 rounded-md px-2.5 text-[12px] capitalize", view === v ? "bg-selected font-medium" : "text-muted hover:bg-hover")}>{v}</button>
            ))}
          </div>
          <button className="icon-btn -mr-1 lg:hidden" title="New event" onClick={() => newAt(cursor, Math.min(23, new Date().getHours() + 1) * 60)}><Plus size={18} /></button>
        </div>

        {view === "month" ? (
          <div className="cal-fill flex min-h-0 flex-1 flex-col px-3 pb-3 max-md:px-1">
            <div className="grid grid-cols-7 border-b border-line text-center text-[11px] font-medium uppercase text-subtle">
              {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => <div key={d} className="py-1.5">{d}</div>)}
            </div>
            <div className="grid min-h-0 flex-1 grid-cols-7" style={{ gridTemplateRows: `repeat(${Math.ceil(days.length / 7)}, 1fr)` }}>
              {days.map((d) => {
                const { allDay, timed } = eventsForDay(events, d);
                const all = [...allDay.map((e) => ({ e, t: "" })), ...timed.map((o) => ({ e: o.e, t: format(new Date(o.e.start * 1000), "HH:mm") }))];
                return (
                  <div key={d.toISOString()} className={cx("min-h-0 overflow-hidden border-b border-r border-line p-1", !isSameMonth(d, cursor) && "bg-sunken/60")} onDoubleClick={() => newAt(d, 9 * 60)}>
                    <div className="mb-0.5 flex justify-end">
                      <span className={cx("grid size-5 place-items-center rounded-full text-[12px]", isToday(d) ? "bg-accent text-accent-fg" : isSameMonth(d, cursor) ? "" : "text-subtle")}>{d.getDate()}</span>
                    </div>
                    {all.slice(0, 3).map(({ e, t }) => (
                      <button key={e.id} onClick={() => openEvent(e)} className="mb-0.5 flex w-full items-center gap-1 truncate rounded px-1 text-left text-[11.5px] hover:brightness-95" style={{ background: colorOf(e) + "26", color: "var(--fg)" }}>
                        <span className="size-1.5 shrink-0 rounded-full" style={{ background: colorOf(e) }} />
                        {t && <span className="text-muted max-md:hidden">{t}</span>}
                        <span className="truncate">{e.title}</span>
                      </button>
                    ))}
                    {all.length > 3 && <button className="px-1 text-[11px] text-muted hover:text-fg" onClick={() => { setCursor(d); setView("day"); }}>+{all.length - 3} more</button>}
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex shrink-0 border-b border-line pl-14 pr-[10px]">
              {days.map((d) => {
                const { allDay } = eventsForDay(events, d);
                return (
                  <div key={d.toISOString()} className="min-w-0 flex-1 border-l border-line px-1 pb-1">
                    <div className="flex items-center justify-center gap-1.5 py-1.5 max-md:flex-col max-md:gap-0.5">
                      <span className="text-[11px] uppercase text-subtle">{format(d, "EEE")}</span>
                      <span className={cx("grid size-6 place-items-center rounded-full text-[13px] font-medium", isToday(d) && "bg-accent text-accent-fg")}>{d.getDate()}</span>
                    </div>
                    {allDay.map((e) => (
                      <button key={e.id} onClick={() => openEvent(e)} className="mb-0.5 block w-full truncate rounded px-1.5 text-left text-[11.5px]" style={{ background: colorOf(e), color: "#fff" }}>{e.title}</button>
                    ))}
                  </div>
                );
              })}
            </div>
            <div ref={scroller} className="relative min-h-0 flex-1 overflow-y-auto">
              <div className="relative flex" style={{ height: HOUR * 24 }}>
                <div className="w-14 shrink-0">
                  {Array.from({ length: 24 }, (_, h) => (
                    <div key={h} className="relative text-right text-[11px] text-subtle" style={{ height: HOUR }}>
                      {h > 0 && <span className="absolute -top-2 right-2">{pad(h)}:00</span>}
                    </div>
                  ))}
                </div>
                {days.map((d) => {
                  const { timed } = eventsForDay(events, d);
                  return (
                    <div
                      key={d.toISOString()}
                      className="relative min-w-0 flex-1 border-l border-line"
                      onMouseDown={(ev) => {
                        if (ev.button !== 0 || ev.target !== ev.currentTarget && !(ev.target as HTMLElement).dataset.slot) return;
                        const m = dragMinutes(ev as unknown as React.MouseEvent<HTMLDivElement>);
                        setDrag({ day: d, a: m, b: m + 15 });
                      }}
                      onMouseMove={(ev) => drag && isSameDay(drag.day, d) && setDrag({ ...drag, b: dragMinutes(ev) + 15 })}
                    >
                      {Array.from({ length: 24 }, (_, h) => (
                        <div key={h} data-slot="1" className="border-t border-line" style={{ height: HOUR }} />
                      ))}
                      {drag && isSameDay(drag.day, d) && (
                        <div className="pointer-events-none absolute inset-x-0.5 rounded bg-accent/25 ring-1 ring-accent" style={{ top: (Math.min(drag.a, drag.b) / 60) * HOUR, height: Math.max(12, (Math.abs(drag.b - drag.a) / 60) * HOUR) }} />
                      )}
                      {timed.map((o) => (
                        <button
                          key={o.e.id + o.startMin}
                          onMouseDown={(e) => e.stopPropagation()}
                          onClick={() => openEvent(o.e)}
                          className="absolute overflow-hidden rounded-md border-l-[3px] px-1.5 py-0.5 text-left text-[11.5px] leading-tight hover:brightness-95"
                          style={{
                            top: (o.startMin / 60) * HOUR,
                            height: Math.max(18, ((o.endMin - o.startMin) / 60) * HOUR - 1),
                            left: `calc(${(o.col / o.cols) * 100}% + 1px)`,
                            width: `calc(${100 / o.cols}% - 3px)`,
                            background: colorOf(o.e) + "2a",
                            borderColor: colorOf(o.e),
                          }}
                        >
                          <div className="truncate font-medium">{o.e.title}</div>
                          <div className="truncate text-muted">{format(new Date(o.e.start * 1000), "HH:mm")}{o.e.location ? ` · ${o.e.location}` : ""}</div>
                        </button>
                      ))}
                      {isToday(d) && (
                        <div className="pointer-events-none absolute inset-x-0 z-10 flex items-center" style={{ top: nowTop }}>
                          <span className="-ml-1 size-2 rounded-full bg-danger" />
                          <span className="h-px flex-1 bg-danger" />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>
      {modal && <EventModal init={modal} calendars={cals} onClose={() => setModal(null)} />}
    </div>
  );
}
