"use client";

import { useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { createSupabaseBrowser } from '@/lib/supabase-browser';
import { Sidebar } from '@/components/Sidebar';
import { Topbar } from '@/components/Topbar';
import { Loader2 } from 'lucide-react';
import InternalTenantChatWidget from '@/components/InternalTenantChatWidget';
import NewGlassTenantNotifications from '@/components/NewGlassTenantNotifications';
import NfseFailureNotifications from '@/components/NfseFailureNotifications';

const MENU_ORDER: Array<{ path: string; resourceCode: string }> = [
  { path: '/', resourceCode: 'menu.dashboard' },
  { path: '/financeiro', resourceCode: 'menu.financeiro' },
  { path: '/notas-fiscais', resourceCode: 'menu.notas_fiscais' },
  { path: '/suporte', resourceCode: 'menu.suporte' },
  { path: '/comercial', resourceCode: 'menu.comercial' },
  { path: '/producao', resourceCode: 'menu.producao' },
  { path: '/gestao', resourceCode: 'menu.gestao' },
  { path: '/assinaturas', resourceCode: 'menu.assinaturas' },
  { path: '/clientes', resourceCode: 'menu.clientes' },
  { path: '/patrocinadores', resourceCode: 'menu.patrocinadores' },
  { path: '/planos', resourceCode: 'menu.planos' },
  { path: '/cupons', resourceCode: 'menu.cupons' },
  { path: '/websites', resourceCode: 'menu.websites' },
  { path: '/configuracoes', resourceCode: 'menu.configuracoes' },
];

function mapPathToResource(path: string): string | null {
  if (path === '/') return 'menu.dashboard';
  if (path.startsWith('/financeiro')) return 'menu.financeiro';
  if (path.startsWith('/notas-fiscais')) return 'menu.notas_fiscais';
  if (path.startsWith('/suporte')) return 'menu.suporte';
  if (path === '/comercial' || path.startsWith('/comercial/')) return 'menu.comercial';
  if (path === '/producao' || path.startsWith('/producao/')) return 'menu.producao';
  if (path === '/gestao' || path.startsWith('/gestao/')) return 'menu.gestao';
  if (path === '/assinaturas/websites' || path.startsWith('/assinaturas/websites/')) return 'submenu.assinaturas.websites';
  if (path.startsWith('/assinaturas')) return 'menu.assinaturas';
  if (path === '/clientes' || path.startsWith('/clientes/')) return 'menu.clientes';
  if (path.startsWith('/patrocinadores')) return 'menu.patrocinadores';
  if (path === '/planos/websites' || path.startsWith('/planos/websites/')) return 'submenu.planos.websites';
  if (path.startsWith('/planos')) return 'menu.planos';
  if (path.startsWith('/cupons')) return 'menu.cupons';
  if (path === '/websites' || path.startsWith('/websites/')) return 'menu.websites';
  if (path.startsWith('/configuracoes')) return 'menu.configuracoes';
  return null;
}

export function MainLayoutWrapper({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  if (pathname === '/websites') {
    return <main className="flex min-h-screen items-center justify-center bg-slate-50 p-6">{children}</main>;
  }
  return <HoldingLayout>{children}</HoldingLayout>;
}

function HoldingLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const supabase = createSupabaseBrowser();
  const [loading, setLoading] = useState(true);
  const [user, setUser] = useState<any>(null);
  const [sponsorId, setSponsorId] = useState<string | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const toggleSidebar = () => {
    setSidebarCollapsed((current) => !current);
  };

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    // 1. Interceptação imediata de hash na montagem (para convites e recuperações de senha)
    const initialHash = typeof window !== 'undefined' ? window.location.hash : '';
    if (initialHash && (initialHash.includes('type=recovery') || initialHash.includes('type=invite'))) {
      if (pathname !== '/set-password') {
        router.push('/set-password' + initialHash);
        setLoading(false);
        return;
      }
    }

    let active = true;

    async function checkAuth() {
      try {
        // ⚡ Se a URL contém token de convite/recuperação, deixar a página tratar o fluxo
        // Não redirecionar enquanto o usuário ainda não criou a senha
        const hash = typeof window !== 'undefined' ? window.location.hash : '';
        if (hash && (hash.includes('type=invite') || hash.includes('type=recovery'))) {
          setLoading(false);
          return;
        }

        const { data: { user: authUser } } = await supabase.auth.getUser();
        if (!active) return;

        if (!authUser) {
          setUser(null);
          setSponsorId(null);
          if (pathname !== '/login' && pathname !== '/set-password') {
            router.push('/login');
          }
          setLoading(false);
          return;
        }

        setUser(authUser);

        // Verificar se este e-mail pertence a um patrocinador
        const { data: sponsorData } = await supabase
          .from('patrocinadores')
          .select('id')
          .eq('email', authUser.email)
          .maybeSingle();

        if (!active) return;

        if (sponsorData) {
          setSponsorId(sponsorData.id);
          // Nunca redirecionar da página de criar senha
          if (pathname === '/set-password') {
            // Deixar o usuário criar a senha sem interrupção
          } else if (!pathname.startsWith('/portal/')) {
            // Se for patrocinador e tentar acessar rotas admin, redireciona para o portal dele
            router.push(`/portal/${sponsorData.id}`);
          } else {
            // Se estiver no portal, garantir que está acessando o portal correto dele
            const urlId = pathname.split('/')[2];
            if (urlId && urlId !== sponsorData.id) {
              router.push(`/portal/${sponsorData.id}`);
            }
          }
        } else {
          // É administrador. Redireciona para a primeira rota habilitada quando necessário.
          setSponsorId(null);
          if (pathname === '/login' || mapPathToResource(pathname)) {
            try {
              const token = authUser.user_metadata?.token || (await supabase.auth.getSession()).data?.session?.access_token;
              if (token) {
                const permRes = await fetch('/api/admin/permissions/me', {
                  headers: { 'Authorization': `Bearer ${token}` },
                });
                
                if (permRes.ok) {
                  const permData = await permRes.json();
                  const permissionCodes = new Set(Array.isArray(permData.permissionCodes) ? permData.permissionCodes : []);
                  const unrestrictedFallback = Boolean(permData.unrestrictedFallback);

                  const firstAllowedPath = unrestrictedFallback
                    ? '/'
                    : (MENU_ORDER.find((item) => permissionCodes.has(item.resourceCode))?.path || '/');

                  const currentResource = mapPathToResource(pathname);
                  const currentAllowed = currentResource && ['menu.websites', 'menu.comercial', 'menu.producao', 'menu.gestao'].includes(currentResource) ? permissionCodes.has(currentResource) : unrestrictedFallback || !currentResource || (
                    permissionCodes.has(currentResource)
                    && (currentResource !== 'submenu.planos.websites' || permissionCodes.has('menu.planos'))
                    && (currentResource !== 'submenu.assinaturas.websites' || permissionCodes.has('menu.assinaturas'))
                  );

                  if (pathname === '/login') {
                    router.replace(firstAllowedPath);
                    return;
                  }

                  if (!currentAllowed || (pathname === '/' && firstAllowedPath !== '/')) {
                    router.replace(firstAllowedPath);
                    return;
                  }
                } else {
                  if (pathname === '/login') {
                    router.replace('/');
                  }
                }
              } else {
                if (pathname === '/login') {
                  router.replace('/');
                }
              }
            } catch (err) {
              console.error('Erro ao buscar permissões:', err);
              if (pathname === '/login') {
                router.replace('/');
              }
            }
          }
        }
      } catch (err) {
        console.error('Erro na validação de login:', err);
      } finally {
        if (active) setLoading(false);
      }
    }

    checkAuth();

    // Escutar mudanças de autenticação
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT') {
        setUser(null);
        setSponsorId(null);
        window.location.href = '/login';
      } else if (event === 'SIGNED_IN' || event === 'PASSWORD_RECOVERY') {
        const hash = typeof window !== 'undefined' ? window.location.hash : '';
        const isResetFlow = event === 'PASSWORD_RECOVERY' || (hash && (hash.includes('type=recovery') || hash.includes('type=invite')));
        
        if (isResetFlow && pathname !== '/set-password') {
          // Redireciona imediatamente para a tela de definir senha com o hash
          router.push('/set-password' + hash);
        } else {
          checkAuth();
        }
      }
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [pathname, router]);

  if (loading) {
    return (
      <div className="flex h-screen w-screen flex-col items-center justify-center bg-slate-50 gap-3">
        <Loader2 className="animate-spin text-[#3b597b]" size={40} />
        <span className="text-sm font-bold text-slate-500 uppercase tracking-widest animate-pulse">Carregando painel...</span>
      </div>
    );
  }

  // Rotas limpas em tela cheia (Login, Set Password ou Portal do Patrocinador)
  const isPortal = pathname.startsWith('/portal/');
  const isLogin = pathname === '/login';
  const isSetPassword = pathname === '/set-password';
  const isSponsor = user?.user_metadata?.role === 'sponsor';

  if (isLogin || isPortal || isSetPassword || isSponsor) {
    return (
      <div className="h-screen w-screen overflow-y-auto bg-slate-50">
        {isSponsor && !isPortal && !isSetPassword ? (
          <div className="flex h-screen w-screen flex-col items-center justify-center bg-slate-50 gap-3">
            <Loader2 className="animate-spin text-[#3b597b]" size={40} />
            <span className="text-sm font-bold text-slate-500 uppercase tracking-widest animate-pulse">Redirecionando para o Portal...</span>
          </div>
        ) : (
          children
        )}
      </div>
    );
  }

  // Layout administrativo padrão
  return (
    <div className="flex h-[100dvh] bg-[#f8fafc] text-slate-900 overflow-hidden w-full">
      <Sidebar
        collapsed={sidebarCollapsed}
        onToggle={toggleSidebar}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />
      <div className="flex flex-1 min-w-0 flex-col h-full overflow-hidden">
        <Topbar onOpenMobileMenu={() => setMobileMenuOpen(true)} />
        <main className="flex-1 min-w-0 overflow-y-auto overflow-x-hidden p-3 sm:p-5 lg:p-8 pb-24 lg:pb-8 bg-[#f8fafc]">
          {children}
        </main>
        <NewGlassTenantNotifications />
        <NfseFailureNotifications />
        <InternalTenantChatWidget />
      </div>
    </div>
  );
}
