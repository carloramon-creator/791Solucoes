import { createHash, randomUUID } from 'crypto';
import { NextResponse } from 'next/server';
import { sendHoldingPushNotification } from '@/lib/holding-web-push';
import { authenticateHoldingAdmin } from '@/lib/holding-admin-auth';
import { getGlassClient } from '@/lib/glass-client';
import { isTenantChatEnabled } from '@/lib/tenant-chat-access';

const ATTACHMENT_BUCKET = 'internal-chat-attachments';
const MAX_ATTACHMENT_SIZE = 10 * 1024 * 1024;
const ACTIVE_WINDOW_MS = 30 * 60 * 1000;
const HEARTBEAT_WINDOW_MS = 3 * 60 * 1000;

function isTechnicalChatEmail(value?: string | null) {
  const normalized = String(value || '').trim().toLowerCase();
  if (!normalized) return false;
  return (
    normalized.startsWith('holding-chat-') ||
    normalized.startsWith('holding-support-') ||
    normalized.endsWith('@support.791glass.invalid') ||
    normalized.includes('@support.791')
  );
}

function formatTechnicalLabel(authUser?: { email?: string | null; user_metadata?: Record<string, unknown> } | null, fallback?: string | null) {
  const holdingEmail = String(authUser?.user_metadata?.holding_email || '').trim().toLowerCase();
  if (holdingEmail) {
    const localPart = holdingEmail.split('@')[0] || holdingEmail;
    const pretty = localPart
      .replace(/[._-]+/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase());
    return `${pretty} (Suporte 791)`;
  }
  if (fallback && !isTechnicalChatEmail(fallback)) return fallback;
  return 'Suporte 791';
}

function resolvePresence(user: { user_metadata?: Record<string, unknown>; updated_at?: string }) {
  const lastActivityAt = String(user.user_metadata?.internal_chat_last_activity_at || '');
  const lastSeenAt = String(user.user_metadata?.internal_chat_last_seen_at || '');
  const lastActivity = new Date(lastActivityAt).getTime();
  const lastSeen = new Date(lastSeenAt).getTime();
  if (user.user_metadata?.internal_chat_online !== true || !Number.isFinite(lastSeen) || Date.now() - lastSeen > HEARTBEAT_WINDOW_MS) return 'offline';
  if (!Number.isFinite(lastActivity)) return 'idle';
  return Date.now() - lastActivity <= ACTIVE_WINDOW_MS ? 'online' : 'idle';
}

function identityEmail(holdingEmail: string, tenantId: string) {
  const hash = createHash('sha256').update(`${holdingEmail.trim().toLowerCase()}:${tenantId}`).digest('hex').slice(0, 24);
  return `holding-chat-${hash}@support.791glass.invalid`;
}

async function findOrCreateIdentity(glass: Awaited<ReturnType<typeof getGlassClient>>, holdingEmail: string, tenantId: string) {
  const email = identityEmail(holdingEmail, tenantId);
  let page = 1;
  while (page <= 10) {
    const { data, error } = await glass.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw new Error(error.message);
    const existing = (data.users || []).find((user) => user.email?.toLowerCase() === email);
    if (existing) return existing;
    if ((data.users || []).length < 1000) break;
    page += 1;
  }
  const { data, error } = await glass.auth.admin.createUser({
    email,
    email_confirm: true,
    user_metadata: { holding_chat: true, holding_email: holdingEmail, tenant_id: tenantId },
  });
  if (error || !data.user) throw new Error(error?.message || 'Falha ao criar identidade do chat.');
  return data.user;
}

async function isParticipant(glass: Awaited<ReturnType<typeof getGlassClient>>, conversationId: string, userId: string, tenantId: string) {
  const { data } = await glass.from('internal_chat_participants').select('user_id')
    .eq('conversation_id', conversationId).eq('user_id', userId).eq('vidracaria_id', tenantId).maybeSingle();
  return Boolean(data);
}

