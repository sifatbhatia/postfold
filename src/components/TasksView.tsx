import { useEffect, useMemo, useRef, useState } from "react";
import { format } from "date-fns";
import { Calendar, Check, ChevronDown, ChevronRight, Flag, ListTodo, Mail, Plus, Trash2 } from "lucide-react";
import { api, type TaskList, type TaskRow } from "../lib/api";
import { useStore } from "../lib/store";
import { cx, dayStart, nowSec, parseQuickDate, utcDateToLocal } from "../lib/util";
import { Empty } from "./ui";

const toInput = (ts: number) => (ts ? new Date(ts * 1000).toISOString().slice(0, 10) : "");
const fromInput = (s: string) => (s ? Math.floor(Date.parse(s + "T12:00:00Z") / 1000) : 0);
const dueLabel = (due: number) => {
  const d0 = dayStart(nowSec());
  const dd = utcDateToLocal(due);
  const diff = Math.round((dd - d0) / 86400);
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  if (diff === -1) return "Yesterday";
  return format(new Date(dd * 1000), "MMM d");
};

function TaskItem({ t, selected, onSelect, onToggle, overdue }: { t: TaskRow; selected: boolean; onSelect: () => void; onToggle: () => void; overdue: boolean }) {
  return (
    <div onClick={onSelect} className={cx("group mx-2 flex h-9 items-center gap-3 rounded-lg px-3", selected ? "bg-selected" : "hover:bg-hover")}>
      <button
        onClick={(e) => { e.stopPropagation(); onToggle(); }}
        className={cx("grid size-[17px] shrink-0 place-items-center rounded-full border", t.done ? "border-ok bg-ok text-white" : "border-strong hover:border-accent")}
      >
        {t.done && <Check size={11} strokeWidth={3} />}
      </button>
      <span className={cx("flex-1 truncate", t.done && "text-muted line-through")}>{t.title}</span>
      {t.priority === 2 && <Flag size={12} className="text-danger" />}
      {t.sourceMessage && <Mail size={12} className="text-subtle" />}
      {t.due > 0 && <span className={cx("text-[12px]", overdue && !t.done ? "text-danger" : "text-muted")}>{dueLabel(t.due)}</span>}
    </div>
  );
}

