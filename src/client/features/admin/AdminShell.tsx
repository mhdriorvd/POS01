import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  BookOpen,
  CashRegister,
  ChartBar,
  Gear,
  List,
  Package,
  QrCode,
  SidebarSimple,
  SignOut,
  SquaresFour,
  X,
} from '@phosphor-icons/react';

interface NavItem {
  to: string;
  label: string;
  badge?: string;
  icon: typeof BookOpen;
}

interface NavGroup {
  heading: string;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    heading: 'Catalog & recipes',
    items: [{ to: '/admin/menu', label: 'Menu & recipes', icon: BookOpen }],
  },
  {
    heading: 'Inventory',
    items: [{ to: '/admin/inventory', label: 'Stock & ingredients', icon: Package }],
  },
  {
    heading: 'Operations',
    items: [
      // Leaves the admin shell for the full-screen cashier; its menu links back to admin.
      { to: '/pos', label: 'Cashier screen', icon: CashRegister },
      { to: '/admin/tables', label: 'Tables & QR', icon: QrCode },
    ],
  },
  {
    heading: 'Reports',
    items: [
      {
        to: '/admin',
        label: 'Daily summary',
        icon: SquaresFour,
      },
      {
        to: '/admin/reports',
        label: 'Report summary',
        icon: ChartBar,
      },
    ],
  },
  {
    heading: 'Settings',
    items: [{ to: '/admin/settings', label: 'Coupons & settings', icon: Gear }],
  },
];

export interface AdminShellProps {
  outletName?: string;
  userName?: string;
  onLogout: () => void;
  children: ReactNode;
}

function isRouteActive(pathname: string, target: string): boolean {
  if (target === '/admin') {
    return pathname === '/admin' || pathname === '/admin/';
  }
  return pathname === target || pathname.startsWith(`${target}/`);
}

