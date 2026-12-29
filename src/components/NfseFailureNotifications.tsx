'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, ExternalLink, FileWarning, X } from 'lucide-react';
import Link from 'next/link';
import { holdingAuthFetch } from '@/lib/holding-auth-fetch';

type NfseFailure = {
  id: string;
  invoice_number: string;
  client_name: string;
  value: number;
  error_message: string;
  created_at: string;
  vidracaria_id: string | null;
  asaas_payment_id: string | null;
};

type FailureResponse = {
  userEmail: string | null;
  failures: NfseFailure[];
};

const ackKey = (email: string | null) =>
  `holding:nfse-failure-ack:${email?.trim().toLowerCase() || 'unknown'}`;

function readAckIds(key: string): string[] {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function writeAckIds(key: string, ids: string[]) {
  try {
    window.localStorage.setItem(key, JSON.stringify(ids.slice(-100)));
  } catch (error) {
    console.warn('[NFSE FAILURE ALERTS] Não foi possível salvar leitura local.', error instanceof Error ? error.name : 'unknown');
  }
}

export default function NfseFailureNotifications() {
  const [alerts, setAlerts] = useState<NfseFailure[]>([]);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const checking = useRef(false);
  const stopped = useRef(false);
  const notifiedIds = useRef<Set<string>>(new Set());

  const sync = useCallback(async () => {
    if (checking.current || stopped.current) return;
    checking.current = true;
    try {
      const response = await holdingAuthFetch('/api/admin/nfse-failure-notifications');
      if (response.status === 403) {
        stopped.current = true;
        return;
      }
      const payload = await response.json() as FailureResponse & { error?: string };
      if (!response.ok) throw new Error(payload.error || 'Falha ao verificar erros de NFS-e.');

      setUserEmail(payload.userEmail);
      const ackSet = new Set(readAckIds(ackKey(payload.userEmail)));
      const pending = (payload.failures || []).filter((item) => !ackSet.has(item.id));
      setAlerts(pending);

      const newlySeen = pending.filter((item) => !notifiedIds.current.has(item.id));
      if (newlySeen.length > 0) {
        newlySeen.forEach((item) => notifiedIds.current.add(item.id));
        if ('Notification' in window && Notification.permission === 'granted') {
          const newest = newlySeen[0];
          try {
            new Notification(
              newlySeen.length === 1 ? 'Erro ao emitir NFS-e' : `${newlySeen.length} erros ao emitir NFS-e`,
              { body: `${newest.client_name}: ${newest.error_message}` },
            );
          } catch (error) {
            console.warn('[NFSE FAILURE ALERTS] Notificação do navegador indisponível.', error instanceof Error ? error.name : 'unknown');
          }
        }
      }
    } catch (error) {
      console.error('[NFSE FAILURE ALERTS] Falha na sincronização.', error instanceof Error ? error.name : 'unknown');
    } finally {
      checking.current = false;
    }
  }, []);

  useEffect(() => {
    const initialSync = window.setTimeout(() => { void sync(); }, 0);
    const interval = window.setInterval(() => { void sync(); }, 30_000);
    const onFocus = () => { void sync(); };
    window.addEventListener('focus', onFocus);
    return () => {
      window.clearTimeout(initialSync);
      window.clearInterval(interval);
      window.removeEventListener('focus', onFocus);
    };
  }, [sync]);

  const acknowledgeAll = () => {
    const key = ackKey(userEmail);
    const existing = readAckIds(key);
    const merged = Array.from(new Set([...existing, ...alerts.map((item) => item.id)]));
    writeAckIds(key, merged);
    setAlerts([]);
  };

  if (alerts.length === 0) return null;

  const newest = alerts[0];
  const formattedValue = newest.value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

  return (
    <aside
      role="alertdialog"
      aria-live="assertive"
      aria-label="Alerta de erro na emissão de NFS-e"
      className="fixed left-1/2 top-20 z-[215] w-[min(460px,calc(100vw-24px))] -translate-x-1/2 overflow-hidden rounded-2xl border border-rose-200 bg-white shadow-2xl"
    >
      <div className="flex items-start gap-3 bg-rose-50 p-4">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-rose-600 text-white">
          <FileWarning size={19} />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-[10px] font-black uppercase tracking-widest text-rose-700">ERRO NA NFS-e</p>
          <h2 className="mt-0.5 text-sm font-black text-slate-900">
            {alerts.length === 1 ? 'Falha ao emitir nota fiscal' : `${alerts.length} falhas ao emitir notas fiscais`}
          </h2>
        </div>
        <button type="button" onClick={acknowledgeAll} aria-label="Dispensar alerta" className="text-slate-400 hover:text-slate-700">
          <X size={17} />
        </button>
      </div>
      <div className="space-y-3 p-4">
        <div className="flex items-baseline justify-between gap-3">
          <p className="truncate text-sm font-bold text-slate-900">{newest.client_name}</p>
          <span className="shrink-0 text-sm font-black text-rose-700">{formattedValue}</span>
        </div>
        <div className="flex items-start gap-2 rounded-xl border border-rose-100 bg-rose-50/50 p-3 text-xs leading-relaxed text-rose-900">
          <AlertTriangle size={15} className="mt-0.5 shrink-0 text-rose-600" />
          <p className="break-words">{newest.error_message}</p>
        </div>
        <p className="text-[11px] text-slate-500">
          {new Date(newest.created_at).toLocaleString('pt-BR')}
          {newest.asaas_payment_id ? ` · Pagamento ${newest.asaas_payment_id}` : ''}
        </p>
        {alerts.length > 1 && (
          <p className="text-xs text-slate-600">
            Também pendentes: {alerts.slice(1, 3).map((item) => item.client_name).join(', ')}
            {alerts.length > 3 ? ` e mais ${alerts.length - 3}` : ''}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2 pt-1">
          {newest.vidracaria_id && (
            <Link
              href={`/assinaturas/${newest.vidracaria_id}`}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50"
            >
              <ExternalLink size={14} /> Abrir cliente
            </Link>
          )}
          <Link
            href="/notas-fiscais"
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-rose-200 bg-white px-3 text-xs font-bold text-rose-700 hover:bg-rose-50"
          >
            <ExternalLink size={14} /> Ver Notas Fiscais
          </Link>
          <button
            type="button"
            onClick={acknowledgeAll}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-rose-600 px-3 text-xs font-bold text-white hover:bg-rose-700"
          >
            <Check size={14} /> Entendi
          </button>
        </div>
      </div>
    </aside>
  );
}