export function TasksView() {
  const { version, handleError, refresh, accounts, toast } = useStore();
  const [tasks, setTasks] = useState<TaskRow[]>([]);
  const [lists, setLists] = useState<TaskList[]>([]);
  const [listId, setListId] = useState<string>("all");
  const [text, setText] = useState("");
  const [sel, setSel] = useState<string | null>(null);
  const [showDone, setShowDone] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    Promise.all([api.listTasks(), api.listTaskLists()])
      .then(([t, l]) => { setTasks(t); setLists(l); })
      .catch(handleError);
  }, [version]); // eslint-disable-line react-hooks/exhaustive-deps

  const today = dayStart(nowSec());
  const visible = tasks.filter((t) => (listId === "all" ? true : listId === "today" ? !t.done && t.due > 0 && utcDateToLocal(t.due) <= today : t.listId === listId));
  const groups = useMemo(() => {
    const g: { label: string; items: TaskRow[]; overdue?: boolean }[] = [
      { label: "Overdue", items: [], overdue: true }, { label: "Today", items: [] }, { label: "Upcoming", items: [] }, { label: "No date", items: [] },
    ];
    for (const t of visible.filter((t) => !t.done)) {
      const d = t.due ? utcDateToLocal(t.due) : 0;
      if (!t.due) g[3].items.push(t);
      else if (d < today) g[0].items.push(t);
      else if (d === today) g[1].items.push(t);
      else g[2].items.push(t);
    }
    return g.filter((x) => x.items.length);
  }, [visible, today]);
  const done = visible.filter((t) => t.done);
  const selected = tasks.find((t) => t.id === sel);
  const defaultList = lists.find((l) => l.id === listId)?.id ?? lists.find((l) => l.id !== "local")?.id ?? "local";

  const add = async () => {
    if (!text.trim()) return;
    const { title, due } = parseQuickDate(text);
    setText("");
    try {
      const t = await api.saveTask({ title, due, listId: defaultList });
      setSel(t.id);
      await refresh();
    } catch (e) {
      handleError(e);
    }
  };
  const patch = async (t: TaskRow, p: Partial<TaskRow>) => {
    setTasks((x) => x.map((y) => (y.id === t.id ? { ...y, ...p } : y)));
    try {
      const r = await api.saveTask({ ...t, ...p });
      if (r.id !== t.id) setSel(r.id);
      await refresh();
    } catch (e) {
      handleError(e);
      refresh();
    }
  };
  const del = async (t: TaskRow) => {
    setSel(null);
    try {
      await api.deleteTask(t.id);
      await refresh();
    } catch (e) {
      handleError(e);
    }
  };

  const listName = (id: string) => {
    const l = lists.find((x) => x.id === id);
    const a = accounts.find((x) => x.id === l?.accountId);
    return l ? `${l.name}${a ? ` · ${a.email}` : ""}` : "";
  };

  const navBtn = (id: string, label: string, icon: React.ReactNode, count?: number) => (
    <button key={id} onClick={() => setListId(id)} className={cx("flex h-7 w-full items-center gap-2 rounded-lg px-2.5 text-left", listId === id ? "bg-selected font-medium" : "hover:bg-hover")}>
      <span className="text-muted">{icon}</span>
      <span className="flex-1 truncate">{label}</span>
      {!!count && <span className="text-[11px] text-muted">{count}</span>}
    </button>
  );

  return (
    <div className="flex h-full min-w-0">
      <div className="w-[210px] shrink-0 space-y-0.5 border-r border-line p-3 max-[719px]:hidden">
        <div className="px-2 pb-2 text-[15px] font-semibold">Tasks</div>
        {navBtn("all", "All tasks", <ListTodo size={14} />, tasks.filter((t) => !t.done).length)}
        {navBtn("today", "Today", <Calendar size={14} />)}
        <div className="px-2.5 pb-1 pt-3 text-[11px] font-medium uppercase tracking-wide text-subtle">Lists</div>
        {lists.map((l) => navBtn(l.id, l.name, <span className="size-1.5 rounded-full bg-muted" />, tasks.filter((t) => t.listId === l.id && !t.done).length))}
      </div>
      <div className="flex min-w-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex h-12 shrink-0 items-center gap-2 px-5 max-md:px-3">
            <Plus size={15} className="text-muted" />
            <input
              ref={input}
              className="h-8 flex-1 bg-transparent outline-none"
              placeholder={window.innerWidth < 720 ? "Add a task…" : 'Add a task… try "Send invoice friday" or "Call Sam tomorrow"'}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && add()}
            />
          </div>
          <div className="chips-scroll flex shrink-0 gap-1 overflow-x-auto px-3 pb-1 min-[720px]:hidden">
            {[{ id: "all", name: "All" }, { id: "today", name: "Today" }, ...lists].map((l) => (
              <button
                key={l.id}
                onClick={() => setListId(l.id)}
                className={cx("h-8 shrink-0 whitespace-nowrap rounded-full px-3.5 text-[13px]", listId === l.id ? "bg-selected font-semibold" : "text-muted hover:bg-hover")}
              >
                {l.name}
              </button>
            ))}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto pb-6">
            {visible.length === 0 ? (
              <Empty icon={<ListTodo size={28} />} title="No tasks" hint="Type above to add one. Press the list icon on any email to turn it into a task." />
            ) : (
              <>
                {groups.map((g) => (
                  <section key={g.label}>
                    <div className="px-5 pb-1 pt-3 text-[12px] font-semibold text-muted">{g.label}</div>
                    {g.items.map((t) => <TaskItem key={t.id} t={t} overdue={!!g.overdue} selected={sel === t.id} onSelect={() => setSel(t.id)} onToggle={() => patch(t, { done: !t.done })} />)}
                  </section>
                ))}
                {done.length > 0 && (
                  <section>
                    <button className="flex items-center gap-1 px-5 pb-1 pt-4 text-[12px] font-semibold text-muted" onClick={() => setShowDone((s) => !s)}>
                      {showDone ? <ChevronDown size={13} /> : <ChevronRight size={13} />} Completed ({done.length})
                    </button>
                    {showDone && done.map((t) => <TaskItem key={t.id} t={t} overdue={false} selected={sel === t.id} onSelect={() => setSel(t.id)} onToggle={() => patch(t, { done: !t.done })} />)}
                  </section>
                )}
              </>
            )}
          </div>
        </div>
        {selected && (
          <div key={selected.id} className="w-[300px] shrink-0 space-y-3 border-l border-line p-4 max-[719px]:fixed max-[719px]:inset-0 max-[719px]:z-30 max-[719px]:w-auto max-[719px]:overflow-y-auto max-[719px]:bg-panel max-[719px]:pt-[calc(var(--safe-t)+1rem)]">
            <input className="field h-9 text-[14px] font-medium" value={selected.title} onChange={(e) => setTasks((x) => x.map((y) => (y.id === selected.id ? { ...y, title: e.target.value } : y)))} onBlur={(e) => patch(selected, { title: e.target.value })} />
            <label className="block">
              <span className="mb-1 block text-[12px] text-muted">Due date</span>
              <div className="flex gap-1">
                <input type="date" className="field" value={toInput(selected.due)} onChange={(e) => patch(selected, { due: fromInput(e.target.value) })} />
                {selected.due > 0 && <button className="btn" onClick={() => patch(selected, { due: 0 })}>Clear</button>}
              </div>
            </label>
            <label className="block">
              <span className="mb-1 block text-[12px] text-muted">Priority</span>
              <select className="field" value={selected.priority} onChange={(e) => patch(selected, { priority: Number(e.target.value) })}>
                <option value={0}>Low</option><option value={1}>Normal</option><option value={2}>High</option>
              </select>
            </label>
            <label className="block">
              <span className="mb-1 block text-[12px] text-muted">Notes</span>
              <textarea className="field" rows={6} value={selected.notes} onChange={(e) => setTasks((x) => x.map((y) => (y.id === selected.id ? { ...y, notes: e.target.value } : y)))} onBlur={(e) => patch(selected, { notes: e.target.value })} />
            </label>
            <div className="text-[12px] text-muted">{listName(selected.listId)}</div>
            {selected.sourceMessage && (
              <button className="btn" onClick={() => toast("Find the original in your inbox by searching its subject", {})}>
                <Mail size={13} /> From email
              </button>
            )}
            <button className="btn btn-danger" onClick={() => del(selected)}><Trash2 size={13} /> Delete</button>
          </div>
        )}
      </div>
    </div>
  );
}
