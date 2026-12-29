import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router";
import { useWallet } from "../chain/wallet";
import { AccountControl } from "./AccountControl";

const LINKS = [
  { to: "/", label: "Elections" },
  { to: "/audit", label: "Audit" },
  { to: "/how", label: "How it works" },
] as const;

/** "page" on the page itself, "true" on a page inside that section (an election is under Elections). */
export function currentFor(to: string, pathname: string): "page" | "true" | undefined {
  if (pathname === to) return "page";
  return to === "/" && pathname.startsWith("/e/") ? "true" : undefined;
}

const COMPACT = "(max-width: 859px)"; // keep in step with the header's media query in index.css

/** Phone menu state. It belongs to the page it was opened on, so any navigation closes it. */
export function useMenu() {
  const { key } = useLocation();
  const wallet = useWallet();
  const [openedOn, setOpenedOn] = useState<string | null>(null);
  const open = openedOn === key && wallet.panel === null;

  useEffect(() => {
    if (!open) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") setOpenedOn(null);
    };
    const wide = window.matchMedia(COMPACT);
    const onWidth = () => {
      if (!wide.matches) setOpenedOn(null);
    };
    document.addEventListener("keydown", onKey);
    wide.addEventListener("change", onWidth);
    document.documentElement.classList.add("menu-open");
    return () => {
      document.removeEventListener("keydown", onKey);
      wide.removeEventListener("change", onWidth);
      document.documentElement.classList.remove("menu-open");
    };
  }, [open]);

  return { open, toggle: () => setOpenedOn(open ? null : key), close: () => setOpenedOn(null) };
}

export function Header({ menu }: { menu: ReturnType<typeof useMenu> }) {
  const { pathname } = useLocation();
  const button = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);

  // Closing with Escape, or by following a link, leaves focus on the menu button and not on nothing.
  useEffect(() => {
    if (wasOpen.current && !menu.open && document.activeElement === document.body) button.current?.focus();
    wasOpen.current = menu.open;
  }, [menu.open]);

  return (
    <header className="masthead">
      <div className="masthead-in">
        <Link to="/" className="wordmark" aria-label="Ostrakon, home">
          <svg viewBox="0 0 32 32" aria-hidden="true">
            <path d="M6 9 L22 4 L27 15 L20 27 L8 24 L4 15 Z" />
            <path className="mark-cut" pathLength="1" d="M10 13 L20 11" />
            <path className="mark-cut" pathLength="1" d="M11 18 L22 16" />
          </svg>
          <span>Ostrakon</span>
        </Link>
        <nav className="topnav" aria-label="Main">
          {LINKS.map((l) => (
            <Link key={l.to} to={l.to} aria-current={currentFor(l.to, pathname)}>
              {l.label}
            </Link>
          ))}
        </nav>
        <div className="masthead-end">
          <Link to="/new" className="btn btn-solid new-election" aria-current={currentFor("/new", pathname)}>
            New election
          </Link>
          <AccountControl />
          <button
            ref={button}
            type="button"
            className="menu-btn"
            aria-expanded={menu.open}
            aria-controls="site-menu"
            aria-label={menu.open ? "Close menu" : "Open menu"}
            onClick={menu.toggle}
          >
            <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
              <path d={menu.open ? "M5 5 19 19M19 5 5 19" : "M3 8h18M3 16h18"} />
            </svg>
          </button>
        </div>
      </div>
      <nav id="site-menu" className="menu" aria-label="Main" hidden={!menu.open}>
        <ul>
          {LINKS.map((l) => (
            <li key={l.to}>
              <Link to={l.to} aria-current={currentFor(l.to, pathname)} onClick={menu.close}>
                {l.label}
              </Link>
            </li>
          ))}
        </ul>
        <Link
          to="/new"
          className="btn btn-solid"
          aria-current={currentFor("/new", pathname)}
          onClick={menu.close}
        >
          New election
        </Link>
      </nav>
    </header>
  );
}
