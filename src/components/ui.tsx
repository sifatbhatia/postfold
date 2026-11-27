import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Check, Loader2, X } from "lucide-react";
import { colorFor, cx, initials } from "../lib/util";
import { useStore } from "../lib/store";

export function Avatar({ name, email, size = 22, color }: { name?: string; email?: string; size?: number; color?: string }) {
  const seed = (email || name || "?").toLowerCase();
  return (
    <span
      className="inline-grid shrink-0 place-items-center rounded-full font-semibold text-white select-none"
      style={{ width: size, height: size, background: color || colorFor(seed), fontSize: Math.max(8, size * 0.4) }}
    >
      {initials(name ?? "", email ?? "")}
    </span>
  );
}

export function Dot({ color, size = 7 }: { color: string; size?: number }) {
  return <span className="inline-block shrink-0 rounded-full" style={{ width: size, height: size, background: color }} />;
}

export function Spinner({ size = 14 }: { size?: number }) {
  return <Loader2 size={size} className="spin text-muted" />;
}

export function Kbd({ children }: { children: ReactNode }) {
  return <span className="kbd">{children}</span>;
}

export function useOutside(ref: React.RefObject<HTMLElement | null>, onOut: () => void, active = true) {
  useEffect(() => {
    if (!active) return;
    const h = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onOut();
    };
    const k = (e: KeyboardEvent) => e.key === "Escape" && onOut();
    document.addEventListener("mousedown", h);
    document.addEventListener("keydown", k);
    return () => {
      document.removeEventListener("mousedown", h);
      document.removeEventListener("keydown", k);
    };
  }, [ref, onOut, active]);
}

export function Popover({
  anchor,
  onClose,
  children,
  align = "left",
  width,
}: {
  anchor: React.RefObject<HTMLElement | null>;
  onClose: () => void;
  children: ReactNode;
  align?: "left" | "right";
  width?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  useLayoutEffect(() => {
    const a = anchor.current?.getBoundingClientRect();
    const p = ref.current?.getBoundingClientRect();
    if (!a || !p) return;
    let left = align === "right" ? a.right - p.width : a.left;
    left = Math.max(8, Math.min(left, window.innerWidth - p.width - 8));
    let top = a.bottom + 4;
    if (top + p.height > window.innerHeight - 8) top = Math.max(8, a.top - p.height - 4);
    setPos({ top, left });
  }, [anchor, align, children]);
  useEffect(() => {
    const h = (e: MouseEvent) => {
      const t = e.target as Node;
      if (ref.current?.contains(t) || anchor.current?.contains(t)) return;
      onClose();
    };
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("mousedown", h);
    document.addEventListener("keydown", k);
    return () => {
      document.removeEventListener("mousedown", h);
      document.removeEventListener("keydown", k);
    };
  }, [anchor, onClose]);
  return createPortal(
    <div
      ref={ref}
      className="menu pop fixed z-50"
      style={{ top: pos?.top ?? -9999, left: pos?.left ?? -9999, width, visibility: pos ? "visible" : "hidden" }}
    >
      {children}
    </div>,
    document.body,
  );
}

export function MenuButton({
  trigger,
  children,
  align,
  width,
  title,
}: {
  trigger: (p: { onClick: () => void; ref: React.RefObject<HTMLButtonElement | null>; open: boolean }) => ReactNode;
  children: (close: () => void) => ReactNode;
  align?: "left" | "right";
  width?: number;
  title?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  return (
    <>
      <span title={title}>{trigger({ onClick: () => setOpen((o) => !o), ref, open })}</span>
      {open && (
        <Popover anchor={ref} onClose={() => setOpen(false)} align={align} width={width}>
          {children(() => setOpen(false))}
        </Popover>
      )}
    </>
  );
}

export function MenuItem({
  icon,
  children,
  onClick,
  danger,
  checked,
  hint,
}: {
  icon?: ReactNode;
  children: ReactNode;
  onClick?: () => void;
  danger?: boolean;
  checked?: boolean;
  hint?: string;
}) {
  return (
    <button className={cx("menu-item", danger && "text-danger")} onClick={onClick}>
      <span className="grid w-4 place-items-center text-muted">{icon}</span>
      <span className="flex-1 truncate">{children}</span>
      {checked && <Check size={13} className="text-accent" />}
      {hint && <span className="text-[11px] text-subtle">{hint}</span>}
    </button>
  );
}

export function Modal({ title, onClose, children, width = 520, footer }: { title: ReactNode; onClose: () => void; children: ReactNode; width?: number; footer?: ReactNode }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", k);
    return () => document.removeEventListener("keydown", k);
  }, [onClose]);
  return createPortal(
    <div className="fixed inset-0 z-40 grid place-items-center bg-black/30 backdrop-blur-[1px]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="pop flex max-h-[88vh] flex-col rounded-xl border border-line bg-panel shadow-pop" style={{ width, maxWidth: "calc(100vw - 16px)" }}>
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <div className="text-[14px] font-semibold">{title}</div>
          <button className="icon-btn" onClick={onClose}>
            <X size={15} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-auto p-4">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-line px-4 py-3">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export function Toasts() {
  const toasts = useStore((s) => s.toasts);
  const dismiss = useStore((s) => s.dismissToast);
  return (
    <div className="pointer-events-none fixed bottom-4 left-1/2 z-[60] flex -translate-x-1/2 flex-col items-center gap-2 max-md:bottom-[calc(var(--safe-b)+16px)] max-md:left-3 max-md:right-3 max-md:translate-x-0 max-md:items-stretch [html.has-nav_&]:max-md:bottom-[calc(var(--safe-b)+92px)]">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={cx(
            "pop pointer-events-auto flex max-w-[560px] items-center gap-3 rounded-lg border px-3 py-2 shadow-pop max-md:max-w-none max-md:rounded-2xl max-md:px-4 max-md:py-3",
            t.kind === "error" ? "border-danger/40 bg-panel text-danger" : "border-line bg-panel",
          )}
        >
          <span className="selectable min-w-0 flex-1 break-words">{t.text}</span>
          {t.undo && (
            <button
              className="font-semibold text-accent"
              onClick={() => {
                t.undo?.();
                dismiss(t.id);
              }}
            >
              Undo
            </button>
          )}
          {t.action && (
            <button
              className="font-semibold text-accent"
              onClick={() => {
                t.action?.run();
                dismiss(t.id);
              }}
            >
              {t.action.label}
            </button>
          )}
          <button className="text-subtle hover:text-fg" onClick={() => dismiss(t.id)}>
            <X size={13} />
          </button>
        </div>
      ))}
    </div>
  );
}

export function Empty({ icon, title, hint, children }: { icon?: ReactNode; title: string; hint?: string; children?: ReactNode }) {
  return (
    <div className="grid h-full place-items-center p-10 text-center">
      <div className="flex max-w-xs flex-col items-center gap-2">
        {icon && <div className="mb-1 text-subtle">{icon}</div>}
        <div className="text-[14px] font-semibold">{title}</div>
        {hint && <div className="text-muted">{hint}</div>}
        {children}
      </div>
    </div>
  );
}

export function Toggle({ checked, onChange }: { checked: boolean; onChange: (b: boolean) => void }) {
  return (
    <button
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={cx("relative h-5 w-9 rounded-full transition-colors", checked ? "bg-accent" : "bg-strong")}
    >
      <span className={cx("absolute top-0.5 size-4 rounded-full bg-white shadow transition-all", checked ? "left-[18px]" : "left-0.5")} />
    </button>
  );
}
