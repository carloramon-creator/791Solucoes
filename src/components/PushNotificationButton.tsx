'use client';

import { useEffect, useRef, useState } from 'react';
import { Bell, BellOff, BellRing, Check, Loader2, Send, Share, X } from 'lucide-react';
import { holdingAuthFetch } from '@/lib/holding-auth-fetch';

type PushPrefs = {
  subscription: boolean;
  payment: boolean;
  ticket: boolean;
  chat: boolean;
};

function urlBase64ToUint8Array(base64String: string) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function PushNotificationButton() {
  const [open, setOpen] = useState(false);
  const [supported, setSupported] = useState(true);
  const [isIosBrowserNotPwa, setIsIosBrowserNotPwa] = useState(false);
  const [permission, setPermission] = useState<NotificationPermission>('default');
  const [subscribed, setSubscribed] = useState(false);
  const [endpoint, setEndpoint] = useState('');
  const [publicKey, setPublicKey] = useState('');
  const [prefs, setPrefs] = useState<PushPrefs>({
    subscription: true,
    payment: true,
    ticket: true,
    chat: true,
  });
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const ua = window.navigator.userAgent || '';
    const isIos = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const isStandalone =
      window.matchMedia?.('(display-mode: standalone)')?.matches ||
      Boolean((window.navigator as any).standalone);

    if (isIos && !isStandalone) {
      setIsIosBrowserNotPwa(true);
    }

    const hasSupport = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
    setSupported(hasSupport);

    if ('Notification' in window) {
      setPermission(Notification.permission);
    }

    if (!hasSupport) return;

    let active = true;

    async function init() {
      try {
        const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
        const existingSub = await reg.pushManager.getSubscription();
        const currentEndpoint = existingSub?.endpoint || '';

        if (active && currentEndpoint) {
          setEndpoint(currentEndpoint);
        }

        const res = await holdingAuthFetch(
          `/api/admin/push-subscriptions${currentEndpoint ? `?endpoint=${encodeURIComponent(currentEndpoint)}` : ''}`
        );
        if (!res.ok) return;
        const data = await res.json().catch(() => ({}));
        if (!active) return;

        if (data.publicKey) setPublicKey(String(data.publicKey));
        if (data.preferences) {
          setPrefs({
            subscription: data.preferences.subscription !== false,
            payment: data.preferences.payment !== false,
            ticket: data.preferences.ticket !== false,
            chat: data.preferences.chat !== false,
          });
        }
        setSubscribed(Boolean(existingSub && data.subscribed));
      } catch (err) {
        console.warn('[PUSH UI] Falha ao inicializar service worker:', err);
      }
    }

    void init();

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, [open]);

  const handleSubscribe = async () => {
    setBusy(true);
    setError('');
    setMessage('');

    try {
      if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
        throw new Error('Este navegador não suporta notificações push.');
      }

      const perm = await Notification.requestPermission();
      setPermission(perm);
      if (perm !== 'granted') {
        throw new Error('Permissão negada. Ative as notificações nos ajustes do aparelho.');
      }

      let vapidKey = publicKey;
      if (!vapidKey) {
        const res = await holdingAuthFetch('/api/admin/push-subscriptions');
        const payload = await res.json().catch(() => ({}));
        if (!res.ok || !payload.publicKey) {
          throw new Error(payload.error || 'Chave de notificação indisponível.');
        }
        vapidKey = String(payload.publicKey);
        setPublicKey(vapidKey);
      }

      const reg = await navigator.serviceWorker.ready;
      let sub = await reg.pushManager.getSubscription();
      if (!sub) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(vapidKey),
        });
      }

      const jsonSub = sub.toJSON();
      const saveRes = await holdingAuthFetch('/api/admin/push-subscriptions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subscription: jsonSub,
          preferences: prefs,
        }),
      });
      const savePayload = await saveRes.json().catch(() => ({}));
      if (!saveRes.ok) {
        throw new Error(savePayload.error || 'Falha ao ativar notificações.');
      }

      setEndpoint(sub.endpoint);
      setSubscribed(true);
      setMessage('Notificações ativadas neste aparelho!');
    } catch (err: any) {
      setError(err?.message || 'Não foi possível ativar as notificações.');
    } finally {
      setBusy(false);
    }
  };

  const handleUnsubscribe = async () => {
    setBusy(true);
    setError('');
    setMessage('');

    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      const targetEndpoint = sub?.endpoint || endpoint;
      if (sub) {
        await sub.unsubscribe().catch(() => undefined);
      }
      if (targetEndpoint) {
        await holdingAuthFetch('/api/admin/push-subscriptions', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ endpoint: targetEndpoint }),
        });
      }
      setSubscribed(false);
      setEndpoint('');
      setMessage('Notificações desativadas neste aparelho.');
    } catch (err: any) {
      setError(err?.message || 'Erro ao desativar.');
    } finally {
      setBusy(false);
    }
  };

  const handleTogglePref = async (key: keyof PushPrefs) => {
    const nextPrefs = { ...prefs, [key]: !prefs[key] };
    setPrefs(nextPrefs);
    setError('');
    setMessage('');

    if (!subscribed || !endpoint) return;

    try {
      const res = await holdingAuthFetch('/api/admin/push-subscriptions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ endpoint, preferences: nextPrefs }),
      });
      if (!res.ok) {
        throw new Error('Falha ao atualizar preferência.');
      }
    } catch (err: any) {
      setPrefs(prefs);
      setError(err?.message || 'Erro ao salvar preferência.');
    }
  };

  const handleSendTest = async (delaySeconds = 0) => {
    setTesting(true);
    setError('');
    setMessage(delaySeconds > 0 ? `Trave a tela agora! O alerta chegará em ${delaySeconds}s...` : '');
    try {
      const res = await holdingAuthFetch('/api/admin/push-subscriptions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'test', delaySeconds }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(payload.error || 'Falha ao enviar teste.');
      if (payload?.result?.sent > 0) {
        setMessage('Notificação de teste enviada!');
      } else {
        setError('Nenhum aparelho recebeu o teste. Tente reativar.');
      }
    } catch (err: any) {
      const msg = String(err?.message || '');
      if (delaySeconds > 0 && /load failed|failed to fetch|network|abort/i.test(msg)) {
        setMessage('Teste disparado! O iOS pausou a tela enquanto travada, mas o alerta segue normalmente.');
      } else {
        setError(msg || 'Erro ao enviar teste.');
      }
    } finally {
      setTesting(false);
    }
  };

  const items: Array<{ key: keyof PushPrefs; label: string; desc: string }> = [
    { key: 'subscription', label: 'Novas assinaturas', desc: 'Novos clientes e planos contratados' },
    { key: 'payment', label: 'Pagamentos confirmados', desc: 'Pix, boleto ou cartão recebidos' },
    { key: 'ticket', label: 'Tickets de suporte', desc: 'Novos chamados e respostas' },
    { key: 'chat', label: 'Chat interno', desc: 'Mensagens de tenants no chat' },
  ];

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-label="Notificações push"
        title={subscribed ? 'Notificações ativas' : 'Ativar notificações'}
        className={`relative flex h-9 w-9 items-center justify-center rounded-full border transition-colors ${
          subscribed
            ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
            : 'border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-700'
        }`}
      >
        {subscribed ? <BellRing size={17} /> : <Bell size={17} />}
        {subscribed && (
          <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-emerald-500 ring-2 ring-white" />
        )}
      </button>

      {open && (
        <div className="fixed inset-x-3 top-16 z-[180] sm:absolute sm:inset-x-auto sm:right-0 sm:top-11 sm:w-[340px] rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50/70 px-4 py-3">
            <div className="flex items-center gap-2">
              <BellRing size={16} className="text-[#3b597b]" />
              <span className="text-xs font-black uppercase tracking-wider text-slate-800">
                Notificações no Aparelho
              </span>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
            >
              <X size={16} />
            </button>
          </div>

          <div className="p-4 space-y-3">
            {isIosBrowserNotPwa ? (
              <div className="rounded-xl border border-blue-200 bg-blue-50 p-3 text-xs text-blue-900 space-y-1.5">
                <p className="font-bold flex items-center gap-1.5">
                  <Share size={14} className="shrink-0" />
                  Instale na Tela de Início primeiro
                </p>
                <p className="leading-relaxed text-blue-800">
                  No iPhone/iPad, a Apple só libera notificações quando o painel é aberto pelo ícone da Tela de Início.
                  Toque em <strong>Compartilhar → Adicionar à Tela de Início</strong>, abra o ícone <strong>791 Admin</strong> e toque neste sino novamente.
                </p>
              </div>
            ) : !supported ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
                Este navegador não oferece suporte a notificações push.
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                  <div>
                    <p className="text-xs font-bold text-slate-800">
                      {subscribed ? 'Alertas ativos' : 'Alertas desativados'}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {subscribed
                        ? 'Recebendo push mesmo com o app fechado'
                        : permission === 'denied'
                          ? 'Permissão bloqueada nos ajustes do aparelho'
                          : 'Toque para ativar neste aparelho'}
                    </p>
                  </div>
                  {subscribed ? (
                    <button
                      type="button"
                      onClick={handleUnsubscribe}
                      disabled={busy}
                      className="shrink-0 inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-white px-3 py-1.5 text-[11px] font-bold text-red-600 hover:bg-red-50 disabled:opacity-50"
                    >
                      {busy ? <Loader2 size={13} className="animate-spin" /> : <BellOff size={13} />}
                      Desativar
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleSubscribe}
                      disabled={busy}
                      className="shrink-0 inline-flex items-center gap-1.5 rounded-lg bg-[#3b597b] px-3 py-2 text-[11px] font-bold text-white hover:bg-[#2e4763] disabled:opacity-50"
                    >
                      {busy ? <Loader2 size={13} className="animate-spin" /> : <BellRing size={13} />}
                      Ativar
                    </button>
                  )}
                </div>

                <div className="space-y-1.5">
                  <p className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                    Quero ser avisado sobre:
                  </p>
                  {items.map((item) => {
                    const enabled = prefs[item.key];
                    return (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => void handleTogglePref(item.key)}
                        className="flex w-full items-center justify-between gap-3 rounded-xl border border-slate-100 px-3 py-2 text-left hover:bg-slate-50 transition-colors"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-slate-800">{item.label}</p>
                          <p className="text-[10px] text-slate-500">{item.desc}</p>
                        </div>
                        <span
                          className={`flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                            enabled ? 'bg-emerald-500 justify-end' : 'bg-slate-200 justify-start'
                          }`}
                        >
                          <span className="h-4 w-4 rounded-full bg-white shadow-sm" />
                        </span>
                      </button>
                    );
                  })}
                </div>

                {subscribed && (
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => void handleSendTest(0)}
                      disabled={testing}
                      className="flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-[11px] font-bold text-[#3b597b] hover:bg-slate-50 disabled:opacity-50"
                    >
                      {testing ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />}
                      Testar agora
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleSendTest(10)}
                      disabled={testing}
                      className="flex items-center justify-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-2.5 py-2 text-[11px] font-bold text-emerald-700 hover:bg-emerald-100 disabled:opacity-50"
                    >
                      {testing ? <Loader2 size={13} className="animate-spin" /> : <BellRing size={13} />}
                      Tela travada (10s)
                    </button>
                  </div>
                )}
              </>
            )}

            {message && (
              <p className="flex items-center gap-1.5 rounded-lg bg-emerald-50 px-3 py-2 text-[11px] font-semibold text-emerald-700">
                <Check size={13} className="shrink-0" /> {message}
              </p>
            )}
            {error && (
              <p className="rounded-lg bg-red-50 px-3 py-2 text-[11px] font-semibold text-red-700">
                {error}
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
