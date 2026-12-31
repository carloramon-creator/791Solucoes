import { NextResponse } from 'next/server';
import { authenticateHoldingAdmin } from '@/lib/holding-admin-auth';
import { supabaseServer } from '@/lib/supabase-server';
import { getOrCreateVapidKeys, sendHoldingPushNotification } from '@/lib/holding-web-push';

const json = (body: object, status = 200) =>
  NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'private, no-store' },
  });

export async function GET(req: Request) {
  const auth = await authenticateHoldingAdmin(req);
  if (!auth.ok) return json({ error: auth.error }, auth.status);

  try {
    const vapid = await getOrCreateVapidKeys();
    const endpoint = new URL(req.url).searchParams.get('endpoint')?.trim() || '';
    const email = (auth.user.email || '').trim().toLowerCase();

    const { data: rows } = await supabaseServer
      .from('holding_push_subscriptions')
      .select('id, endpoint, notify_chat, notify_ticket, notify_subscription, notify_payment, updated_at')
      .eq('user_email', email);

    const current = endpoint ? (rows || []).find((row) => row.endpoint === endpoint) || null : null;

    return json({
      publicKey: vapid.publicKey,
      deviceCount: (rows || []).length,
      subscribed: Boolean(current),
      preferences: current
        ? {
            chat: Boolean(current.notify_chat),
            ticket: Boolean(current.notify_ticket),
            subscription: Boolean(current.notify_subscription),
            payment: Boolean(current.notify_payment),
          }
        : {
            chat: true,
            ticket: true,
            subscription: true,
            payment: true,
          },
    });
  } catch (err: any) {
    return json({ error: err?.message || 'Falha ao consultar configuracao de push.' }, 500);
  }
}

export async function POST(req: Request) {
  const auth = await authenticateHoldingAdmin(req);
  if (!auth.ok) return json({ error: auth.error }, auth.status);

  try {
    const body = await req.json().catch(() => ({}));
    const email = (auth.user.email || '').trim().toLowerCase();

    if (body?.action === 'test') {
      const delaySeconds = Math.min(15, Math.max(0, Math.trunc(Number(body?.delaySeconds || 0))));
      if (delaySeconds > 0) {
        await new Promise((resolve) => setTimeout(resolve, delaySeconds * 1000));
      }
      const result = await sendHoldingPushNotification({
        category: 'subscription',
        title: '791 Admin · Notificações ativas!',
        body: 'Você receberá alertas de novas assinaturas, pagamentos, tickets e chat.',
        url: '/',
        tag: `holding-test-${Date.now()}`,
        onlyEmail: email,
      });
      return json({ ok: true, result });
    }

    const endpoint = String(body?.subscription?.endpoint || body?.endpoint || '').trim();
    const p256dh = String(body?.subscription?.keys?.p256dh || '').trim();
    const authKey = String(body?.subscription?.keys?.auth || '').trim();

    if (!endpoint) {
      return json({ error: 'Endpoint de push ausente.' }, 400);
    }

    const prefs = body?.preferences || {};

    if (p256dh && authKey) {
      const { error } = await supabaseServer
        .from('holding_push_subscriptions')
        .upsert(
          {
            user_id: auth.user.id,
            user_email: email,
            endpoint,
            p256dh,
            auth: authKey,
            user_agent: String(req.headers.get('user-agent') || '').slice(0, 300),
            notify_chat: prefs.chat !== false,
            notify_ticket: prefs.ticket !== false,
            notify_subscription: prefs.subscription !== false,
            notify_payment: prefs.payment !== false,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'endpoint' }
        );

      if (error) return json({ error: error.message }, 500);
      return json({ ok: true });
    }

    // Atualização apenas das preferências de um endpoint já inscrito
    const { error } = await supabaseServer
      .from('holding_push_subscriptions')
      .update({
        notify_chat: prefs.chat !== false,
        notify_ticket: prefs.ticket !== false,
        notify_subscription: prefs.subscription !== false,
        notify_payment: prefs.payment !== false,
        updated_at: new Date().toISOString(),
      })
      .eq('endpoint', endpoint)
      .eq('user_email', email);

    if (error) return json({ error: error.message }, 500);
    return json({ ok: true });
  } catch (err: any) {
    return json({ error: err?.message || 'Falha ao salvar notificacoes.' }, 500);
  }
}

export async function DELETE(req: Request) {
  const auth = await authenticateHoldingAdmin(req);
  if (!auth.ok) return json({ error: auth.error }, auth.status);

  try {
    const body = await req.json().catch(() => ({}));
    const endpoint = String(body?.endpoint || '').trim();
    const email = (auth.user.email || '').trim().toLowerCase();

    if (!endpoint) {
      return json({ error: 'Endpoint obrigatorio.' }, 400);
    }

    await supabaseServer
      .from('holding_push_subscriptions')
      .delete()
      .eq('endpoint', endpoint)
      .eq('user_email', email);

    return json({ ok: true });
  } catch (err: any) {
    return json({ error: err?.message || 'Falha ao desativar notificacoes.' }, 500);
  }
}