export function AdminShell({
  outletName,
  userName,
  onLogout,
  children,
}: AdminShellProps) {
  const location = useLocation();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const mobileTriggerRef = useRef<HTMLButtonElement>(null);
  const mobileCloseRef = useRef<HTMLButtonElement>(null);
  const mobileDrawerRef = useRef<HTMLDivElement>(null);
  const wasMobileOpenRef = useRef(false);

  const displayOutlet = outletName && outletName.trim().length > 0 ? outletName.trim() : 'POS01';
  const displayUser = userName && userName.trim().length > 0 ? userName.trim() : 'Owner';

  useEffect(() => {
    if (!mobileOpen) {
      if (wasMobileOpenRef.current) {
        wasMobileOpenRef.current = false;
        mobileTriggerRef.current?.focus();
      }
      return;
    }

    wasMobileOpenRef.current = true;
    mobileCloseRef.current?.focus();
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setMobileOpen(false);
        return;
      }
      if (event.key !== 'Tab' || !mobileDrawerRef.current) {
        return;
      }
      const focusables = Array.from(
        mobileDrawerRef.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      );
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;
      if (event.shiftKey) {
        if (active === first || !mobileDrawerRef.current.contains(active)) {
          event.preventDefault();
          last.focus();
        }
      } else if (active === last || !mobileDrawerRef.current.contains(active)) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = prevOverflow;
    };
  }, [mobileOpen]);

  function renderNavGroups(isCollapsed: boolean, onNavigate?: () => void) {
    return (
      <div className="space-y-5">
        {NAV_GROUPS.map((group) => (
          <div key={group.heading} className="space-y-1.5">
            <p
              className={
                isCollapsed
                  ? 'sr-only'
                  : 'px-3 text-[0.8125rem] font-semibold tracking-wide text-[var(--color-text-secondary)]'
              }
            >
              {group.heading}
            </p>
            <ul className="space-y-1">
              {group.items.map((item) => {
                const active = isRouteActive(location.pathname, item.to);
                const Icon = item.icon;
                return (
                  <li key={item.to}>
                    <Link
                      to={item.to}
                      aria-label={item.label}
                      aria-current={active ? 'page' : undefined}
                      onClick={onNavigate}
                      title={isCollapsed ? item.label : undefined}
                      className={[
                        'pressable flex min-h-[48px] items-center rounded-[var(--radius-md)] transition-colors',
                        isCollapsed ? 'justify-center px-2' : 'gap-3 px-3',
                        active
                          ? 'bg-[var(--color-nav-active)] font-bold text-[var(--color-on-nav-active)]'
                          : 'border border-transparent font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]',
                      ].join(' ')}
                    >
                      <Icon
                        size={20}
                        weight={active ? 'fill' : 'regular'}
                        aria-hidden="true"
                        className="shrink-0"
                      />
                      {!isCollapsed ? (
                        <span className="flex flex-1 items-center justify-between gap-2 text-[0.875rem] leading-tight">
                          <span>{item.label}</span>
                          {item.badge ? (
                            <span
                              className={[
                                'rounded-[var(--radius-xs)] px-1.5 py-0.5 text-[0.8125rem] font-semibold',
                                active
                                  ? 'bg-white/20 text-white'
                                  : 'bg-[var(--color-surface-subtle)] text-[var(--color-text-secondary)]',
                              ].join(' ')}
                            >
                              {item.badge}
                            </span>
                          ) : null}
                        </span>
                      ) : null}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="flex min-h-screen bg-[var(--color-canvas)] text-[var(--color-text-primary)]">
      {/* Desktop Sidebar */}
      <aside
        className={[
          'hidden shrink-0 flex-col border-r border-[var(--color-border-divider)] bg-[var(--color-surface)] lg:flex',
          collapsed ? 'w-[80px]' : 'w-[264px]',
        ].join(' ')}
      >
        <div
          className={[
            'flex min-h-[64px] items-center border-b border-[var(--color-border-divider)] px-3',
            collapsed ? 'justify-center' : 'justify-between gap-2',
          ].join(' ')}
        >
          {!collapsed ? (
            <div className="min-w-0">
              <p className="truncate text-[1rem] font-bold leading-tight text-[var(--color-text-primary)]">
                {displayOutlet}
              </p>
              <p className="text-[0.8125rem] text-[var(--color-text-secondary)]">
                POS01 admin panel
              </p>
            </div>
          ) : null}
          <button
            type="button"
            aria-expanded={!collapsed}
            aria-label={collapsed ? 'Expand menu' : 'Collapse menu'}
            onClick={() => setCollapsed((prev) => !prev)}
            className="pressable inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center rounded-[var(--radius-md)] border border-[var(--color-border-control)] bg-[var(--color-surface)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
          >
            <SidebarSimple size={20} weight="regular" aria-hidden="true" />
          </button>
        </div>

        <nav aria-label="Admin navigation" className="flex-1 overflow-y-auto px-3 py-4">
          {renderNavGroups(collapsed)}
        </nav>

        <div className="border-t border-[var(--color-border-divider)] p-3">
          {!collapsed ? (
            <p className="mb-2 truncate px-1 text-[0.875rem] font-medium text-[var(--color-text-secondary)]">
              {displayUser}
            </p>
          ) : null}
          <button
            type="button"
            aria-label="Sign out"
            onClick={onLogout}
            className={[
              'pressable flex min-h-[48px] w-full items-center rounded-[var(--radius-md)] border border-[var(--color-border-control)] bg-[var(--color-surface)] text-[0.875rem] font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]',
              collapsed ? 'justify-center px-2' : 'justify-center gap-2 px-3',
            ].join(' ')}
          >
            <SignOut size={18} weight="regular" aria-hidden="true" className="shrink-0" />
            {!collapsed ? <span>Sign out</span> : null}
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen ? (
        <div className="fixed inset-0 z-50 flex lg:hidden" role="presentation">
          <div
            className="fixed inset-0 bg-[#1C1917]/50"
            aria-hidden="true"
            onClick={() => setMobileOpen(false)}
          />
          <div
            ref={mobileDrawerRef}
            role="dialog"
            aria-modal="true"
            aria-label="Navigation menu"
            className="relative z-10 flex w-full max-w-[296px] flex-col bg-[var(--color-surface)] shadow-[var(--shadow-modal)]"
          >
            <div className="flex min-h-[64px] items-center justify-between gap-2 border-b border-[var(--color-border-divider)] px-4">
              <div className="min-w-0">
                <p className="truncate text-[1rem] font-bold leading-tight text-[var(--color-text-primary)]">
                  {displayOutlet}
                </p>
                <p className="text-[0.8125rem] text-[var(--color-text-secondary)]">
                  {displayUser}
                </p>
              </div>
              <button
                ref={mobileCloseRef}
                type="button"
                aria-label="Close navigation menu"
                onClick={() => setMobileOpen(false)}
                className="pressable inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center rounded-[var(--radius-md)] border border-[var(--color-border-control)] bg-[var(--color-surface)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
              >
                <X size={20} weight="regular" aria-hidden="true" />
              </button>
            </div>
            <nav aria-label="Mobile admin navigation" className="flex-1 overflow-y-auto px-3 py-4">
              {renderNavGroups(false, () => setMobileOpen(false))}
            </nav>
            <div className="border-t border-[var(--color-border-divider)] p-4 pb-[max(20px,env(safe-area-inset-bottom))]">
              <button
                type="button"
                onClick={() => {
                  setMobileOpen(false);
                  onLogout();
                }}
                className="pressable flex min-h-[48px] w-full items-center justify-center gap-2 rounded-[var(--radius-md)] border border-[var(--color-border-control)] bg-[var(--color-surface)] px-4 text-[0.875rem] font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
              >
                <SignOut size={18} weight="regular" aria-hidden="true" />
                <span>Sign out</span>
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex min-h-[64px] items-center justify-between gap-3 border-b border-[var(--color-border-divider)] bg-[var(--color-surface)] px-4 lg:hidden">
          <div className="flex min-w-0 items-center gap-3">
            <button
              ref={mobileTriggerRef}
              type="button"
              aria-label="Open navigation menu"
              aria-expanded={mobileOpen}
              onClick={() => setMobileOpen(true)}
              className="pressable inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center rounded-[var(--radius-md)] border border-[var(--color-border-control)] bg-[var(--color-surface)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
            >
              <List size={22} weight="regular" aria-hidden="true" />
            </button>
            <p className="truncate text-[1rem] font-bold text-[var(--color-text-primary)]">
              {displayOutlet}
            </p>
          </div>
          <span className="truncate text-[0.875rem] font-medium text-[var(--color-text-secondary)]">
            {displayUser}
          </span>
        </header>

        <main
          id="main-content"
          tabIndex={-1}
          className="mx-auto w-full max-w-[1280px] flex-1 px-4 py-6 pb-[max(24px,env(safe-area-inset-bottom))] md:px-6"
        >
          {children}
        </main>
      </div>
    </div>
  );
}
