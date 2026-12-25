"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  ArrowUpRight,
  Building2,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Compass,
  FileText,
  House,
  Image as ImageIcon,
  LogOut,
  Megaphone,
  Menu,
  Search,
  Settings,
  ShieldCheck,
  Truck,
  Users,
  X,
} from "lucide-react";
import { Brand } from "@/components/brand";
import {
  WorkspaceDialog,
  WorkspaceNotice,
  useWorkspaceResource,
} from "./workspace-ui";
import "./workspace.css";

type NavItem = { label: string; href: string; icon: typeof House };
type Account = {
  email: string;
  accountType: string;
  organization?: { name: string; verificationStatus: string } | null;
};
function navigation(
  type: string | undefined,
  fleet: boolean,
  agency: boolean,
  advertiser: boolean,
): Array<{ label: string; items: NavItem[] }> {
  const settings = { label: "Settings", href: "/settings", icon: Settings };
  const verification = {
    label: "Verification",
    href: "/verification",
    icon: ShieldCheck,
  };
  const overview = { label: "Overview", href: "/dashboard", icon: House };
  const creatives = {
    label: "Creative library",
    href: "/creatives",
    icon: ImageIcon,
  };
  const locations = { label: "Locations", href: "/locations", icon: Compass };
  if (type === "NETWORK")
    return [
      {
        label: "YOUR FLEET",
        items: [
          { ...overview, href: fleet ? "/fleet" : "/dashboard" },
          ...(fleet
            ? [
                {
                  label: "Vehicles & screens",
                  href: "/fleet#vehicles",
                  icon: Truck,
                },
                { label: "Requests", href: "/fleet#requests", icon: FileText },
              ]
            : []),
          {
            label: "Application status",
            href: "/network/status",
            icon: ShieldCheck,
          },
          settings,
        ],
      },
    ];
  if (type === "EXPLORER")
    return [
      {
        label: "EXPLORE",
        items: [
          overview,
          locations,
          { label: "Explore Bengaluru", href: "/coverage", icon: Compass },
          { label: "How OORO works", href: "/how-it-works", icon: CircleHelp },
          settings,
        ],
      },
    ];
  if (type === "AGENCY")
    return [
      {
        label: "YOUR AGENCY",
        items: [
          { ...overview, href: "/agency" },
          ...(agency
            ? [
                { label: "Clients", href: "/agency/clients", icon: Users },
                {
                  label: "Campaigns",
                  href: "/agency/campaigns",
                  icon: Megaphone,
                },
                creatives,
                { label: "Reports", href: "/agency/reports", icon: FileText },
                { label: "Billing", href: "/agency/billing", icon: Building2 },
                { label: "Quotes", href: "/quotes", icon: FileText },
              ]
            : []),
          verification,
          settings,
        ],
      },
    ];
  return [
    {
      label: "YOUR WORKSPACE",
      items: [
        overview,
        ...(advertiser
          ? [
              { label: "Campaigns", href: "/campaigns", icon: Megaphone },
              {
                label: "Plan campaign",
                href: "/campaigns/new",
                icon: Megaphone,
              },
              creatives,
              locations,
              { label: "Analytics", href: "/analytics", icon: FileText },
              { label: "Reports", href: "/reports", icon: FileText },
              ...(type === "BRAND"
                ? [{ label: "Local radius", href: "/radius", icon: Compass }]
                : []),
              { label: "Billing", href: "/billing", icon: Building2 },
            ]
          : []),
        verification,
        settings,
      ],
    },
  ];
}

type ShellProps = {
  children: ReactNode;
  accountType?: string;
  email?: string;
  fleetAccess?: boolean;
  agencyAccess?: boolean;
  advertiserAccess?: boolean;
};

