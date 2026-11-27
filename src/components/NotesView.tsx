import { useEffect, useRef, useState } from "react";
import { format } from "date-fns";
import { ArrowLeft, NotebookText, Pin, PinOff, Plus, Search, Trash2 } from "lucide-react";
import { useIsPhone } from "../lib/platform";
import { api, type NoteRow } from "../lib/api";
import { useStore } from "../lib/store";
import { cx } from "../lib/util";
import { Empty } from "./ui";

export function NotesView() {
  const { handleError } = useStore();
  const [notes, setNotes] = useState<NoteRow[]>([]);
  const [sel, setSel] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const load = () => api.listNotes().then(setNotes).catch(handleError);
  useEffect(() => {
    load();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const filtered = notes.filter((n) => !q || (n.title + n.body).toLowerCase().includes(q.toLowerCase()));
  const cur = notes.find((n) => n.id === sel);

  const create = async () => {
    const n = await api.saveNote({ title: "", body: "" });
    setNotes((x) => [n, ...x]);
    setSel(n.id);
  };
  const edit = (n: NoteRow, p: Partial<NoteRow>) => {
    const next = { ...n, ...p };
    setNotes((x) => x.map((y) => (y.id === n.id ? next : y)));
    clearTimeout(timer.current);
    timer.current = setTimeout(() => api.saveNote(next).then(() => load()).catch(handleError), 500);
  };
  const del = async (n: NoteRow) => {
    setSel(null);
    await api.deleteNote(n.id);
    load();
  };

  const phone = useIsPhone();
  return (
    <div className="flex h-full min-w-0">
      <div className={cx("flex shrink-0 flex-col border-r border-line", phone ? (cur ? "hidden" : "w-full border-r-0") : "w-[280px]")}>
        <div className="flex items-center gap-2 px-3 pb-2 pt-3 md:pt-4">
          <span className="flex-1 px-1 text-[15px] font-semibold max-md:hidden">Notes</span>
          <div className="flex min-w-0 flex-1 items-center gap-2 rounded-lg bg-sunken px-2.5 md:flex-none">
            <Search size={13} className="shrink-0 text-muted" />
            <input className="h-8 min-w-0 flex-1 bg-transparent outline-none md:w-40" placeholder="Search notes" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <button className="icon-btn shrink-0" title="New note" onClick={create}><Plus size={16} /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
          {filtered.length === 0 && (
            <div className="grid place-items-center gap-2 px-6 py-16 text-center">
              <NotebookText size={26} className="text-subtle" />
              <div className="font-medium">{q ? "No matches" : "No notes yet"}</div>
              <div className="text-[12px] text-muted">{q ? "Try different words." : "Tap + to write your first note. Notes stay on this device."}</div>
            </div>
          )}
          {filtered.map((n) => (
            <button key={n.id} onClick={() => setSel(n.id)} className={cx("mb-0.5 block w-full rounded-lg px-3 py-2 text-left", sel === n.id ? "bg-selected" : "hover:bg-hover")}>
              <div className="flex items-center gap-1 truncate font-medium">
                {n.pinned && <Pin size={11} className="text-muted" />}
                {n.title || "Untitled"}
              </div>
              <div className="flex gap-2 text-[12px] text-muted">
                <span className="shrink-0">{format(new Date(n.updated * 1000), "MMM d")}</span>
                <span className="truncate">{n.body.replace(/\s+/g, " ").slice(0, 60) || "No content"}</span>
              </div>
            </button>
          ))}
        </div>
      </div>
      <div className={cx("min-w-0 flex-1", phone && !cur && "hidden")}>
        {cur ? (
          <div key={cur.id} className="mx-auto flex h-full max-w-[760px] flex-col px-4 py-4 md:px-8 md:py-6">
            <div className="mb-3 flex items-center gap-1">
              {phone && <button className="icon-btn" title="Back" onClick={() => setSel(null)}><ArrowLeft size={18} /></button>}
              <span className="flex-1 text-[12px] text-muted">Edited {format(new Date(cur.updated * 1000), "MMM d, HH:mm")}</span>
              <button className="icon-btn" title={cur.pinned ? "Unpin" : "Pin"} onClick={() => edit(cur, { pinned: !cur.pinned })}>{cur.pinned ? <PinOff size={15} /> : <Pin size={15} />}</button>
              <button className="icon-btn" title="Delete" onClick={() => del(cur)}><Trash2 size={15} /></button>
            </div>
            <input autoFocus={!cur.title && !cur.body} className="mb-2 bg-transparent text-[22px] font-semibold outline-none" placeholder="Title" value={cur.title} onChange={(e) => edit(cur, { title: e.target.value })} />
            <textarea className="min-h-0 flex-1 resize-none bg-transparent text-[14px] leading-relaxed outline-none" placeholder="Start writing…" value={cur.body} onChange={(e) => edit(cur, { body: e.target.value })} />
          </div>
        ) : (
          <Empty icon={<NotebookText size={28} />} title="Select or create a note" hint="Notes stay on this device.">
            <button className="btn btn-primary mt-2" onClick={create}><Plus size={13} /> New note</button>
          </Empty>
        )}
      </div>
    </div>
  );
}
