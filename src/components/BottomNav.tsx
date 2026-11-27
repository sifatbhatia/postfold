import { CalendarDays, CheckCircle2, Mail, Menu, NotebookText } from "lucide-react";
import { useStore, type Section } from "../lib/store";
import { isMobile } from "../lib/platform";
import { cx } from "../lib/util";

const ITEMS: { section: Section; label: string; icon: React.ReactNode }[] = [
  { section: "mail", label: "Mail", icon: <Mail size={22} strokeWidth={1.75} /> },
  { section: "calendar", label: "Calendar", icon: <CalendarDays size={22} strokeWidth={1.75} /> },
  { section: "tasks", label: "Tasks", icon: <CheckCircle2 size={22} strokeWidth={1.75} /> },
  { section: "notes", label: "Notes", icon: <NotebookText size={22} strokeWidth={1.75} /> },
];

const tick = () => {
  if (isMobile) navigator.vibrate?.(6);
};

export function BottomNav() {
  const { section, go, setNavOpen } = useStore();
  const mailish = section === "mail" || section === "inbox" || section === "folder" || section === "upnext";
  return (
    <nav className="bottom-nav flex shrink-0 border-t border-line bg-panel" style={{ paddingBottom: "var(--safe-b)", paddingLeft: "var(--safe-l)", paddingRight: "var(--safe-r)" }}>
      {ITEMS.map((it) => {
        const active = it.section === "mail" ? mailish : section === it.section;
        return (
          <button
            key={it.section}
            data-active={active}
            onClick={() => {
              tick();
              go(it.section);
            }}
            className={cx("bn-item flex h-[52px] flex-1 flex-col items-center justify-center gap-0.5 text-[10.5px] transition-colors", active ? "text-accent" : "text-muted")}
          >
            <span className="bn-icon">{it.icon}</span>
            <span className={cx("bn-label", active && "font-semibold")}>{it.label}</span>
          </button>
        );
      })}
      <button
        data-active={false}
        onClick={() => {
          tick();
          setNavOpen(true);
        }}
        className="bn-item flex h-[52px] flex-1 flex-col items-center justify-center gap-0.5 text-[10.5px] text-muted"
      >
        <span className="bn-icon"><Menu size={22} strokeWidth={1.75} /></span>
        <span className="bn-label">More</span>
      </button>
    </nav>
  );
}
