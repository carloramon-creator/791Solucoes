import { NextResponse } from 'next/server';
import { supabaseServer } from '@/lib/supabase-server';
import { getGlassClient } from '@/lib/glass-client';
import { sendHoldingPushNotification } from '@/lib/holding-web-push';

export const maxDuration = 30;

async function authorized(req: Request): Promise<boolean> {
  const secret = req.headers.get('x-push-webhook-secret');
  if (!secret || secret.length < 32) return false;
  const { data, error } = await supabaseServer.rpc('push_webhook_secret_ok', { p_secret: secret });
  if (error) {
    console.error('[PUSH WEBHOOK] Erro na validacao do segredo:', error.code);
    return false;
  }
  return data === true;
}

export async function POST(req: Request) {
  if (!(await authorized(req))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const payload = await req.json().catch(() => ({}));
    const event = String(payload?.event || '').trim();
    const record = (payload?.record && typeof payload.record === 'object') ? payload.record : {};

    if (event === 'new_tenant') {
      const id = String(record.id || '').trim();
      const name = String(record.nome_fantasia || record.nome || record.slug || record.email || 'Novo cliente').trim();
      const result = await sendHoldingPushNotification(
        {
          category: 'subscription',
          title: 'Nova assinatura / cadastro · 791 Glass',
          body: name,
          url: '/assinaturas',
          tag: `new-tenant-${id || Date.now()}`,
        },
        id ? { dedupeKey: `new-tenant:${id}`, dedupeTtlMs: 30 * 60 * 1000 } : undefined
      );
      return NextResponse.json({ ok: true, event, result });
    }

    if (event === 'new_chat_message') {
      const id = String(record.id || '').trim();
      const conversationId = String(record.conversation_id || '').trim();
      const vidracariaId = String(record.vidracaria_id || '').trim();
      const senderId = String(record.sender_id || '').trim();
      const body = String(record.body || '').trim();
      const contentType = String(record.content_type || 'text').trim();

      if (!conversationId || !senderId) {
        return NextResponse.json({ ok: true, ignored: 'missing_fields' });
      }

      const glass = await getGlassClient();
      const [{ data: conv }, { data: profile }, { data: tenant }] = await Promise.all([
        glass.from('internal_chat_conversations').select('id, tipo').eq('id', conversationId).maybeSingle(),
        glass.from('user_profiles').select('user_id, nome_exibicao').eq('user_id', senderId).maybeSingle(),
        vidracariaId
          ? glass.from('vidracarias').select('id, nome, nome_fantasia, slug').eq('id', vidracariaId).maybeSingle()
          : Promise.resolve({ data: null }),
      ]);

      // Ignora conversas internas da vidraçaria ou mensagens enviadas pela conta técnica da Holding
      if (!conv || conv.tipo !== 'support' || !profile) {
        return NextResponse.json({ ok: true, ignored: 'not_tenant_support_message' });
      }

      const tenantName = tenant?.nome_fantasia || tenant?.nome || tenant?.slug || 'Cliente';
      const senderName = profile.nome_exibicao || 'Usuário';
      const preview = body
        ? body.slice(0, 120)
        : contentType === 'file'
          ? 'Enviou um arquivo'
          : 'Nova mensagem';

      const result = await sendHoldingPushNotification(
        {
          category: 'chat',
          title: `Chat · ${tenantName}`,
          body: `${senderName}: ${preview}`,
          url: '/',
          tag: `chat-${conversationId}`,
        },
        id ? { dedupeKey: `chat-msg:${id}`, dedupeTtlMs: 30 * 60 * 1000 } : undefined
      );
      return NextResponse.json({ ok: true, event, result });
    }

    if (event === 'new_ticket') {
      const id = String(record.id || '').trim();
      const protocol = String(record.protocol || 'Suporte').trim();
      const tenantName = String(record.tenant_name || record.tenant_slug || 'Cliente').trim();
      const title = String(record.title || 'Novo chamado').trim();

      const result = await sendHoldingPushNotification(
        {
          category: 'ticket',
          title: `Novo ticket · ${protocol}`,
          body: `${tenantName}: ${title}`,
          url: '/suporte',
          tag: `ticket-${id || Date.now()}`,
        },
        id ? { dedupeKey: `ticket-created:${id}`, dedupeTtlMs: 30 * 60 * 1000 } : undefined
      );
      return NextResponse.json({ ok: true, event, result });
    }

    if (event === 'new_ticket_message') {
      const id = String(record.id || '').trim();
      const ticketId = String(record.ticket_id || '').trim();
      const origin = String(record.origin || '').trim();
      if (origin !== 'tenant' || !ticketId) {
        return NextResponse.json({ ok: true, ignored: 'not_tenant_message' });
      }

      const { data: ticket } = await supabaseServer
        .from('support_tickets')
        .select('id, protocol, tenant_name, tenant_slug')
        .eq('id', ticketId)
        .maybeSingle();

      const author = String(record.author_name || ticket?.tenant_name || ticket?.tenant_slug || 'Cliente').trim();
      const message = String(record.message || 'Anexo enviado').trim().slice(0, 120);

      const result = await sendHoldingPushNotification(
        {
          category: 'ticket',
          title: `Ticket ${ticket?.protocol || ''} · Resposta do cliente`,
          body: `${author}: ${message}`,
          url: '/suporte',
          tag: `ticket-msg-${ticketId}`,
        },
        id ? { dedupeKey: `ticket-msg:${id}`, dedupeTtlMs: 30 * 60 * 1000 } : undefined
      );
      return NextResponse.json({ ok: true, event, result });
    }

    return NextResponse.json({ error: 'Evento desconhecido.' }, { status: 400 });
  } catch (err: any) {
    console.error('[PUSH WEBHOOK] Erro:', err?.message || err);
    return NextResponse.json({ error: err?.message || 'Falha no webhook de push.' }, { status: 500 });
  }
}
