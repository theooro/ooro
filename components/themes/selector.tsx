"use client";

import { useRef, useSyncExternalStore, useState, useEffect } from "react";
import { Sun, Moon, Pencil, Check, X } from "lucide-react";
import { reveal } from "./reveal";

function Star() {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
      <path
        fill="currentColor"
        d="M10 0Q11 9 20 10Q11 11 10 20Q9 11 0 10Q9 9 10 0"
      />
    </svg>
  );
}
const choices = [
  ["light", "Light", Sun, ""],
  ["dark", "Dark", Moon, ""],
  ["sketch", "2D Sketch", Pencil, "Burn reveal · Ink on warm paper"],
  ["creative", "3D Creative", Star, "Star reveal · Interactive auto"],
] as const;
type Theme = (typeof choices)[number][0];
function subscribe(fn: () => void) {
  window.addEventListener("ooro-theme", fn);
  return () => window.removeEventListener("ooro-theme", fn);
}
function current() {
  return (
    choices.find(
      ([id]) => id === document.documentElement.dataset.theme,
    )?.[0] ?? "creative"
  );
}
export function useTheme() {
  return useSyncExternalStore(subscribe, current, () => "creative" as Theme);
}
function select(theme: Theme) {
  const html = document.documentElement;
  const previous = html.dataset.theme;
  const anchor = document
    .elementsFromPoint(innerWidth / 2, innerHeight * 0.4)
    .find((el) => el.matches("section:not(.lab),article,footer,form"));
  const y = anchor?.getBoundingClientRect().top;
  html.dataset.theme = theme;
  try {
    localStorage.setItem("ooro-theme", theme);
  } catch {}
  window.dispatchEvent(new Event("ooro-theme"));
  reveal(previous === theme ? undefined : theme);
  if (anchor && y !== undefined && scrollY > 100)
    requestAnimationFrame(() => {
      if (anchor.isConnected && anchor.getClientRects().length)
        scrollBy({
          top: anchor.getBoundingClientRect().top - y,
          behavior: "instant",
        });
    });
}
export function ThemeSelector() {
  const theme = useTheme();
  useEffect(() => () => reveal(), []);
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [, name, Icon] = choices.find(([id]) => id === theme)!;
  function close() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }
  useEffect(() => {
    if (!open) return;
    panel.current
      ?.querySelector<HTMLButtonElement>("[aria-checked=true]")
      ?.focus({ preventScroll: true });
    const outside = (e: PointerEvent) => {
      if (!trigger.current?.parentElement?.contains(e.target as Node))
        setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  return (
    <div
      className="theme-picker"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          close();
          return;
        }
        if (
          ![
            "ArrowUp",
            "ArrowDown",
            "ArrowLeft",
            "ArrowRight",
            "Home",
            "End",
          ].includes(e.key)
        )
          return;
        e.preventDefault();
        if (!open) {
          setOpen(true);
          return;
        }
        const list = Array.from(
          panel.current!.querySelectorAll<HTMLButtonElement>(
            "[role=menuitemradio]",
          ),
        );
        const i = list.indexOf(document.activeElement as HTMLButtonElement);
        list[
          e.key === "Home"
            ? 0
            : e.key === "End"
              ? list.length - 1
              : (i +
                  ({ ArrowLeft: 3, ArrowRight: 1, ArrowUp: 3, ArrowDown: 1 }[
                    e.key
                  ] ?? 0)) %
                choices.length
        ].focus();
      }}
    >
      <button
        type="button"
        ref={trigger}
        aria-label={"Theme: " + name}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <Icon size={18} />
        <span>{name}</span>
      </button>
      {open && (
        <div ref={panel} className="theme-panel">
          <div>
            Choose your view
            <button type="button" aria-label="Close themes" onClick={close}>
              <X size={18} />
            </button>
          </div>
          <div role="menu" aria-label="Website theme">
            <strong>01 / Original</strong>
            {choices.map(([id, label, Glyph, description]) => (
              <button
                key={id}
                type="button"
                role="menuitemradio"
                aria-label={label}
                aria-checked={theme === id}
                onClick={() => {
                  close();
                  select(id);
                }}
              >
                <i className={"sample-" + id}>
                  <Glyph size={24} />
                </i>
                <span>
                  <b>
                    {id === "sketch"
                      ? "02 / "
                      : id === "creative"
                        ? "03 / "
                        : ""}
                    {label}
                  </b>
                  <small>{description}</small>
                </span>
                {theme === id && <Check size={16} />}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
