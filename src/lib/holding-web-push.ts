import * as webpush from 'web-push';
import { supabaseServer } from '@/lib/supabase-server';

export type HoldingPushCategory = 'chat' | 'ticket' | 'subscription' | 'payment';

export type HoldingPushPayload = {
  category: HoldingPushCategory;
  title: string;
  body: string;
  url?: string;
  tag?: string;
  excludeEmail?: string | null;
  onlyEmail?: string | null;
};

type VapidKeys = {
  publicKey: string;
  privateKey: string;
  subject: string;
};

const VAPID_SETTING_ID = 'web_push_vapid';
const DEFAULT_SUBJECT = 'mailto:contato@791solucoes.com.br';

let cachedVapid: VapidKeys | null = null;
const recentDedupeKeys = new Map<string, number>();

function isRecentlySent(dedupeKey: string, ttlMs = 5 * 60 * 1000): boolean {
  const now = Date.now();
  for (const [key, expiresAt] of recentDedupeKeys.entries()) {
    if (expiresAt <= now) recentDedupeKeys.delete(key);
  }
  const existing = recentDedupeKeys.get(dedupeKey);
  if (existing && existing > now) return true;
  recentDedupeKeys.set(dedupeKey, now + ttlMs);
  return false;
}

export async function getOrCreateVapidKeys(): Promise<VapidKeys> {
  if (cachedVapid) return cachedVapid;

  const envPub = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim();
  const envPriv = process.env.VAPID_PRIVATE_KEY?.trim();
  const envSubject = process.env.VAPID_SUBJECT?.trim() || DEFAULT_SUBJECT;

  if (envPub && envPriv) {
    cachedVapid = { publicKey: envPub, privateKey: envPriv, subject: envSubject };
    return cachedVapid;
  }

  const { data: existing } = await supabaseServer
    .from('system_settings')
    .select('value')
    .eq('id', VAPID_SETTING_ID)
    .maybeSingle();

  const stored = (existing?.value || {}) as Partial<VapidKeys>;
  if (stored.publicKey && stored.privateKey) {
    cachedVapid = {
      publicKey: String(stored.publicKey),
      privateKey: String(stored.privateKey),
      subject: String(stored.subject || DEFAULT_SUBJECT),
    };
    return cachedVapid;
  }

  const generated = webpush.generateVAPIDKeys();
  const nextKeys: VapidKeys = {
    publicKey: generated.publicKey,
    privateKey: generated.privateKey,
    subject: envSubject,
  };

  await supabaseServer
    .from('system_settings')
    .upsert({ id: VAPID_SETTING_ID, value: nextKeys }, { onConflict: 'id' });

  cachedVapid = nextKeys;
  return nextKeys;
}

const CATEGORY_COLUMN: Record<HoldingPushCategory, string> = {
  chat: 'notify_chat',
  ticket: 'notify_ticket',
  subscription: 'notify_subscription',
  payment: 'notify_payment',
};

export async function sendHoldingPushNotification(
  payload: HoldingPushPayload,
  options?: { dedupeKey?: string; dedupeTtlMs?: number }
): Promise<{ sent: number; failed: number; removed: number; skipped?: boolean }> {
  if (options?.dedupeKey && isRecentlySent(options.dedupeKey, options.dedupeTtlMs)) {
    return { sent: 0, failed: 0, removed: 0, skipped: true };
  }

  try {
    const vapid = await getOrCreateVapidKeys();
    webpush.setVapidDetails(vapid.subject, vapid.publicKey, vapid.privateKey);

    const column = CATEGORY_COLUMN[payload.category];
    let query = supabaseServer
      .from('holding_push_subscriptions')
      .select('id, user_email, endpoint, p256dh, auth')
      .eq(column, true);

    if (payload.onlyEmail) {
      query = query.eq('user_email', payload.onlyEmail.trim().toLowerCase());
    }

    const { data: rows, error } = await query;
    if (error || !rows || rows.length === 0) {
      return { sent: 0, failed: 0, removed: 0 };
    }

    const exclude = payload.excludeEmail?.trim().toLowerCase() || '';
    const targets = exclude
      ? rows.filter((row) => String(row.user_email || '').trim().toLowerCase() !== exclude)
      : rows;

    if (targets.length === 0) {
      return { sent: 0, failed: 0, removed: 0 };
    }

    const message = JSON.stringify({
      title: payload.title,
      body: payload.body,
      url: payload.url || '/',
      tag: payload.tag || `holding-${payload.category}`,
      category: payload.category,
      ts: Date.now(),
    });

    let sent = 0;
    let failed = 0;
    const expiredIds: string[] = [];
    const notifiedIds: string[] = [];

    await Promise.all(
      targets.map(async (row) => {
        try {
          await webpush.sendNotification(
            {
              endpoint: row.endpoint,
              keys: {
                p256dh: row.p256dh,
                auth: row.auth,
              },
            },
            message,
            {
              TTL: 60 * 60 * 12,
              urgency: 'high',
            }
          );
          sent += 1;
          notifiedIds.push(row.id);
        } catch (err: any) {
          const statusCode = Number(err?.statusCode || 0);
          if (statusCode === 404 || statusCode === 410) {
            expiredIds.push(row.id);
          } else {
            failed += 1;
            console.warn('[WEB PUSH] Falha ao enviar para endpoint:', statusCode || err?.message);
          }
        }
      })
    );

    if (expiredIds.length > 0) {
      await supabaseServer
        .from('holding_push_subscriptions')
        .delete()
        .in('id', expiredIds);
    }

    if (notifiedIds.length > 0) {
      await supabaseServer
        .from('holding_push_subscriptions')
        .update({ last_notified_at: new Date().toISOString() })
        .in('id', notifiedIds);
    }

    return { sent, failed, removed: expiredIds.length };
  } catch (err: any) {
    console.error('[WEB PUSH] Erro ao disparar notificacao:', err?.message || err);
    return { sent: 0, failed: 1, removed: 0 };
  }
}