async function resolveContext(req: Request, tenantId: string) {
  const auth = await authenticateHoldingAdmin(req, 'Acesso ao chat interno nao autorizado.');
  if (!auth.ok) return { response: NextResponse.json({ error: auth.error }, { status: auth.status }) };
  if (!tenantId || !auth.user.email) return { response: NextResponse.json({ error: 'Tenant ou usuario invalido.' }, { status: 400 }) };
  const glass = await getGlassClient();
  const { data: tenant } = await glass.from('vidracarias').select('id, nome, slug, ativa, status_assinatura, vencimento_assinatura').eq('id', tenantId).maybeSingle();
  if (!tenant) return { response: NextResponse.json({ error: 'Tenant nao encontrado.' }, { status: 404 }) };
  if (!isTenantChatEnabled(tenant)) {
    return { response: NextResponse.json({ error: 'Chat indisponivel para tenant bloqueado.' }, { status: 403 }) };
  }
  const identity = await findOrCreateIdentity(glass, auth.user.email, tenantId);
  return { auth, glass, tenant, identity };
}

export async function GET(req: Request) {
  try {
    const params = new URL(req.url).searchParams;
    const tenantId = String(params.get('tenantId') || '').trim();
    const action = params.get('action') || 'bootstrap';

    if (action === 'notifications') {
      const auth = await authenticateHoldingAdmin(req, 'Acesso ao chat interno nao autorizado.');
      if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
      if (!auth.user.email) return NextResponse.json({ notifications: [] });
      const glass = await getGlassClient();
      const { data: authUsers, error: authUsersError } = await glass.auth.admin.listUsers({ page: 1, perPage: 1000 });
      if (authUsersError) return NextResponse.json({ error: authUsersError.message }, { status: 500 });
      const holdingEmail = auth.user.email.trim().toLowerCase();
      const identities = (authUsers.users || []).filter((user) =>
        user.user_metadata?.holding_chat && String(user.user_metadata?.holding_email || '').trim().toLowerCase() === holdingEmail);
      if (identities.length === 0) return NextResponse.json({ notifications: [] });

      const identityIds = identities.map((identity) => identity.id);
      const { data: ownParticipants, error: ownParticipantsError } = await glass
        .from('internal_chat_participants')
        .select('conversation_id, vidracaria_id, user_id, last_read_at')
        .in('user_id', identityIds);
      if (ownParticipantsError) return NextResponse.json({ error: ownParticipantsError.message }, { status: 500 });
      const conversationIds = (ownParticipants || []).map((participant) => participant.conversation_id);
      if (conversationIds.length === 0) return NextResponse.json({ notifications: [] });

      const [{ data: conversations, error: conversationsError }, { data: participants, error: participantsError }, { data: messages, error: messagesError }] = await Promise.all([
        glass.from('internal_chat_conversations').select('id, vidracaria_id, titulo').in('id', conversationIds),
        glass.from('internal_chat_participants').select('conversation_id, user_id').in('conversation_id', conversationIds),
        glass.from('internal_chat_messages').select('id, conversation_id, sender_id, body, content_type, created_at').in('conversation_id', conversationIds).order('created_at'),
      ]);
      const firstError = conversationsError || participantsError || messagesError;
      if (firstError) return NextResponse.json({ error: firstError.message }, { status: 500 });

      const otherUserIds = (participants || []).map((participant) => participant.user_id).filter((userId) => !identityIds.includes(userId));
      const tenantIds = Array.from(new Set((conversations || []).map((conversation) => conversation.vidracaria_id)));
      const [{ data: profiles }, { data: tenants }] = await Promise.all([
        otherUserIds.length > 0 ? glass.from('user_profiles').select('user_id, nome_exibicao').in('user_id', otherUserIds) : { data: [] },
        tenantIds.length > 0 ? glass.from('vidracarias').select('id, nome, ativa, status_assinatura, vencimento_assinatura').in('id', tenantIds) : { data: [] },
      ]);
      const profileNameById = new Map((profiles || []).map((profile) => [profile.user_id, profile.nome_exibicao || 'Usuario do tenant']));
      const tenantNameById = new Map((tenants || []).map((tenant) => [tenant.id, tenant.nome || 'Tenant']));

      const enabledTenantIds = new Set((tenants || []).filter(isTenantChatEnabled).map((tenant) => tenant.id));
      const notifications = (conversations || []).filter((conversation) => enabledTenantIds.has(conversation.vidracaria_id)).map((conversation) => {
        const ownParticipant = (ownParticipants || []).find((participant) => participant.conversation_id === conversation.id);
        const lastReadAt = ownParticipant?.last_read_at ? new Date(ownParticipant.last_read_at).getTime() : 0;
        const conversationMessages = (messages || []).filter((message) => message.conversation_id === conversation.id);
        const unreadCount = conversationMessages.filter((message) =>
          message.sender_id !== ownParticipant?.user_id && new Date(message.created_at).getTime() > lastReadAt).length;
        const otherParticipant = (participants || []).find((participant) =>
          participant.conversation_id === conversation.id && participant.user_id !== ownParticipant?.user_id);
        return {
          conversationId: conversation.id,
          tenantId: conversation.vidracaria_id,
          tenantName: tenantNameById.get(conversation.vidracaria_id) || 'Tenant',
          currentUserId: ownParticipant?.user_id || '',
          title: otherParticipant ? profileNameById.get(otherParticipant.user_id) || conversation.titulo : conversation.titulo,
          unread_count: unreadCount,
          last_message: conversationMessages.at(-1) || null,
        };
      }).filter((notification) => notification.unread_count > 0);
      return NextResponse.json({ notifications });
    }

    const context = await resolveContext(req, tenantId);
    if ('response' in context) return context.response;
    const { glass, tenant, identity } = context;

    if (action === 'messages') {
      const conversationId = String(params.get('conversationId') || '').trim();
      if (!(await isParticipant(glass, conversationId, identity.id, tenantId))) {
        return NextResponse.json({ error: 'Conversa nao encontrada.' }, { status: 404 });
      }
      const { data, error } = await glass.from('internal_chat_messages')
        .select('id, conversation_id, sender_id, body, content_type, created_at, internal_chat_attachments(*)')
        .eq('conversation_id', conversationId).eq('vidracaria_id', tenantId).order('created_at');
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
      const messages = await Promise.all((data || []).map(async (message) => ({
        ...message,
        internal_chat_attachments: await Promise.all((message.internal_chat_attachments || []).map(async (attachment) => {
          const { data: signed } = await glass.storage.from(ATTACHMENT_BUCKET).createSignedUrl(String(attachment.storage_path), 3600);
          return { ...attachment, url: signed?.signedUrl || null };
        })),
      })));
      return NextResponse.json({ messages });
    }

    if (action === 'reminders') {
      const { data, error } = await glass.from('internal_chat_reminders')
        .select('id, conversation_id, texto, lembrar_em, status, criado_por')
        .eq('vidracaria_id', tenantId).eq('destinatario_id', identity.id)
        .in('status', ['pending', 'notified']).lte('lembrar_em', new Date().toISOString()).order('lembrar_em');
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
      return NextResponse.json({ reminders: data || [] });
    }

    const [{ data: users, error: usersError }, { data: conversations, error: conversationsError }, authUsers] = await Promise.all([
      glass.from('user_profiles').select('user_id, nome_exibicao, ativo').eq('vidracaria_id', tenantId).eq('ativo', true).order('nome_exibicao'),
      glass.from('internal_chat_conversations').select('id, titulo, tipo, updated_at').eq('vidracaria_id', tenantId).order('updated_at', { ascending: false }),
      glass.auth.admin.listUsers({ page: 1, perPage: 1000 }),
    ]);
    const firstError = usersError || conversationsError || authUsers.error;
    if (firstError) return NextResponse.json({ error: firstError.message }, { status: 500 });
    const conversationIds = (conversations || []).map((conversation) => conversation.id);
    const { data: participants, error: participantsError } = conversationIds.length > 0
      ? await glass.from('internal_chat_participants').select('conversation_id, user_id, last_read_at')
        .eq('vidracaria_id', tenantId).in('conversation_id', conversationIds)
      : { data: [], error: null };
    if (participantsError) return NextResponse.json({ error: participantsError.message }, { status: 500 });
    const participantsByConversation = new Map<string, Array<{ user_id: string; last_read_at: string | null }>>();
    for (const participant of participants || []) {
      const current = participantsByConversation.get(participant.conversation_id) || [];
      current.push({ user_id: participant.user_id, last_read_at: participant.last_read_at });
      participantsByConversation.set(participant.conversation_id, current);
    }
    const conversationsWithParticipants = (conversations || []).map((conversation) => ({
      ...conversation,
      participants: participantsByConversation.get(conversation.id) || [],
    }));
    const { data: conversationMessages, error: messagesError } = conversationIds.length > 0
      ? await glass.from('internal_chat_messages').select('id, conversation_id, sender_id, body, content_type, created_at')
        .eq('vidracaria_id', tenantId).in('conversation_id', conversationIds).order('created_at')
      : { data: [], error: null };
    if (messagesError) return NextResponse.json({ error: messagesError.message }, { status: 500 });
    const authUserById = new Map((authUsers.data.users || []).map((user) => [user.id, user]));
    const isTechnicalUser = (userId: string, displayName?: string | null) => {
      const authUser = authUserById.get(userId);
      if (authUser?.user_metadata?.holding_chat === true || authUser?.user_metadata?.holding_support === true) return true;
      if (isTechnicalChatEmail(authUser?.email)) return true;
      if (isTechnicalChatEmail(displayName)) return true;
      return false;
    };

    const tenantNameById = new Map((users || []).map((user) => {
      const technical = isTechnicalUser(user.user_id, user.nome_exibicao);
      const label = technical
        ? formatTechnicalLabel(authUserById.get(user.user_id), user.nome_exibicao)
        : (user.nome_exibicao || 'Usuario do tenant');
      return [user.user_id, label];
    }));

    const visibleUsers = (users || []).filter((user) => !isTechnicalUser(user.user_id, user.nome_exibicao));

    const ownConversations = conversationsWithParticipants
      .filter((conversation) => (conversation.participants || []).some((participant) => participant.user_id === identity.id))
      .map((conversation) => {
        const otherParticipant = (conversation.participants || []).find((participant) => participant.user_id !== identity.id);
        const ownParticipant = (conversation.participants || []).find((participant) => participant.user_id === identity.id);
        const lastReadAt = ownParticipant?.last_read_at ? new Date(ownParticipant.last_read_at).getTime() : 0;
        const messageList = (conversationMessages || []).filter((message) => message.conversation_id === conversation.id);
        const unreadCount = messageList.filter((message) => message.sender_id !== identity.id && new Date(message.created_at).getTime() > lastReadAt).length;
        const rawTitle = otherParticipant
          ? (tenantNameById.get(otherParticipant.user_id) || formatTechnicalLabel(authUserById.get(otherParticipant.user_id), conversation.titulo))
          : conversation.titulo;
        const cleanTitle = isTechnicalChatEmail(rawTitle) ? 'Suporte 791' : rawTitle;
        return {
          ...conversation,
          titulo: cleanTitle,
          unread_count: unreadCount,
          last_message: messageList.at(-1) || null,
        };
      });
    const relevantIds = new Set([identity.id, ...visibleUsers.map((user) => user.user_id)]);
    const presence = (authUsers.data.users || []).filter((user) => relevantIds.has(user.id)).map((user) => ({
      user_id: user.id,
      status: resolvePresence(user),
      updated_at: user.user_metadata?.internal_chat_last_activity_at || user.updated_at,
    }));
    return NextResponse.json({ tenant, currentUserId: identity.id, users: visibleUsers, conversations: ownConversations, presence });
  } catch (error: unknown) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Falha ao carregar chat.' }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const isMultipart = (req.headers.get('content-type') || '').includes('multipart/form-data');
    const payload = isMultipart ? await req.formData() : await req.json().catch(() => ({}));
    const value = (key: string) => String(isMultipart ? payload.get(key) || '' : payload?.[key] || '').trim();
    const tenantId = value('tenantId');
    const action = value('action');

    if (action === 'offline-all') {
      const auth = await authenticateHoldingAdmin(req, 'Acesso ao chat interno nao autorizado.');
      if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
      if (!auth.user.email) return NextResponse.json({ error: 'Usuario invalido.' }, { status: 400 });
      const glass = await getGlassClient();
      const { data, error } = await glass.auth.admin.listUsers({ page: 1, perPage: 1000 });
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
      const holdingEmail = auth.user.email.trim().toLowerCase();
      const identities = (data.users || []).filter((user) =>
        user.user_metadata?.holding_chat && String(user.user_metadata?.holding_email || '').trim().toLowerCase() === holdingEmail);
      await Promise.all(identities.map((identity) => glass.auth.admin.updateUserById(identity.id, {
        user_metadata: {
          ...identity.user_metadata,
          internal_chat_online: false,
          internal_chat_last_activity_at: new Date().toISOString(),
        },
      })));
      return NextResponse.json({ ok: true });
    }

    const context = await resolveContext(req, tenantId);
    if ('response' in context) return context.response;
    const { glass, identity } = context;

    if (action === 'presence') {
      const hasActivity = value('activity') === 'true';
      const updatedAt = new Date().toISOString();
      const { error } = await glass.auth.admin.updateUserById(identity.id, {
        user_metadata: {
          ...identity.user_metadata,
          internal_chat_online: true,
          internal_chat_last_seen_at: updatedAt,
          internal_chat_last_activity_at: hasActivity
            ? updatedAt
            : identity.user_metadata?.internal_chat_last_activity_at || updatedAt,
        },
      });
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
      return NextResponse.json({ ok: true });
    }

    if (action === 'read') {
      const conversationId = value('conversationId');
      const { data, error } = await glass.from('internal_chat_participants')
        .update({ last_read_at: new Date().toISOString() })
        .eq('conversation_id', conversationId)
        .eq('vidracaria_id', tenantId)
        .eq('user_id', identity.id)
        .select('conversation_id')
        .maybeSingle();
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
      if (!data) return NextResponse.json({ error: 'Conversa nao encontrada.' }, { status: 404 });
      return NextResponse.json({ ok: true });
    }

    if (action === 'start') {
      const recipientId = value('recipientId');
      const { data: recipient } = await glass.from('user_profiles').select('user_id, nome_exibicao')
        .eq('user_id', recipientId).eq('vidracaria_id', tenantId).eq('ativo', true).maybeSingle();
      if (!recipient) return NextResponse.json({ error: 'Usuario nao pertence ao tenant.' }, { status: 403 });
      const { data: conversation, error } = await glass.from('internal_chat_conversations').insert({
        vidracaria_id: tenantId, tipo: 'support', criado_por: identity.id, titulo: recipient.nome_exibicao || 'Conversa',
      }).select('id, titulo, tipo, updated_at').single();
      if (error || !conversation) return NextResponse.json({ error: error?.message || 'Falha ao criar conversa.' }, { status: 500 });
      const { error: participantsError } = await glass.from('internal_chat_participants').insert([
        { conversation_id: conversation.id, vidracaria_id: tenantId, user_id: identity.id },
        { conversation_id: conversation.id, vidracaria_id: tenantId, user_id: recipientId },
      ]);
      if (participantsError) return NextResponse.json({ error: participantsError.message }, { status: 500 });
      return NextResponse.json({ conversation: { ...conversation, participants: [{ user_id: identity.id }, { user_id: recipientId }] } });
    }

    if (action === 'reminder') {
      const conversationId = value('conversationId');
      const recipientId = value('recipientId') || identity.id;
      const text = value('text');
      const remindAt = new Date(value('remindAt'));
      if (!text || !Number.isFinite(remindAt.getTime()) || !(await isParticipant(glass, conversationId, identity.id, tenantId))) {
        return NextResponse.json({ error: 'Lembrete invalido.' }, { status: 400 });
      }
      if (recipientId !== identity.id && !(await isParticipant(glass, conversationId, recipientId, tenantId))) {
        return NextResponse.json({ error: 'Destinatario invalido.' }, { status: 403 });
      }
      const { error } = await glass.from('internal_chat_reminders').insert({ conversation_id: conversationId, vidracaria_id: tenantId, criado_por: identity.id, destinatario_id: recipientId, texto: text, lembrar_em: remindAt.toISOString() });
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
      return NextResponse.json({ ok: true });
    }

    if (action === 'reminder-status') {
      const { data, error } = await glass.from('internal_chat_reminders').update({ status: value('status') })
        .eq('id', value('reminderId')).eq('vidracaria_id', tenantId).eq('destinatario_id', identity.id).select('id').maybeSingle();
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
      if (!data) return NextResponse.json({ error: 'Lembrete nao encontrado.' }, { status: 404 });
      return NextResponse.json({ ok: true });
    }

    if (action === 'send') {
      const conversationId = value('conversationId');
      if (!(await isParticipant(glass, conversationId, identity.id, tenantId))) return NextResponse.json({ error: 'Conversa nao encontrada.' }, { status: 404 });
      const messageBody = value('body');
      const entry = isMultipart ? payload.get('attachment') : null;
      const attachment = entry instanceof File && entry.size > 0 ? entry : null;
      if (!messageBody && !attachment) return NextResponse.json({ error: 'Mensagem ou arquivo obrigatorio.' }, { status: 400 });
      if (attachment && attachment.size > MAX_ATTACHMENT_SIZE) return NextResponse.json({ error: 'O arquivo deve ter no maximo 10 MB.' }, { status: 400 });
      const { data: message, error } = await glass.from('internal_chat_messages').insert({ conversation_id: conversationId, vidracaria_id: tenantId, sender_id: identity.id, body: messageBody, content_type: attachment ? 'file' : 'text' }).select('id').single();
      if (error || !message) return NextResponse.json({ error: error?.message || 'Falha ao enviar mensagem.' }, { status: 500 });
      if (attachment) {
        const safeName = attachment.name.replace(/[^a-zA-Z0-9._-]+/g, '_');
        const storagePath = `${tenantId}/${conversationId}/${randomUUID()}-${safeName}`;
        const upload = await glass.storage.from(ATTACHMENT_BUCKET).upload(storagePath, Buffer.from(await attachment.arrayBuffer()), { contentType: attachment.type || 'application/octet-stream' });
        if (upload.error) return NextResponse.json({ error: upload.error.message }, { status: 500 });
        const { error: attachmentError } = await glass.from('internal_chat_attachments').insert({ message_id: message.id, vidracaria_id: tenantId, storage_path: storagePath, file_name: attachment.name, content_type: attachment.type || null, size_bytes: attachment.size });
        if (attachmentError) return NextResponse.json({ error: attachmentError.message }, { status: 500 });
      }
      const senderEmail = String(identity.user_metadata?.holding_email || '').trim().toLowerCase() || null;
      await sendHoldingPushNotification(
        {
          category: 'chat',
          title: '💬 Chat interno',
          body: messageBody ? messageBody.slice(0, 120) : `Arquivo recebido: ${attachment?.name || 'anexo'}`,
          url: '/',
          tag: `chat-${conversationId}`,
          excludeEmail: senderEmail,
        },
        { dedupeKey: `chat-msg:${message.id}` }
      ).catch(() => undefined);
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ error: 'Acao invalida.' }, { status: 400 });
  } catch (error: unknown) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Falha ao atualizar chat.' }, { status: 500 });
  }
}