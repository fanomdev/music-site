import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cx } from "../lib/format";

export interface MenuAction {
  label: string;
  icon?: ReactNode;
  onSelect: () => void;
  danger?: boolean;
  disabled?: boolean;
  separatorBefore?: boolean;
}

interface ActionMenuProps {
  actions: MenuAction[];
  label: string;
  trigger: ReactNode;
  align?: "start" | "end";
  className?: string;
  triggerClassName?: string;
  /** Optional heading shown at the top of the menu. */
  title?: string;
  style?: CSSProperties;
}

/** A small glass popover menu rendered in a portal and kept inside the viewport. */
export function ActionMenu({ actions, label, trigger, align = "end", className, triggerClassName, title, style }: ActionMenuProps) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<{ top: number; left: number; ready: boolean }>({ top: 0, left: 0, ready: false });
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const close = useCallback(() => setOpen(false), []);

  const toggle = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    event.preventDefault();
    setPosition((value) => ({ ...value, ready: false }));
    setOpen((value) => !value);
  };

  useLayoutEffect(() => {
    if (!open) return;
    const button = buttonRef.current;
    const menu = menuRef.current;
    if (!button || !menu) return;
    const margin = 10;
    const rect = button.getBoundingClientRect();
    const menuRect = menu.getBoundingClientRect();
    const width = menuRect.width || 230;
    const height = menuRect.height || actions.length * 40 + 16;
    let left = align === "end" ? rect.right - width : rect.left;
    left = Math.min(window.innerWidth - width - margin, Math.max(margin, left));
    let top = rect.bottom + 6;
    if (top + height > window.innerHeight - margin) top = Math.max(margin, rect.top - height - 6);
    setPosition({ top, left, ready: true });
  }, [open, align, actions.length]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (menuRef.current?.contains(target) || buttonRef.current?.contains(target)) return;
      close();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        close();
        buttonRef.current?.focus();
      }
    };
    const onScroll = (event: Event) => {
      if (menuRef.current?.contains(event.target as Node)) return;
      close();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open, close]);

  return (
    <div className={cx("action-menu-wrap", className)} style={style} onClick={(event) => event.stopPropagation()}>
      <button
        ref={buttonRef}
        type="button"
        className={cx("icon-btn", "action-menu-trigger", triggerClassName)}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={toggle}
      >
        {trigger}
      </button>
      {open &&
        createPortal(
          <div
            ref={menuRef}
            className="action-menu"
            role="menu"
            aria-label={label}
            style={{ top: position.top, left: position.left, visibility: position.ready ? "visible" : "hidden" }}
            onClick={(event) => event.stopPropagation()}
          >
            {title && <div className="action-menu-title">{title}</div>}
            {actions.map((action, index) => (
              <div key={`${action.label}-${index}`}>
                {action.separatorBefore && <div className="action-menu-sep" role="separator" />}
                <button
                  type="button"
                  role="menuitem"
                  className={cx("action-menu-item", action.danger && "is-danger")}
                  disabled={action.disabled}
                  onClick={(event) => {
                    event.stopPropagation();
                    close();
                    action.onSelect();
                  }}
                >
                  {action.icon && <span className="action-menu-icon">{action.icon}</span>}
                  <span>{action.label}</span>
                </button>
              </div>
            ))}
          </div>,
          document.body,
        )}
    </div>
  );
}
