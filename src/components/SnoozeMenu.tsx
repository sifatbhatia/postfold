import { useState } from "react";
import { addDays, addHours, nextMonday, nextSaturday, setHours, setMinutes, startOfDay } from "date-fns";
import { Calendar, Coffee, Moon, Sun, Sunrise } from "lucide-react";
import { MenuItem } from "./ui";

const at = (d: Date, h: number) => setMinutes(setHours(startOfDay(d), h), 0);
const sec = (d: Date) => Math.floor(d.getTime() / 1000);
const label = (d: Date) => d.toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" });

export function SnoozeMenu({ onPick, onClose }: { onPick: (until: number) => void; onClose: () => void }) {
  const [custom, setCustom] = useState(false);
  const now = new Date();
  const opts: { icon: React.ReactNode; name: string; when: Date }[] = [];
  if (now.getHours() < 15) opts.push({ icon: <Coffee size={14} />, name: "Later today", when: addHours(now, 3) });
  opts.push({ icon: <Sunrise size={14} />, name: "Tomorrow", when: at(addDays(now, 1), 8) });
  opts.push({ icon: <Moon size={14} />, name: "This weekend", when: at(nextSaturday(now), 9) });
  opts.push({ icon: <Sun size={14} />, name: "Next week", when: at(nextMonday(now), 8) });
  return (
    <div className="w-[230px]">
      <div className="px-2 py-1 text-[11px] font-medium uppercase tracking-wide text-subtle">Snooze until</div>
      {opts.map((o) => (
        <MenuItem key={o.name} icon={o.icon} hint={label(o.when)} onClick={() => { onPick(sec(o.when)); onClose(); }}>
          {o.name}
        </MenuItem>
      ))}
      <div className="menu-sep" />
      {custom ? (
        <div className="p-1.5">
          <input
            autoFocus
            type="datetime-local"
            className="field"
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                const v = (e.target as HTMLInputElement).value;
                if (v) {
                  onPick(sec(new Date(v)));
                  onClose();
                }
              }
            }}
            onChange={(e) => {
              if (e.target.value && e.target.value.length >= 16) {
                onPick(sec(new Date(e.target.value)));
                onClose();
              }
            }}
          />
        </div>
      ) : (
        <MenuItem icon={<Calendar size={14} />} onClick={() => setCustom(true)}>
          Pick date & time
        </MenuItem>
      )}
    </div>
  );
}