export function CustomerShell({
  children,
  accountType,
  email,
  fleetAccess,
  agencyAccess,
  advertiserAccess,
}: ShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const account = useWorkspaceResource<Account>(email ? null : "/api/account");
  const resolvedType = accountType ?? account.data?.accountType;
  const verified =
    account.data?.organization?.verificationStatus === "VERIFIED";
  const groups = navigation(
    resolvedType,
    fleetAccess ?? false,
    agencyAccess ?? verified,
    advertiserAccess ?? verified,
  );
  const items = groups.flatMap((group) => group.items);
  const [hash, setHash] = useState("");
  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [userOpen, setUserOpen] = useState(false);
  const [logoutError, setLogoutError] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const menuRef = useRef<HTMLElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const closeMobile = useCallback(() => {
    setMobileOpen(false);
    window.requestAnimationFrame(() => toggleRef.current?.focus());
  }, []);
  const active = (href: string) => {
    const [path, fragment] = href.split("#");
    if (fragment) return pathname === path && hash === `#${fragment}`;
    if (path === "/fleet" && hash) return false;
    return (
      pathname === path ||
      (path !== "/dashboard" &&
        path !== "/agency" &&
        path !== "/fleet" &&
        pathname.startsWith(`${path}/`))
    );
  };
  const currentItem = items
    .filter((item) => active(item.href))
    .sort((a, b) => b.href.length - a.href.length)[0];
  const current = currentItem?.label ?? "Workspace";
  const typeLabel =
    resolvedType === "NETWORK"
      ? "Fleet workspace"
      : resolvedType === "AGENCY"
        ? "Agency workspace"
        : resolvedType === "EXPLORER"
          ? "Explorer"
          : "Campaign workspace";
  useEffect(() => {
    const update = () => setHash(window.location.hash);
    update();
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, [pathname]);
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);
  useEffect(() => {
    if (!mobileOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const focusable = () =>
      Array.from(
        menuRef.current?.querySelectorAll<HTMLElement>(
          "a[href],button:not([disabled])",
        ) ?? [],
      );
    focusable()[0]?.focus();
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeMobile();
      }
      if (event.key !== "Tab") return;
      const list = focusable();
      const first = list[0];
      const last = list[list.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    const media = window.matchMedia("(min-width:901px)");
    const resize = () => {
      if (media.matches) closeMobile();
    };
    media.addEventListener("change", resize);
    document.addEventListener("keydown", handler);
    return () => {
      document.body.style.overflow = previousOverflow;
      media.removeEventListener("change", resize);
      document.removeEventListener("keydown", handler);
    };
  }, [mobileOpen, closeMobile]);

  async function logout() {
    setLoggingOut(true);
    setLogoutError(false);
    try {
      const response = await fetch("/api/auth", { method: "DELETE" });
      if (!response.ok) throw new Error("Logout failed");
      router.push("/login");
      router.refresh();
    } catch {
      setLogoutError(true);
    } finally {
      setLoggingOut(false);
    }
  }
  const searchResults = items.filter((item) =>
    item.label.toLowerCase().includes(query.toLowerCase()),
  );
  return (
    <div className="client-shell">
      <a className="ws-skip" href="#workspace-content">
        Skip to workspace
      </a>
      <aside
        className="client-sidebar"
        data-open={mobileOpen}
        ref={menuRef}
        aria-label="Workspace navigation"
        role={mobileOpen ? "dialog" : undefined}
        aria-modal={mobileOpen ? true : undefined}
      >
        <Brand dark />
        <p className="client-brand-caption">Advertising, in motion.</p>
        <button
          className="ws-icon-button client-mobile-close"
          onClick={closeMobile}
          aria-label="Close navigation"
        >
          <X size={18} />
        </button>
        <nav aria-label="Main navigation">
          {groups.map((group) => (
            <div key={group.label}>
              <p className="client-nav-label">{group.label}</p>
              {group.items.map((item) => (
                <Link
                  className="client-nav-link"
                  key={item.href}
                  href={item.href}
                  aria-current={currentItem === item ? "page" : undefined}
                  onClick={() => {
                    setHash(
                      item.href.includes("#")
                        ? `#${item.href.split("#")[1]}`
                        : "",
                    );
                    if (mobileOpen) closeMobile();
                  }}
                >
                  <item.icon size={18} aria-hidden="true" />
                  <span>{item.label}</span>
                </Link>
              ))}
            </div>
          ))}
        </nav>
        <div className="client-sidebar-help">
          <CircleHelp size={21} aria-hidden="true" />
          <p>Need a hand with your next step? We’re here to help.</p>
          <Link href="/contact">
            Talk to OORO
            <ArrowUpRight size={16} aria-hidden="true" />
          </Link>
        </div>
      </aside>
      <button
        className="client-menu-overlay"
        aria-label="Close navigation overlay"
        onClick={closeMobile}
        tabIndex={-1}
      />
      <div className="client-body" inert={mobileOpen ? true : undefined}>
        <header className="client-topbar">
          <div className="client-breadcrumb">
            <button
              ref={toggleRef}
              className="ws-icon-button client-mobile-button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation"
              aria-expanded={mobileOpen}
            >
              <Menu size={20} />
            </button>
            <span>{typeLabel}</span>
            <ChevronRight size={14} aria-hidden="true" />
            <strong>{current}</strong>
          </div>
          <div className="client-top-actions">
            <button
              className="client-search-trigger"
              aria-label="Search workspace pages"
              onClick={() => setSearchOpen(true)}
            >
              <Search size={17} aria-hidden="true" />
              <span>Find a page</span>
              <kbd>Ctrl K</kbd>
            </button>
            <button
              className="client-account-trigger"
              aria-label="Open account menu"
              onClick={() => setUserOpen(true)}
            >
              <span className="client-avatar" aria-hidden="true">
                {resolvedType === "NETWORK"
                  ? "FL"
                  : resolvedType === "AGENCY"
                    ? "AG"
                    : "OR"}
              </span>
              <ChevronDown size={14} aria-hidden="true" />
            </button>
          </div>
        </header>
        <main className="client-main" id="workspace-content" tabIndex={-1}>
          {children}
          <footer className="client-footer">
            <span>
              © {new Date().getFullYear()} OORO · Built for the road ahead.
            </span>
            <Link href="/contact">Questions? Talk to OORO ↗</Link>
          </footer>
        </main>
      </div>
      <WorkspaceDialog
        open={searchOpen}
        title="Find a workspace page"
        onClose={() => setSearchOpen(false)}
      >
        <label className="ws-search">
          <Search size={18} aria-hidden="true" />
          <span className="sr-only">Search pages</span>
          <input
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Try vehicles, campaigns or settings"
          />
        </label>
        <nav aria-label="Search results" className="ws-account-links">
          {searchResults.length ? (
            searchResults.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => {
                  setSearchOpen(false);
                  setQuery("");
                }}
              >
                {item.label}
              </Link>
            ))
          ) : (
            <p>No matching page. Try a different word.</p>
          )}
        </nav>
      </WorkspaceDialog>
      <WorkspaceDialog
        open={userOpen}
        title="Your account"
        onClose={() => setUserOpen(false)}
        busy={loggingOut}
      >
        <p className="ws-account-email">
          {email ?? account.data?.email ?? "Account details are unavailable."}
        </p>
        {logoutError && (
          <WorkspaceNotice title="You could not be logged out">
            Check your connection and try again.
          </WorkspaceNotice>
        )}
        <div className="ws-account-links">
          <Link href="/settings" onClick={() => setUserOpen(false)}>
            Account settings
          </Link>
          <Link href="/contact">Get help</Link>
          <button onClick={() => void logout()} disabled={loggingOut}>
            <LogOut size={17} aria-hidden="true" />
            &nbsp; {loggingOut ? "Logging out…" : "Log out"}
          </button>
        </div>
      </WorkspaceDialog>
    </div>
  );
}
