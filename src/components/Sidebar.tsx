"use client";

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  LayoutDashboard,
  CreditCard,
  Receipt,
  Settings,
  Users,
  Percent,
  ChevronRight,
  ChevronDown,
  PanelLeftClose,
  PanelLeftOpen,
  LogOut,
  Loader2,
  FileCheck,
  ShieldCheck,
  LifeBuoy,
  Globe,
  X,
} from 'lucide-react';
import { createSupabaseBrowser } from '@/lib/supabase-browser';

type NavItem = {
  name: string;
  href: string;
  icon: any;
  resourceCode?: string;
  newTab?: boolean;
  hasSubmenu?: boolean;
  subItems?: Array<{ name: string; href: string; resourceCode?: string }>;
};

const navigationItems: NavItem[] = [
  { name: 'Painel', href: '/', icon: LayoutDashboard, resourceCode: 'menu.dashboard' },
  { name: 'FINANCEIRO', href: '/financeiro', icon: Receipt, resourceCode: 'menu.financeiro' },
  { name: 'NOTAS FISCAIS', href: '/notas-fiscais', icon: FileCheck, resourceCode: 'menu.notas_fiscais' },
  { name: 'SUPORTE', href: '/suporte', icon: LifeBuoy, resourceCode: 'menu.suporte' },
  { name: 'COMERCIAL', href: '/comercial', icon: Users, resourceCode: 'menu.comercial' },
  { name: 'PRODUÇÃO', href: '/producao', icon: FileCheck, resourceCode: 'menu.producao' },
  { name: 'GESTÃO', href: '/gestao', icon: LayoutDashboard, resourceCode: 'menu.gestao' },
  {
    name: 'ASSINATURAS',
    href: '/assinaturas',
    icon: Users,
    hasSubmenu: true,
    resourceCode: 'menu.assinaturas',
    subItems: [
      { name: 'Visao Geral', href: '/assinaturas' },
      { name: 'Websites', href: '/assinaturas/websites', resourceCode: 'submenu.assinaturas.websites' },
      { name: 'Previa de Fechamento', href: '/assinaturas/previa-fechamento' },
    ],
  },
  { name: 'CLIENTES', href: '/clientes', icon: Users, resourceCode: 'menu.clientes' },
  { name: 'PATROCINADORES', href: '/patrocinadores', icon: ShieldCheck, resourceCode: 'menu.patrocinadores' },
  {
    name: 'PLANOS',
    href: '/planos',
    icon: CreditCard,
    resourceCode: 'menu.planos',
    hasSubmenu: true,
    subItems: [
      { name: 'Glass', href: '/planos/glass', resourceCode: 'submenu.planos.glass' },
      { name: 'Barber', href: '/planos/barber', resourceCode: 'submenu.planos.barber' },
      { name: 'Websites', href: '/planos/websites', resourceCode: 'submenu.planos.websites' },
    ],
  },
  { name: 'CUPONS', href: '/cupons', icon: Percent, resourceCode: 'menu.cupons' },
  { name: '791 WEBSITES', href: 'https://websites.791solucoes.com.br/auth/holding/start', icon: Globe, resourceCode: 'menu.websites', newTab: true },
  { name: 'CONFIGURAÇÕES', href: '/configuracoes', icon: Settings, hasSubmenu: false, resourceCode: 'menu.configuracoes' },
];

type SidebarProps = {
  collapsed: boolean;
  onToggle: () => void;
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
};

const MOBILE_BOTTOM_ITEMS: Array<{ name: string; href: string; icon: any; resourceCode: string }> = [
  { name: 'Painel', href: '/', icon: LayoutDashboard, resourceCode: 'menu.dashboard' },
  { name: 'Assinaturas', href: '/assinaturas', icon: Users, resourceCode: 'menu.assinaturas' },
  { name: 'Financeiro', href: '/financeiro', icon: Receipt, resourceCode: 'menu.financeiro' },
  { name: 'Suporte', href: '/suporte', icon: LifeBuoy, resourceCode: 'menu.suporte' },
  { name: 'Cupons', href: '/cupons', icon: Percent, resourceCode: 'menu.cupons' },
];

