import { NextResponse } from 'next/server';
import { supabaseServer } from '@/lib/supabase-server';
import { getGlassClient } from '@/lib/glass-client';
import { sendHoldingPushNotification } from '@/lib/holding-web-push';

export const maxDuration = 60;

const CURSORS_SETTING_ID = 'web_push_cursors';

type PushCursors = {
  lastTenantAt: string;
  lastChatAt: string;
  lastTicketAt: string;
  lastTicketMsgAt: string;
};

async function authorized(req: Request): Promise<boolean> {
  const { searchParams } = new URL(req.url);
  const querySecret = searchParams.get('secret');
  if (process.env.CRON_SECRET && querySecret === process.env.CRON_SECRET) return true;

  const headerSecret = req.headers.get('x-push-poll-secret');
  if (!headerSecret || headerSecret.length < 32) return false;

  const { data, error } = await supabaseServer.rpc('push_poll_secret_ok', { p_secret: headerSecret });
  if (error) {
    console.error('[PUSH POLL] Erro na validacao do segredo:', error.code);
    return false;
  }
  return data === true;
}

async function handle(req: Request) {
  if (!(await authorized(req))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    // Se não há ninguém inscrito em Web Push, não faz trabalho desnecessário
    const { count: subCount } = await supabaseServer
      .from('holding_push_subscriptions')
      .select('id', { count: 'exact', head: true });

    if (!subCount || subCount === 0) {
      return NextResponse.json({ ok: true, skipped: 'no_subscriptions' });
    }

    const nowIso = new Date().toISOString();
    const { data: cursorRow } = await supabaseServer
      .from('system_settings')
      .select('value')
      .eq('id', CURSORS_SETTING_ID)
      .maybeSingle();

    const stored = (cursorRow?.value || null) as Partial<PushCursors> | null;

    // Na primeira execução, inicializa os cursores para "agora" sem disparar histórico antigo
    if (!stored || !stored.lastTenantAt) {
      const initial: PushCursors = {
        lastTenantAt: nowIso,
        lastChatAt: nowIso,
        lastTicketAt: nowIso,
        lastTicketMsgAt: nowIso,
      };
      await supabaseServer
        .from('system_settings')
        .upsert({ id: CURSORS_SETTING_ID, value: initial }, { onConflict: 'id' });
      return NextResponse.json({ ok: true, initialized: true, cursors: initial });
    }

    const nextCursors: PushCursors = {
      lastTenantAt: stored.lastTenantAt || nowIso,
      lastChatAt: stored.lastChatAt || nowIso,
      lastTicketAt: stored.lastTicketAt || nowIso,
      lastTicketMsgAt: stored.lastTicketMsgAt || nowIso,
    };

    const stats = { tenants: 0, chat: 0, tickets: 0, ticketMessages: 0 };

    // 1. Novos tenants / assinaturas no 791 Glass
    try {
      const glass = await getGlassClient();
      const { data: newTenants } = await glass
        .from('vidracarias')
        .select('id, nome, nome_fantasia, slug, email, created_at')
        .gt('created_at', nextCursors.lastTenantAt)
        .order('created_at', { ascending: true })
        .limit(20);

      if (newTenants && newTenants.length > 0) {
        for (const tenant of newTenants) {
          const name = tenant.nome_fantasia || tenant.nome || tenant.slug || tenant.email || 'Novo cliente';
          await sendHoldingPushNotification(
            {
              category: 'subscription',
              title: 'Nova assinatura / cadastro · 791 Glass',
              body: name,
              url: '/assinaturas',
              tag: `new-tenant-${tenant.id}`,
            },
            { dedupeKey: `new-tenant:${tenant.id}`, dedupeTtlMs: 30 * 60 * 1000 }
          );
          stats.tenants += 1;
        }
        nextCursors.lastTenantAt = newTenants[newTenants.length - 1].created_at;
      }

      // 2. Novas mensagens de chat de suporte vindas de tenants no Glass
      const { data: newChatMsgs } = await glass
        .from('internal_chat_messages')
        .select('id, conversation_id, vidracaria_id, sender_id, body, content_type, created_at')
        .gt('created_at', nextCursors.lastChatAt)
        .order('created_at', { ascending: true })
        .limit(30);

      if (newChatMsgs && newChatMsgs.length > 0) {
        const convIds = Array.from(new Set(newChatMsgs.map((m) => m.conversation_id).filter(Boolean)));
        const { data: supportConvs } = await glass
          .from('internal_chat_conversations')
          .select('id, titulo, tipo')
          .in('id', convIds)
          .eq('tipo', 'support');

        const supportConvMap = new Map((supportConvs || []).map((c) => [c.id, c]));
        const supportMsgs = newChatMsgs.filter((m) => supportConvMap.has(m.conversation_id));

        if (supportMsgs.length > 0) {
          const senderIds = Array.from(new Set(supportMsgs.map((m) => m.sender_id).filter(Boolean)));
          const tenantIds = Array.from(new Set(supportMsgs.map((m) => m.vidracaria_id).filter(Boolean)));

          const [{ data: profiles }, { data: tenantRows }] = await Promise.all([
            glass
              .from('user_profiles')
              .select('user_id, nome_exibicao')
              .in('user_id', senderIds),
            glass
              .from('vidracarias')
              .select('id, nome, nome_fantasia, slug')
              .in('id', tenantIds),
          ]);

          const profileMap = new Map((profiles || []).map((p) => [p.user_id, p.nome_exibicao]));
          const tenantMap = new Map(
            (tenantRows || []).map((t) => [t.id, t.nome_fantasia || t.nome || t.slug || 'Cliente'])
          );

          for (const msg of supportMsgs) {
            // Apenas mensagens cujo sender está em user_profiles (usuário do tenant, não conta técnica da Holding)
            if (!profileMap.has(msg.sender_id)) continue;
            const tenantName = tenantMap.get(msg.vidracaria_id) || 'Cliente';
            const senderName = profileMap.get(msg.sender_id) || 'Usuário';
            const preview = msg.body
              ? String(msg.body).trim().slice(0, 120)
              : msg.content_type === 'file'
                ? 'Enviou um arquivo'
                : 'Nova mensagem';

            await sendHoldingPushNotification(
              {
                category: 'chat',
                title: `Chat · ${tenantName}`,
                body: `${senderName}: ${preview}`,
                url: '/',
                tag: `chat-${msg.conversation_id}`,
              },
              { dedupeKey: `chat-msg:${msg.id}`, dedupeTtlMs: 30 * 60 * 1000 }
            );
            stats.chat += 1;
          }
        }

        nextCursors.lastChatAt = newChatMsgs[newChatMsgs.length - 1].created_at;
      }
    } catch (glassErr) {
      console.error('[PUSH POLL] Erro ao consultar Glass:', glassErr instanceof Error ? glassErr.message : glassErr);
    }

    // 3. Novos tickets de suporte (ex.: criados pelo Glass direto no banco/API)
    try {
      const { data: newTickets } = await supabaseServer
        .from('support_tickets')
        .select('id, protocol, tenant_name, tenant_slug, title, created_by_email, created_at')
        .gt('created_at', nextCursors.lastTicketAt)
        .order('created_at', { ascending: true })
        .limit(20);

      if (newTickets && newTickets.length > 0) {
        for (const ticket of newTickets) {
          await sendHoldingPushNotification(
            {
              category: 'ticket',
              title: `Novo ticket · ${ticket.protocol || 'Suporte'}`,
              body: `${ticket.tenant_name || ticket.tenant_slug || 'Cliente'}: ${ticket.title}`,
              url: '/suporte',
              tag: `ticket-${ticket.id}`,
            },
            { dedupeKey: `ticket-created:${ticket.id}`, dedupeTtlMs: 30 * 60 * 1000 }
          );
          stats.tickets += 1;
        }
        nextCursors.lastTicketAt = newTickets[newTickets.length - 1].created_at;
      }

      // 4. Novas mensagens de clientes em tickets existentes
      const { data: newTicketMsgs } = await supabaseServer
        .from('support_ticket_messages')
        .select('id, ticket_id, origin, author_name, author_email, message, created_at')
        .eq('origin', 'tenant')
        .gt('created_at', nextCursors.lastTicketMsgAt)
        .order('created_at', { ascending: true })
        .limit(20);

      if (newTicketMsgs && newTicketMsgs.length > 0) {
        const ticketIds = Array.from(new Set(newTicketMsgs.map((m) => m.ticket_id).filter(Boolean)));
        const { data: ticketRows } = await supabaseServer
          .from('support_tickets')
          .select('id, protocol, tenant_name, tenant_slug')
          .in('id', ticketIds);
        const ticketMap = new Map((ticketRows || []).map((t) => [t.id, t]));

        for (const msg of newTicketMsgs) {
          const ticket = ticketMap.get(msg.ticket_id);
          await sendHoldingPushNotification(
            {
              category: 'ticket',
              title: `Ticket ${ticket?.protocol || ''} · Resposta do cliente`,
              body: `${msg.author_name || ticket?.tenant_name || 'Cliente'}: ${String(msg.message || 'Anexo enviado').slice(0, 120)}`,
              url: '/suporte',
              tag: `ticket-msg-${msg.ticket_id}`,
            },
            { dedupeKey: `ticket-msg:${msg.id}`, dedupeTtlMs: 30 * 60 * 1000 }
          );
          stats.ticketMessages += 1;
        }
        nextCursors.lastTicketMsgAt = newTicketMsgs[newTicketMsgs.length - 1].created_at;
      }
    } catch (ticketErr) {
      console.error('[PUSH POLL] Erro ao consultar tickets:', ticketErr instanceof Error ? ticketErr.message : ticketErr);
    }

    await supabaseServer
      .from('system_settings')
      .upsert({ id: CURSORS_SETTING_ID, value: nextCursors }, { onConflict: 'id' });

    return NextResponse.json({ ok: true, stats, cursors: nextCursors }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err: any) {
    console.error('[PUSH POLL] Erro geral:', err?.message || err);
    return NextResponse.json({ error: err?.message || 'Falha no push poll.' }, { status: 500 });
  }
}

export const GET = handle;
export const POST = handle;