export function Sidebar({ collapsed, onToggle, mobileOpen = false, onCloseMobile }: SidebarProps) {
  const pathname = usePathname();
  const supabase = createSupabaseBrowser();

  const [openMenus, setOpenMenus] = useState<Record<string, boolean>>({ PLANOS: true });
  const [loggingOut, setLoggingOut] = useState(false);
  const [displayName, setDisplayName] = useState('ADMIN');
  const [displayEmail, setDisplayEmail] = useState('');
  const [permissionCodes, setPermissionCodes] = useState<Set<string>>(new Set());
  const [unrestrictedFallback, setUnrestrictedFallback] = useState(false);
  const [permissionsLoaded, setPermissionsLoaded] = useState(false);
  const [newAssignedTicketCount, setNewAssignedTicketCount] = useState(0);
  const [supportBadgeRefreshTick, setSupportBadgeRefreshTick] = useState(0);

  useEffect(() => {
    let active = true;

    supabase.auth.getUser().then(({ data: { user } }) => {
      if (!active || !user) return;

      setDisplayName(user.user_metadata?.full_name || user.email?.split('@')[0]?.toUpperCase() || 'ADMIN');
      setDisplayEmail(user.email || '');
    });

    return () => {
      active = false;
    };
  }, [supabase]);

  useEffect(() => {
    const handler = () => setSupportBadgeRefreshTick((prev) => prev + 1);
    window.addEventListener('support:tickets-updated', handler);
    return () => window.removeEventListener('support:tickets-updated', handler);
  }, []);

  useEffect(() => {
    let active = true;
    let intervalId: ReturnType<typeof setInterval> | null = null;

    const getSeenMap = () => {
      if (typeof window === 'undefined') return {} as Record<string, string>;
      const storageKey = 'holding.support.ticket.seen';
      const raw = window.localStorage.getItem(storageKey) || window.sessionStorage.getItem(storageKey);
      if (!raw) return {} as Record<string, string>;

      if (!window.localStorage.getItem(storageKey)) {
        window.localStorage.setItem(storageKey, raw);
      }

      try {
        return JSON.parse(raw) as Record<string, string>;
      } catch {
        return {} as Record<string, string>;
      }
    };

    async function loadSupportBadge() {
      try {
        const { data: sessionData } = await supabase.auth.getSession();
        const token = sessionData.session?.access_token;

        if (!token) {
          if (active) setNewAssignedTicketCount(0);
          return;
        }

        const response = await fetch('/api/support/tickets?queue=all&limit=200', {
          headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store',
        });

        const payload = await response.json().catch(() => ({}));
        if (!response.ok) {
          if (active) setNewAssignedTicketCount(0);
          return;
        }

        const tickets = Array.isArray(payload?.tickets) ? payload.tickets : [];
        const seenMap = getSeenMap();
        const count = tickets.filter((ticket: any) => {
          const status = String(ticket?.status || '').trim();
          if (!['new', 'in_progress', 'waiting_customer'].includes(status)) return false;

          const ticketId = String(ticket?.id || '').trim();
          const activityAt = String(ticket?.last_activity_at || ticket?.last_message_at || ticket?.updated_at || '').trim();
          if (!ticketId || !activityAt) return false;

          const seenAt = seenMap[ticketId];
          if (!seenAt) return true;
          return new Date(activityAt).getTime() > new Date(seenAt).getTime();
        }).length;

        if (active) {
          setNewAssignedTicketCount(count);
        }
      } catch {
        if (active) setNewAssignedTicketCount(0);
      }
    }

    if (permissionsLoaded && (unrestrictedFallback || permissionCodes.has('menu.suporte'))) {
      loadSupportBadge();
      intervalId = setInterval(loadSupportBadge, 7000);
    } else {
      setNewAssignedTicketCount(0);
    }

    return () => {
      active = false;
      if (intervalId) clearInterval(intervalId);
    };
  }, [permissionCodes, permissionsLoaded, supabase, unrestrictedFallback, supportBadgeRefreshTick]);

  useEffect(() => {
    let active = true;

    async function loadPermissions() {
      try {
        const { data: sessionData } = await supabase.auth.getSession();
        const token = sessionData.session?.access_token;

        if (!token) {
          if (active) {
            setPermissionCodes(new Set());
            setUnrestrictedFallback(false);
            setPermissionsLoaded(true);
          }
          return;
        }

        const response = await fetch('/api/admin/permissions/me', {
          headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store',
        });

        const payload = await response.json().catch(() => ({}));

        if (!response.ok) {
          if (active) {
            setPermissionCodes(new Set());
            setUnrestrictedFallback(false);
            setPermissionsLoaded(true);
          }
          return;
        }

        if (active) {
          const codes = Array.isArray(payload.permissionCodes) ? payload.permissionCodes : [];
          setPermissionCodes(new Set(codes));
          setUnrestrictedFallback(Boolean(payload.unrestrictedFallback));
          setPermissionsLoaded(true);
        }
      } catch {
        if (active) {
          setPermissionCodes(new Set());
          setUnrestrictedFallback(false);
          setPermissionsLoaded(true);
        }
      }
    }

    loadPermissions();

    return () => {
      active = false;
    };
  }, [supabase]);

  const canAccess = (resourceCode?: string) => {
    if (!resourceCode) return true;
    if (!permissionsLoaded) return false;
    if (['menu.websites', 'menu.comercial', 'menu.producao', 'menu.gestao'].includes(resourceCode || '')) return permissionCodes.has(resourceCode || '');
    if (unrestrictedFallback) return true;
    return permissionCodes.has(resourceCode);
  };

  const visibleItems = useMemo(
    () => navigationItems.filter((item) => canAccess(item.resourceCode)),
    [permissionCodes, unrestrictedFallback, permissionsLoaded]
  );

  const toggleMenu = (e: React.MouseEvent, name: string, hasSubItems: boolean) => {
    if (!hasSubItems) return;
    e.preventDefault();
    setOpenMenus((prev) => ({ ...prev, [name]: !prev[name] }));
  };

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (token) {
        await fetch('/api/internal-chat', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'offline-all' }),
        }).catch(() => undefined);
      }
      await supabase.auth.signOut();
    } catch (err) {
      console.error('Erro ao sair:', err);
    } finally {
      window.location.href = '/login';
    }
  };

  if (pathname === '/login') return null;

  const visibleBottomItems = MOBILE_BOTTOM_ITEMS.filter((item) => canAccess(item.resourceCode));

  const renderSidebarContent = (isMobileDrawer: boolean) => {
    const isCollapsed = isMobileDrawer ? false : collapsed;
    return (
      <>
        <div className="relative flex h-16 lg:h-20 shrink-0 items-center justify-center border-b border-slate-100 px-4">
          <Link
            href="/"
            onClick={() => isMobileDrawer && onCloseMobile?.()}
            className={`flex items-center justify-center text-lg font-bold text-slate-800 transition-opacity hover:opacity-80 ${isCollapsed ? 'pointer-events-none opacity-0' : 'opacity-100'}`}
          >
            <img src="/logo.png" alt="791 Soluções" className="h-[34px] lg:h-[40px] w-auto max-w-[180px] lg:max-w-[200px] object-contain" />
          </Link>
          {isMobileDrawer ? (
            <button
              aria-label="Fechar menu"
              className="absolute right-3 z-20 flex h-9 w-9 items-center justify-center rounded-full text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-700"
              onClick={onCloseMobile}
              type="button"
            >
              <X size={20} />
            </button>
          ) : (
            <button
              aria-label={isCollapsed ? 'Expandir menu lateral' : 'Recolher menu lateral'}
              className={`absolute z-20 flex h-8 w-8 items-center justify-center rounded-full text-slate-500 transition-colors hover:text-slate-700 ${isCollapsed ? '-right-4 border border-slate-200 bg-white shadow-md' : 'right-3 hover:bg-slate-100'}`}
              onClick={onToggle}
              title={isCollapsed ? 'Expandir menu lateral' : 'Recolher menu lateral'}
              type="button"
            >
              {isCollapsed ? <PanelLeftOpen size={20} /> : <PanelLeftClose size={20} />}
            </button>
          )}
        </div>

        <div className="flex-1 overflow-y-auto py-4">
          <nav className={`flex flex-col gap-1 ${isCollapsed ? 'px-2' : 'px-3'}`}>
            {visibleItems.map((item) => {
              const Icon = item.icon;
              const visibleSubItems = item.subItems?.filter((sub) => canAccess(sub.resourceCode));
              const hasVisibleSubItems = Boolean(visibleSubItems?.length);
              const isActive = pathname === item.href || Boolean(visibleSubItems?.some((sub) => pathname.startsWith(sub.href)));
              const isOpen = openMenus[item.name];

              return (
                <div key={item.name} className="flex flex-col">
                  <Link
                    href={item.href}
                    target={item.newTab ? '_blank' : undefined}
                    rel={item.newTab ? 'noopener noreferrer' : undefined}
                    aria-label={item.newTab ? `${item.name} (nova aba)` : undefined}
                    onClick={(e) => {
                      if (hasVisibleSubItems) {
                        toggleMenu(e, item.name, hasVisibleSubItems);
                      } else if (isMobileDrawer) {
                        onCloseMobile?.();
                      }
                    }}
                    className={`group flex items-center rounded-md py-2.5 text-sm font-medium transition-all ${isCollapsed ? 'justify-center px-0' : 'justify-between px-3'} ${
                      isActive ? 'bg-[#3b597b] text-white' : 'text-slate-500 hover:bg-slate-50'
                    }`}
                    title={isCollapsed ? item.name : undefined}
                  >
                    <div className={`flex items-center ${isCollapsed ? 'justify-center' : 'gap-3'}`}>
                      <Icon size={18} className={isActive ? 'text-white' : 'text-slate-400 group-hover:text-slate-600'} />
                      <span className={`${isCollapsed ? 'hidden' : ''} ${!isActive && item.name === item.name.toUpperCase() ? 'text-xs font-semibold tracking-wider' : ''}`}>
                        {item.name}
                      </span>
                      {item.href === '/suporte' && newAssignedTicketCount > 0 && (
                        <span className={`inline-flex min-w-5 items-center justify-center rounded-full px-1.5 py-0.5 text-[10px] font-black ${
                          `${isCollapsed ? 'absolute ml-5 -mt-5' : ''} ${isActive ? 'bg-red-500 text-white' : 'bg-red-100 text-red-700'}`
                        }`}>
                          {newAssignedTicketCount}
                        </span>
                      )}
                    </div>

                    {!isCollapsed && item.hasSubmenu && hasVisibleSubItems && (
                      isOpen ? <ChevronDown size={16} className={isActive ? 'text-white/70' : 'text-slate-400'} /> : <ChevronRight size={16} className={isActive ? 'text-white/70' : 'text-slate-300'} />
                    )}
                  </Link>

                  {!isCollapsed && visibleSubItems && isOpen && (
                    <div className="mt-1 flex flex-col gap-1 pb-2 pl-10 pr-2">
                      {visibleSubItems.map((subItem) => {
                        const isSubActive = pathname === subItem.href;
                        return (
                          <Link
                            key={subItem.name}
                            href={subItem.href}
                            onClick={() => isMobileDrawer && onCloseMobile?.()}
                            className={`rounded-md px-3 py-2 text-xs font-medium transition-all ${
                              isSubActive ? 'bg-slate-100 font-bold text-[#3b597b]' : 'text-slate-500 hover:bg-slate-50 hover:text-slate-700'
                            }`}
                          >
                            • {subItem.name}
                          </Link>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </nav>
        </div>

        <div className={`border-t border-slate-100 ${isCollapsed ? 'p-3' : 'p-4'} ${isMobileDrawer ? 'pb-safe' : ''}`}>
          <div className={`flex items-center ${isCollapsed ? 'justify-center' : 'gap-3'}`}>
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#3b597b] text-[11px] font-black text-white">
              {displayName.slice(0, 2).toUpperCase()}
            </div>
            <div className={`flex min-w-0 flex-1 flex-col overflow-hidden ${isCollapsed ? 'hidden' : ''}`}>
              <span className="truncate text-xs font-bold uppercase text-slate-700">
                {displayName} <span className="text-green-500">●</span>
              </span>
              <span className="truncate text-[10px] text-slate-500">{displayEmail}</span>
            </div>
            <button
              onClick={handleLogout}
              disabled={loggingOut}
              title="Sair do sistema"
              className={`shrink-0 rounded-md p-1.5 text-slate-400 transition-colors hover:bg-red-50 hover:text-red-500 ${isCollapsed ? 'hidden' : ''}`}
              type="button"
            >
              {loggingOut ? <Loader2 size={16} className="animate-spin" /> : <LogOut size={16} />}
            </button>
          </div>
        </div>
      </>
    );
  };

  return (
    <>
      {/* Desktop Sidebar */}
      <aside className={`hidden lg:flex h-full shrink-0 flex-col border-r border-slate-200 bg-white transition-[width] duration-200 ease-out ${collapsed ? 'w-[72px]' : 'w-[260px]'}`}>
        {renderSidebarContent(false)}
      </aside>

      {/* Mobile/Tablet Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-[160] flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-900/50 backdrop-blur-[1px]"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative z-10 flex h-full w-[min(280px,84vw)] flex-col border-r border-slate-200 bg-white shadow-2xl pt-safe">
            {renderSidebarContent(true)}
          </aside>
        </div>
      )}

      {/* Mobile/Tablet Bottom Navigation */}
      {visibleBottomItems.length > 0 && (
        <nav
          aria-label="Navegação rápida"
          className="fixed bottom-0 left-0 right-0 z-[110] flex lg:hidden items-center justify-around border-t border-slate-200 bg-white/95 backdrop-blur-md px-1 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-4px_16px_rgba(15,23,42,0.06)]"
        >
          {visibleBottomItems.map((item) => {
            const Icon = item.icon;
            const isActive = item.href === '/'
              ? pathname === '/'
              : pathname === item.href || pathname.startsWith(`${item.href}/`);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`relative flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-lg py-1 text-[10px] font-bold transition-colors ${
                  isActive ? 'text-[#3b597b]' : 'text-slate-400 active:text-slate-700'
                }`}
              >
                <div className={`relative flex h-7 w-10 items-center justify-center rounded-full transition-colors ${isActive ? 'bg-[#3b597b]/12' : ''}`}>
                  <Icon size={18} strokeWidth={isActive ? 2.4 : 2} />
                  {item.href === '/suporte' && newAssignedTicketCount > 0 && (
                    <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-[9px] font-black text-white">
                      {newAssignedTicketCount > 99 ? '99+' : newAssignedTicketCount}
                    </span>
                  )}
                </div>
                <span className="truncate max-w-full px-0.5">{item.name}</span>
              </Link>
            );
          })}
        </nav>
      )}
    </>
  );
}
