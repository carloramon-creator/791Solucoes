"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createSupabaseBrowser } from '@/lib/supabase-browser';
import { DONE_STATUSES, OPEN_STATUSES, type SupportQueue } from '@/lib/support-queue';
import { BellDot, CircleDot, Clock3, Eye, EyeOff, LifeBuoy, Loader2, MessageSquare, Monitor, Paperclip, PencilLine, RefreshCcw, Send, Trash2, UserRoundCheck } from 'lucide-react';

type Subject = {
  id: string;
  name: string;
  description: string | null;
  active: boolean;
  assigneeEmails: string[];
  profileIds: string[];
};

type PermissionProfile = {
  id: string;
  name: string;
  active: boolean;
  userEmails?: string[];
};

type TenantOption = {
  id: string;
  nome: string | null;
  nomeFantasia: string | null;
  slug: string;
  ativa: boolean | null;
};

type GlassUser = {
  userId: string;
  email: string | null;
  nomeExibicao: string | null;
  vidracariaId: string | null;
  vidracariaNome: string | null;
  vidracariaNomeFantasia: string | null;
  vidracariaSlug: string | null;
  vidracariaAtiva: boolean | null;
};

type Ticket = {
  id: string;
  protocol: string;
  tenant_slug: string;
  tenant_name: string | null;
  tenant_id: string | null;
  requester_name: string | null;
  requester_email: string | null;
  requester_phone: string | null;
  subject_id: string | null;
  title: string;
  description: string;
  priority: 'low' | 'normal' | 'high' | 'urgent';
  status: 'new' | 'in_progress' | 'waiting_customer' | 'resolved' | 'closed';
  assigned_to_email: string | null;
  created_by_email: string | null;
  due_at: string | null;
  first_response_at: string | null;
  resolved_at: string | null;
  created_at: string;
  updated_at: string;
  last_message_at?: string | null;
  last_activity_at?: string | null;
  subject?: {
    id: string;
    name: string;
  } | null;
};

type TicketMessage = {
  id: string;
  ticket_id: string;
  origin: 'holding' | 'tenant' | 'system';
  author_email: string | null;
  author_name: string | null;
  message: string;
  is_internal: boolean;
  created_at: string;
  author_avatar_url?: string | null;
  attachment_file_name?: string | null;
  attachment_content_type?: string | null;
  attachment_url?: string | null;
};

type TeamMember = {
  name: string | null;
  email: string;
  cargo?: string | null;
  avatarUrl?: string | null;
};

type QueueCounts = {
  all: number;
  new: number;
  mine: number;
  overdue: number;
  done: number;
};

const QUEUE_META: Array<{ key: SupportQueue; label: string; icon: React.ComponentType<any> }> = [
  { key: 'new', label: 'Novos', icon: CircleDot },
  { key: 'mine', label: 'Meus', icon: UserRoundCheck },
  { key: 'overdue', label: 'Atrasados', icon: Clock3 },
  { key: 'done', label: 'Concluidos', icon: BellDot },
  { key: 'all', label: 'Todos', icon: MessageSquare },
];

function formatDate(value: string | null) {
  if (!value) return '—';
  return new Date(value).toLocaleString('pt-BR');
}

function formatDateOnly(value: string | null) {
  if (!value) return '--/--/----';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '--/--/----';
  return date.toLocaleDateString('pt-BR');
}

function formatTimeOnly(value: string | null) {
  if (!value) return '--:--';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '--:--';
  return date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

function getHistoryActor(msg: TicketMessage) {
  return String(msg.author_name || msg.author_email || (msg.origin === 'system' ? 'Sistema' : 'Nao informado'));
}

function getHistoryAction(msg: TicketMessage) {
  const text = String(msg.message || '').trim();
  if (/^Ato:\s*/i.test(text)) {
    return text.replace(/^Ato:\s*/i, '').trim() || 'Atualizacao do ticket';
  }

  if (msg.origin === 'system') return 'Atualizacao do ticket';
  if (msg.attachment_url && (!text || text === 'Arquivo anexado')) return 'Anexo enviado';
  if (msg.attachment_url) return 'Mensagem com anexo';
  return 'Mensagem enviada';
}

function formatTicketStatus(status: Ticket['status'] | string | null | undefined) {
  const value = String(status || '').trim();
  const labels: Record<string, string> = {
    new: 'Novo',
    in_progress: 'Em andamento',
    waiting_customer: 'Aguardando cliente',
    resolved: 'Resolvido',
    closed: 'Fechado',
  };
  return labels[value] || value || '--';
}

function formatTicketPriority(priority: Ticket['priority'] | string | null | undefined) {
  const value = String(priority || '').trim();
  const labels: Record<string, string> = {
    low: 'Baixa',
    normal: 'Normal',
    high: 'Alta',
    urgent: 'Urgente',
  };
  return labels[value] || value || '--';
}

function getTicketCardPriorityClass(priority: Ticket['priority'] | string | null | undefined) {
  const value = String(priority || '').trim();

  if (value === 'normal') return 'bg-emerald-100 hover:bg-emerald-200 border-emerald-200';
  if (value === 'high') return 'bg-amber-100 hover:bg-amber-200 border-amber-200';
  if (value === 'urgent') return 'bg-red-100 hover:bg-red-200 border-red-200';
  return 'bg-white hover:bg-slate-50 border-slate-200';
}

function formatRelativeDeadline(targetIso: string | null) {
  if (!targetIso) return 'Sem prazo definido';
  const target = new Date(targetIso);
  if (!Number.isFinite(target.getTime())) return 'Sem prazo definido';

  const now = Date.now();
  const diff = target.getTime() - now;
  const abs = Math.abs(diff);
  const hours = Math.round(abs / (1000 * 60 * 60));

  if (hours < 24) {
    return diff < 0 ? `Atrasado ha ${hours}h` : `Vence em ${hours}h`;
  }

  const days = Math.round(hours / 24);
  return diff < 0 ? `Atrasado ha ${days}d` : `Vence em ${days}d`;
}

function getDeadlineTone(ticket: Ticket) {
  if (!ticket.due_at) return 'text-slate-500';
  if (ticket.status === 'resolved' || ticket.status === 'closed') return 'text-emerald-600';
  const due = new Date(ticket.due_at);
  if (!Number.isFinite(due.getTime())) return 'text-slate-500';
  return due.getTime() < Date.now() ? 'text-red-600' : 'text-amber-600';
}

function toInputDateTime(value: string | null): string {
  if (!value) return '';
  const date = new Date(value);
  const pad = (n: number) => String(n).padStart(2, '0');
  const yyyy = date.getFullYear();
  const mm = pad(date.getMonth() + 1);
  const dd = pad(date.getDate());
  const hh = pad(date.getHours());
  const min = pad(date.getMinutes());
  return `${yyyy}-${mm}-${dd}T${hh}:${min}`;
}

function formatTenantLabel(tenant: TenantOption | null) {
  if (!tenant) return '';
  const reasonSocial = String(tenant.nome || '').trim();
  const fantasia = String(tenant.nomeFantasia || '').trim();
  if (reasonSocial && fantasia) return `${reasonSocial} / ${fantasia}`;
  return reasonSocial || fantasia || tenant.slug;
}

export default function SuportePage() {
  const supabase = createSupabaseBrowser();

  const [loading, setLoading] = useState(true);
  const [queueLoading, setQueueLoading] = useState(false);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [concludingTicket, setConcludingTicket] = useState(false);
  const [deletingTicket, setDeletingTicket] = useState(false);
  const [startingInvestigation, setStartingInvestigation] = useState(false);
  const [sendingMessage, setSendingMessage] = useState(false);
  const [creatingTicket, setCreatingTicket] = useState(false);
  const [creatingSubject, setCreatingSubject] = useState(false);

  const [queue, setQueue] = useState<SupportQueue>('new');
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [tenants, setTenants] = useState<TenantOption[]>([]);
  const [glassUsers, setGlassUsers] = useState<GlassUser[]>([]);
  const [team, setTeam] = useState<TeamMember[]>([]);
  const [permissionProfiles, setPermissionProfiles] = useState<PermissionProfile[]>([]);
  const [permissionCodes, setPermissionCodes] = useState<Set<string>>(new Set());
  const [unrestrictedFallback, setUnrestrictedFallback] = useState(true);
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(null);
  const [messages, setMessages] = useState<TicketMessage[]>([]);
  const [currentUserEmail, setCurrentUserEmail] = useState<string | null>(null);
  const [editingSubjectId, setEditingSubjectId] = useState<string | null>(null);
  const [showInactiveSubjects, setShowInactiveSubjects] = useState(false);
  const [draftAttachment, setDraftAttachment] = useState<File | null>(null);
  const [newTicketAttachment, setNewTicketAttachment] = useState<File | null>(null);
  const attachmentInputRef = useRef<HTMLInputElement | null>(null);
  const newTicketAttachmentInputRef = useRef<HTMLInputElement | null>(null);
  const [seenRevision, setSeenRevision] = useState(0);

  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [showNewTicket, setShowNewTicket] = useState(false);
  const [showSubjectPanel, setShowSubjectPanel] = useState(false);

  const [newTicket, setNewTicket] = useState({
    tenantSlug: '',
    tenantId: '',
    tenantName: '',
    requesterUserId: '',
    requesterName: '',
    requesterEmail: '',
    title: '',
    description: '',
    subjectId: '',
    priority: 'normal',
    dueAt: '',
  });

  const [draftMessage, setDraftMessage] = useState('');
  const [newSubject, setNewSubject] = useState({
    name: '',
    description: '',
    assigneeEmails: [] as string[],
    profileIds: [] as string[],
  });

  const availableSubjectUsers = useMemo(() => {
    if (newSubject.profileIds.length === 0) return team;

    const selectedProfiles = permissionProfiles.filter((profile) => newSubject.profileIds.includes(profile.id));
    const selectedProfileNames = new Set(selectedProfiles.map((profile) => String(profile.name || '').trim().toLowerCase()).filter(Boolean));
    const allowedEmails = new Set(
      selectedProfiles
        .flatMap((profile) => profile.userEmails || [])
        .map((email) => String(email || '').trim().toLowerCase())
        .filter(Boolean)
    );

    return team.filter((member) => {
      const email = String(member.email || '').trim().toLowerCase();
      const cargo = String(member.cargo || '').trim().toLowerCase();
      return allowedEmails.has(email) || (cargo ? selectedProfileNames.has(cargo) : false);
    });
  }, [newSubject.profileIds, permissionProfiles, team]);

  const visibleSubjects = useMemo(
    () => (showInactiveSubjects ? subjects : subjects.filter((subject) => subject.active)),
    [showInactiveSubjects, subjects]
  );

  const hiddenSubjectsCount = useMemo(
    () => subjects.filter((subject) => !subject.active).length,
    [subjects]
  );

  const selectedTenantUsers = useMemo(() => {
    if (!newTicket.tenantId) return [];
    return glassUsers.filter((user) => String(user.vidracariaId || '') === newTicket.tenantId);
  }, [glassUsers, newTicket.tenantId]);

  const selectedTicket = useMemo(
    () => tickets.find((ticket) => ticket.id === selectedTicketId) || null,
    [tickets, selectedTicketId]
  );

  const getSeenStorageKey = () => 'holding.support.ticket.seen';

  const getSeenMap = () => {
    if (typeof window === 'undefined') return {} as Record<string, string>;
    const storageKey = getSeenStorageKey();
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

  const getTicketActivityAt = (ticket: Ticket | null) => {
    if (!ticket) return null;
    return ticket.last_activity_at || ticket.last_message_at || ticket.updated_at || ticket.created_at || null;
  };

  const markTicketSeen = (ticketId: string, seenAt: string | null) => {
    if (!ticketId || typeof window === 'undefined') return;

    const next = getSeenMap();
    const nextSeenAt = seenAt || new Date().toISOString();
    if (next[ticketId] === nextSeenAt) return;

    next[ticketId] = nextSeenAt;
    window.localStorage.setItem(getSeenStorageKey(), JSON.stringify(next));
    setSeenRevision((value) => value + 1);
    window.dispatchEvent(new CustomEvent('support:tickets-updated'));
  };

  const isUnreadTicket = (ticket: Ticket) => {
    if (!OPEN_STATUSES.includes(ticket.status as any)) return false;

    const seenMap = getSeenMap();
    const seenAt = seenMap[ticket.id];
    const activityAt = getTicketActivityAt(ticket);

    if (!activityAt) return !seenAt;
    if (!seenAt) return true;
    return new Date(activityAt).getTime() > new Date(seenAt).getTime();
  };

  const isMineTicket = (ticket: Ticket) => {
    const current = String(currentUserEmail || '').trim().toLowerCase();
    if (!current) return false;

    return [ticket.assigned_to_email, ticket.created_by_email, ticket.requester_email]
      .filter(Boolean)
      .some((email) => String(email || '').trim().toLowerCase() === current);
  };

  const filteredTickets = useMemo(() => {
    const now = Date.now();

    if (queue === 'new') {
      return tickets.filter((ticket) => OPEN_STATUSES.includes(ticket.status as any) && isUnreadTicket(ticket));
    }

    if (queue === 'mine') {
      return tickets.filter((ticket) => OPEN_STATUSES.includes(ticket.status as any) && isMineTicket(ticket));
    }

    if (queue === 'overdue') {
      return tickets.filter((ticket) => OPEN_STATUSES.includes(ticket.status as any) && !!ticket.due_at && new Date(ticket.due_at).getTime() < now);
    }

    if (queue === 'done') {
      return tickets.filter((ticket) => DONE_STATUSES.includes(ticket.status as any));
    }

    return tickets;
  }, [queue, tickets, currentUserEmail, seenRevision]);

  const counts = useMemo<QueueCounts>(() => {
    const now = Date.now();
    return {
      all: tickets.length,
      new: tickets.filter((ticket) => OPEN_STATUSES.includes(ticket.status as any) && isUnreadTicket(ticket)).length,
      mine: tickets.filter((ticket) => OPEN_STATUSES.includes(ticket.status as any) && isMineTicket(ticket)).length,
      overdue: tickets.filter((ticket) => OPEN_STATUSES.includes(ticket.status as any) && !!ticket.due_at && new Date(ticket.due_at).getTime() < now).length,
      done: tickets.filter((ticket) => DONE_STATUSES.includes(ticket.status as any)).length,
    };
  }, [tickets, currentUserEmail, seenRevision]);

  const teamMemberNameByEmail = useMemo(() => {
    const map = new Map<string, string>();
    for (const member of team) {
      const email = String(member.email || '').trim().toLowerCase();
      const name = String(member.name || '').trim();
      if (!email || !name) continue;
      map.set(email, name);
    }
    return map;
  }, [team]);

  const currentUserTeamMember = useMemo(() => {
    const current = String(currentUserEmail || '').trim().toLowerCase();
    if (!current) return null;
    return team.find((member) => String(member.email || '').trim().toLowerCase() === current) || null;
  }, [currentUserEmail, team]);

  const [editState, setEditState] = useState({
    status: 'new',
    priority: 'normal',
    assignedToEmail: '',
    dueAt: '',
  });

  const getToken = useCallback(async () => {
    const { data } = await supabase.auth.getSession();
    return data.session?.access_token || null;
  }, [supabase]);

  const api = useCallback(async (path: string, init?: RequestInit) => {
    const token = await getToken();
    if (!token) {
      throw new Error('Sessao expirada. Faca login novamente.');
    }

    const isFormData = typeof FormData !== 'undefined' && init?.body instanceof FormData;

    const response = await fetch(path, {
      ...init,
      headers: {
        ...(!isFormData ? { 'Content-Type': 'application/json' } : {}),
        Authorization: `Bearer ${token}`,
        ...(init?.headers || {}),
      },
      cache: 'no-store',
    });

    const json = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(json?.error || 'Erro na requisicao');
    }
    return json;
  }, [getToken]);

  const loadSupportData = useCallback(async (currentQueue: SupportQueue, preserveSelection = true) => {
    setQueueLoading(true);
    setError(null);

    try {
      const { data: userData } = await supabase.auth.getUser();
      setCurrentUserEmail(userData.user?.email?.toLowerCase() || null);

      const [ticketsRes, subjectsRes, glassUsersRes, teamRes, permissionsRes, meRes] = await Promise.all([
        api('/api/support/tickets?queue=all&limit=200'),
        api('/api/support/subjects'),
        api('/api/admin/glass-users'),
        api('/api/support/team'),
        api('/api/admin/permissions'),
        api('/api/admin/permissions/me'),
      ]);

      const loadedTickets: Ticket[] = ticketsRes.tickets || [];
      setTickets(loadedTickets);
      setSubjects(subjectsRes.subjects || []);
      const loadedGlassUsers: GlassUser[] = glassUsersRes?.users || [];
      setGlassUsers(loadedGlassUsers);
      const tenantMap = new Map<string, TenantOption>();
      for (const user of loadedGlassUsers) {
        const tenantId = String(user.vidracariaId || '').trim();
        if (!tenantId) continue;
        if (!tenantMap.has(tenantId)) {
          tenantMap.set(tenantId, {
            id: tenantId,
            nome: user.vidracariaNome || null,
            nomeFantasia: user.vidracariaNomeFantasia || null,
            slug: user.vidracariaSlug || '',
            ativa: user.vidracariaAtiva ?? null,
          });
        }
      }
      setTenants(Array.from(tenantMap.values()));
      setTeam(teamRes.members || []);
      setPermissionProfiles((permissionsRes.profiles || []).filter((profile: PermissionProfile) => profile.active));
      setPermissionCodes(new Set(Array.isArray(meRes.permissionCodes) ? meRes.permissionCodes : []));
      setUnrestrictedFallback(Boolean(meRes.unrestrictedFallback));

      setSelectedTicketId((prev) => {
        if (!preserveSelection) return null;
        if (!prev) return null;
        return loadedTickets.some((ticket) => ticket.id === prev) ? prev : null;
      });
    } catch (err: any) {
      setError(err?.message || 'Falha ao carregar suporte.');
    } finally {
      setQueueLoading(false);
      setLoading(false);
    }
  }, [api]);

  const loadMessages = useCallback(async (ticketId: string) => {
    setMessagesLoading(true);
    try {
      const response = await api(`/api/support/tickets/${ticketId}/messages`);
      setMessages(response.messages || []);
    } catch (err: any) {
      setError(err?.message || 'Falha ao carregar mensagens do ticket.');
      setMessages([]);
    } finally {
      setMessagesLoading(false);
    }
  }, [api]);

  useEffect(() => {
    loadSupportData(queue, false);
  }, [loadSupportData, queue]);

  useEffect(() => {
    if (selectedTicket) {
      setEditState({
        status: selectedTicket.status,
        priority: selectedTicket.priority,
        assignedToEmail: selectedTicket.assigned_to_email || '',
        dueAt: toInputDateTime(selectedTicket.due_at),
      });
      loadMessages(selectedTicket.id);
      markTicketSeen(selectedTicket.id, getTicketActivityAt(selectedTicket));
    } else {
      setMessages([]);
    }
  }, [selectedTicket, loadMessages]);

  const handleCreateTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingTicket(true);
    setError(null);
    setFeedback(null);

    try {
      const payload = new FormData();
      payload.append('tenantSlug', newTicket.tenantSlug);
      payload.append('tenantId', newTicket.tenantId || '');
      payload.append('tenantName', newTicket.tenantName || '');
      payload.append('requesterUserId', newTicket.requesterUserId || '');
      payload.append('requesterName', newTicket.requesterName || '');
      payload.append('requesterEmail', newTicket.requesterEmail || '');
      payload.append('title', newTicket.title);
      payload.append('description', newTicket.description);
      payload.append('subjectId', newTicket.subjectId || '');
      payload.append('priority', newTicket.priority);
      payload.append('dueAt', newTicket.dueAt || '');
      if (newTicketAttachment) {
        payload.append('attachment', newTicketAttachment);
      }

      await api('/api/support/tickets', {
        method: 'POST',
        body: payload,
      });

      setFeedback('Ticket criado com sucesso.');
      setShowNewTicket(false);
      setNewTicket({
        tenantSlug: '',
        tenantId: '',
        tenantName: '',
        requesterUserId: '',
        requesterName: '',
        requesterEmail: '',
        title: '',
        description: '',
        subjectId: '',
        priority: 'normal',
        dueAt: '',
      });
      setNewTicketAttachment(null);
      if (newTicketAttachmentInputRef.current) {
        newTicketAttachmentInputRef.current.value = '';
      }

      await loadSupportData(queue, false);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('support:tickets-updated'));
      }
    } catch (err: any) {
      setError(err?.message || 'Falha ao criar ticket.');
    } finally {
      setCreatingTicket(false);
    }
  };

  const handleCreateSubject = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingSubject(true);
    setError(null);
    setFeedback(null);

    try {
      const assigneeEmails = Array.from(new Set(
        (newSubject.assigneeEmails || [])
          .map((email) => String(email || '').trim().toLowerCase())
          .filter(Boolean)
      ));

      await api(editingSubjectId ? `/api/support/subjects/${editingSubjectId}` : '/api/support/subjects', {
        method: editingSubjectId ? 'PATCH' : 'POST',
        body: JSON.stringify({
          name: newSubject.name,
          description: newSubject.description || null,
          assigneeEmails,
          profileIds: newSubject.profileIds,
        }),
      });

      setFeedback(editingSubjectId ? 'Assunto atualizado com sucesso.' : 'Assunto criado com sucesso.');
      setNewSubject({ name: '', description: '', assigneeEmails: [], profileIds: [] });
      setEditingSubjectId(null);
      await loadSupportData(queue, true);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('support:tickets-updated'));
      }
    } catch (err: any) {
      setError(err?.message || `Falha ao ${editingSubjectId ? 'atualizar' : 'criar'} assunto.`);
    } finally {
      setCreatingSubject(false);
    }
  };

  const handleEditSubject = (subject: Subject) => {
    setEditingSubjectId(subject.id);
    setShowSubjectPanel(true);
    setNewSubject({
      name: subject.name,
      description: subject.description || '',
      assigneeEmails: subject.assigneeEmails || [],
      profileIds: subject.profileIds || [],
    });
  };

  const handleDeleteSubject = async (subject: Subject) => {
    const ok = window.confirm(`Excluir o assunto "${subject.name}"?`);
    if (!ok) return;

    setError(null);
    setFeedback(null);

    try {
      await api(`/api/support/subjects/${subject.id}`, { method: 'DELETE' });
      if (editingSubjectId === subject.id) {
        setEditingSubjectId(null);
        setNewSubject({ name: '', description: '', assigneeEmails: [], profileIds: [] });
      }
      setFeedback('Assunto excluido com sucesso.');
      await loadSupportData(queue, true);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('support:tickets-updated'));
      }
    } catch (err: any) {
      setError(err?.message || 'Falha ao excluir assunto.');
    }
  };

  const handleCancelSubjectEdit = () => {
    setEditingSubjectId(null);
    setNewSubject({ name: '', description: '', assigneeEmails: [], profileIds: [] });
  };

  const handleToggleSubject = async (subject: Subject) => {
    try {
      await api(`/api/support/subjects/${subject.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ active: !subject.active }),
      });
      await loadSupportData(queue, true);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('support:tickets-updated'));
      }
    } catch (err: any) {
      setError(err?.message || 'Falha ao atualizar assunto.');
    }
  };

  const handleDeleteTicket = async () => {
    if (!selectedTicket) return;
    const confirmed = window.confirm(`Excluir o ticket ${selectedTicket.protocol}? Esta acao nao pode ser desfeita.`);
    if (!confirmed) return;

    setDeletingTicket(true);
    setError(null);
    setFeedback(null);

    try {
      await api(`/api/support/tickets/${selectedTicket.id}`, { method: 'DELETE' });
      setFeedback('Ticket excluido com sucesso.');
      setSelectedTicketId(null);
      setMessages([]);
      await loadSupportData(queue, false);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('support:tickets-updated'));
      }
    } catch (err: any) {
      setError(err?.message || 'Falha ao excluir ticket.');
    } finally {
      setDeletingTicket(false);
    }
  };

  const handleConcludeTicket = async () => {
    if (!selectedTicket) return;
    const confirmed = window.confirm(`Concluir o ticket ${selectedTicket.protocol}?`);
    if (!confirmed) return;

    setConcludingTicket(true);
    setError(null);
    setFeedback(null);

    try {
      await api(`/api/support/tickets/${selectedTicket.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'resolved' }),
      });

      setFeedback('Ticket concluido com sucesso.');
      await loadSupportData(queue, true);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('support:tickets-updated'));
      }
    } catch (err: any) {
      setError(err?.message || 'Falha ao concluir ticket.');
    } finally {
      setConcludingTicket(false);
    }
  };

  const handleStartTenantInvestigation = async () => {
    if (!selectedTicket) return;

    setStartingInvestigation(true);
    setError(null);
    setFeedback(null);

    try {
      const result = await api(`/api/support/tickets/${selectedTicket.id}/investigation`, { method: 'POST' });
      const supportUrl = String(result?.investigation?.supportUrl || '');
      if (!supportUrl) throw new Error('O link de suporte nao foi emitido.');
      window.location.assign(supportUrl);
    } catch (err: any) {
      setError(err?.message || 'Falha ao iniciar investigacao do cliente.');
    } finally {
      setStartingInvestigation(false);
    }
  };

  const handleSendMessage = async () => {
    if (!selectedTicket || (!draftMessage.trim() && !draftAttachment)) return;

    setSendingMessage(true);
    setError(null);

    try {
      const payload = new FormData();
      payload.append('message', draftMessage);
      payload.append('origin', 'holding');
      payload.append('isInternal', 'false');

      if (draftAttachment) {
        payload.append('attachment', draftAttachment);
      }

      await api(`/api/support/tickets/${selectedTicket.id}/messages`, {
        method: 'POST',
        body: payload,
      });

      setDraftMessage('');
      setDraftAttachment(null);
      if (attachmentInputRef.current) {
        attachmentInputRef.current.value = '';
      }
      await loadMessages(selectedTicket.id);
      await loadSupportData(queue, true);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('support:tickets-updated'));
      }
    } catch (err: any) {
      setError(err?.message || 'Falha ao enviar mensagem.');
    } finally {
      setSendingMessage(false);
    }
  };

  const can = (resourceCode: string) => unrestrictedFallback || permissionCodes.has(resourceCode);

  if (loading) {
    return (
      <div className="h-[70vh] w-full flex items-center justify-center">
        <Loader2 className="animate-spin text-[#3b597b]" size={34} />
      </div>
    );
  }

  return (
    <div className="space-y-4 sm:space-y-6 pb-8 sm:pb-10 animate-in fade-in duration-500">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-lg sm:text-2xl font-bold text-slate-800 tracking-tight uppercase flex items-center gap-2">
            <LifeBuoy className="text-[#3b597b] shrink-0" size={22} />
            Suporte Holding
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5 sm:mt-1">Filas Novo, Meus, Atrasado e Concluido com operacao centralizada.</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="hidden sm:flex w-9 h-9 rounded-full border border-slate-200 bg-white overflow-hidden items-center justify-center text-[11px] font-bold text-slate-700">
            {currentUserTeamMember?.avatarUrl ? (
              <img src={currentUserTeamMember.avatarUrl} alt="Usuario logado" className="w-full h-full object-cover" />
            ) : (
              String(currentUserTeamMember?.name || currentUserEmail || 'U').slice(0, 2).toUpperCase()
            )}
          </div>
          {can('action.support.manage_subjects') && (
            <button
              onClick={() => setShowSubjectPanel((prev) => !prev)}
              className="px-3 py-2 text-xs font-bold uppercase tracking-wider rounded-lg border border-slate-200 text-slate-700 bg-white hover:bg-slate-50"
            >
              Assuntos
            </button>
          )}
          <button
            onClick={() => setShowNewTicket((prev) => !prev)}
            className="flex-1 sm:flex-none justify-center px-3 py-2 text-xs font-bold uppercase tracking-wider rounded-lg bg-[#3b597b] text-white hover:bg-[#2e4763]"
          >
            Novo Ticket
          </button>
          <button
            onClick={() => loadSupportData(queue, true)}
            className="p-2 rounded-lg border border-slate-200 bg-white text-slate-600 hover:text-slate-800"
            title="Atualizar"
          >
            <RefreshCcw size={16} className={queueLoading ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>

      {error && (
        <div className="px-4 py-3 rounded-xl border border-red-200 bg-red-50 text-red-700 text-sm font-semibold">
          {error}
        </div>
      )}

      {feedback && (
        <div className="px-4 py-3 rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-700 text-sm font-semibold">
          {feedback}
        </div>
      )}

      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1 sm:grid sm:grid-cols-3 xl:grid-cols-5 sm:gap-3 sm:overflow-visible sm:pb-0">
        {QUEUE_META.map((item) => {
          const Icon = item.icon;
          const active = queue === item.key;
          const count = counts[item.key as keyof QueueCounts] || 0;
          return (
            <button
              key={item.key}
              onClick={() => {
                setQueue(item.key);
                setSelectedTicketId('');
              }}
              className={`shrink-0 min-w-[132px] sm:min-w-0 rounded-xl border px-3.5 sm:px-4 py-2.5 sm:py-3 text-left transition-all ${
                active
                  ? 'bg-[#3b597b] border-[#3b597b] text-white shadow-sm'
                  : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 sm:gap-2 text-[11px] sm:text-xs font-bold uppercase tracking-wider">
                  <Icon size={14} />
                  {item.label}
                </div>
                <span className="text-base sm:text-lg font-black">{count}</span>
              </div>
            </button>
          );
        })}
      </div>

      {showNewTicket && (
        <form onSubmit={handleCreateTicket} className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
          <h2 className="text-sm font-bold uppercase tracking-wider text-slate-700">Abrir novo ticket</h2>
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
            <select
              value={newTicket.tenantSlug}
              onChange={(e) => {
                const slug = e.target.value;
                const selectedTenant = tenants.find((tenant) => tenant.slug === slug) || null;
                setNewTicket((prev) => ({
                  ...prev,
                  tenantSlug: slug,
                  tenantId: selectedTenant?.id || '',
                  tenantName: formatTenantLabel(selectedTenant),
                  requesterUserId: '',
                  requesterName: '',
                  requesterEmail: '',
                }));
              }}
              required
              className="h-10 px-3 rounded-lg border border-slate-200 bg-slate-50 text-sm"
            >
              <option value="">Selecione a vidraçaria</option>
              {tenants.map((tenant) => (
                <option key={tenant.id} value={tenant.slug}>
                  {formatTenantLabel(tenant)}{tenant.ativa === false ? ' (inativa)' : ''}
                </option>
              ))}
            </select>
            <select
              value={newTicket.requesterUserId}
              onChange={(e) => {
                const userId = e.target.value;
                const selectedUser = selectedTenantUsers.find((user) => user.userId === userId) || null;
                setNewTicket((prev) => ({
                  ...prev,
                  requesterUserId: userId,
                  requesterName: selectedUser?.nomeExibicao || selectedUser?.email || '',
                  requesterEmail: selectedUser?.email || '',
                }));
              }}
              disabled={!newTicket.tenantId}
              className="h-10 px-3 rounded-lg border border-slate-200 bg-slate-50 text-sm disabled:opacity-50"
            >
              <option value="">Selecione o usuário da vidraçaria</option>
              {selectedTenantUsers.map((user) => (
                <option key={user.userId} value={user.userId}>
                  {user.nomeExibicao ? `${user.nomeExibicao} (${user.email || 'sem e-mail'})` : user.email || user.userId}
                </option>
              ))}
            </select>
            <select
              value={newTicket.subjectId}
              onChange={(e) => setNewTicket((prev) => ({ ...prev, subjectId: e.target.value }))}
              className="h-10 px-3 rounded-lg border border-slate-200 bg-slate-50 text-sm"
            >
              <option value="">Assunto (opcional)</option>
              {visibleSubjects.filter((subject) => subject.active).map((subject) => (
                <option key={subject.id} value={subject.id}>{subject.name}</option>
              ))}
            </select>
            <input
              value={newTicket.title}
              onChange={(e) => setNewTicket((prev) => ({ ...prev, title: e.target.value }))}
              placeholder="Titulo"
              required
              className="h-10 px-3 rounded-lg border border-slate-200 bg-slate-50 text-sm lg:col-span-2"
            />
            <select
              value={newTicket.priority}
              onChange={(e) => setNewTicket((prev) => ({ ...prev, priority: e.target.value }))}
              className="h-10 px-3 rounded-lg border border-slate-200 bg-slate-50 text-sm"
            >
              <option value="low">Baixa</option>
              <option value="normal">Normal</option>
              <option value="high">Alta</option>
              <option value="urgent">Urgente</option>
            </select>
            <input
              value={newTicket.dueAt}
              onChange={(e) => setNewTicket((prev) => ({ ...prev, dueAt: e.target.value }))}
              type="datetime-local"
              className="h-10 px-3 rounded-lg border border-slate-200 bg-slate-50 text-sm"
            />
          </div>
          <textarea
            value={newTicket.description}
            onChange={(e) => setNewTicket((prev) => ({ ...prev, description: e.target.value }))}
            placeholder="Descreva o problema"
            required
            rows={4}
            className="w-full px-3 py-2.5 rounded-lg border border-slate-200 bg-slate-50 text-sm"
          />
          <div className="space-y-2">
            <input
              ref={newTicketAttachmentInputRef}
              type="file"
              accept="image/*,application/pdf,video/*"
              onChange={(e) => setNewTicketAttachment(e.target.files?.[0] || null)}
              className="block w-full text-xs text-slate-500 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:text-xs file:font-bold file:text-slate-700 hover:file:bg-slate-200"
            />
            <p className="text-[11px] text-slate-500">Anexo opcional: imagem, PDF ou video curto (maximo 25MB).</p>
            {newTicketAttachment && (
              <div className="text-xs text-slate-600 inline-flex items-center gap-2">
                <Paperclip size={12} />
                {newTicketAttachment.name}
              </div>
            )}
          </div>
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={creatingTicket}
              className="px-4 py-2 rounded-lg bg-[#3b597b] text-white text-sm font-bold hover:bg-[#2e4763] disabled:opacity-50"
            >
              {creatingTicket ? 'Criando...' : 'Criar Ticket'}
            </button>
          </div>
        </form>
      )}

      {showSubjectPanel && can('action.support.manage_subjects') && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-bold uppercase tracking-wider text-slate-700">Assuntos e responsaveis</h2>
            <button
              type="button"
              onClick={() => setShowInactiveSubjects((prev) => !prev)}
              className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-slate-200 bg-white text-slate-700 text-xs font-bold uppercase tracking-wider hover:bg-slate-50"
            >
              {showInactiveSubjects ? <EyeOff size={14} /> : <Eye size={14} />}
              {showInactiveSubjects ? 'Ocultar inativos' : `Mostrar inativos (${hiddenSubjectsCount})`}
            </button>
          </div>

          <form onSubmit={handleCreateSubject} className="grid grid-cols-1 xl:grid-cols-4 gap-2 items-start">
            <input
              value={newSubject.name}
              onChange={(e) => setNewSubject((prev) => ({ ...prev, name: e.target.value }))}
              placeholder="Nome do assunto"
              required
              className="px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 text-[12px]"
            />
            <input
              value={newSubject.description}
              onChange={(e) => setNewSubject((prev) => ({ ...prev, description: e.target.value }))}
              placeholder="Descricao"
              className="px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 text-[12px]"
            />
            <select
              multiple
              value={newSubject.profileIds}
              onChange={(e) => {
                const selected = Array.from(e.target.selectedOptions).map((option) => option.value);
                setNewSubject((prev) => {
                  const allowedBySelectedProfiles = new Set(
                    permissionProfiles
                      .filter((profile) => selected.includes(profile.id))
                      .flatMap((profile) => profile.userEmails || [])
                      .map((email) => String(email || '').trim().toLowerCase())
                      .filter(Boolean)
                  );

                  const nextAssignees = prev.assigneeEmails.filter((email) =>
                    selected.length === 0 || allowedBySelectedProfiles.has(String(email || '').trim().toLowerCase())
                  );
                  return { ...prev, profileIds: selected, assigneeEmails: nextAssignees };
                });
              }}
              className="px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 text-[12px] min-h-[72px]"
            >
              {permissionProfiles.map((profile) => (
                <option key={profile.id} value={profile.id}>{profile.name}</option>
              ))}
            </select>
            <select
              multiple
              value={newSubject.assigneeEmails}
              onChange={(e) => {
                const selected = Array.from(e.target.selectedOptions).map((option) => option.value);
                setNewSubject((prev) => ({ ...prev, assigneeEmails: selected }));
              }}
              className="px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 text-[12px] min-h-[72px]"
            >
              {availableSubjectUsers.map((member) => (
                <option key={member.email} value={member.email}>
                  {member.name ? `${member.name} (${member.email})` : member.email}
                </option>
              ))}
            </select>
            <div className="xl:col-span-2 text-[10px] text-slate-500 -mt-1">
              Perfil/Cargo: selecione um ou mais perfis para controlar o acesso ao assunto.
            </div>
            <div className="xl:col-span-2 text-[10px] text-slate-500 -mt-1">
              Usuarios: selecao multipla de responsaveis; pode ter varios usuarios no mesmo perfil.
            </div>
            <div className="xl:col-span-4 flex justify-end">
              {editingSubjectId && (
                <button
                  type="button"
                  onClick={handleCancelSubjectEdit}
                  className="px-4 py-2 rounded-lg bg-white border border-slate-200 text-slate-700 text-sm font-bold hover:bg-slate-50 mr-2"
                >
                  Cancelar
                </button>
              )}
              <button
                type="submit"
                disabled={creatingSubject}
                className="px-4 py-2 rounded-lg bg-slate-900 text-white text-sm font-bold hover:bg-black disabled:opacity-50"
              >
                {creatingSubject ? 'Salvando...' : editingSubjectId ? 'Salvar assunto' : 'Criar assunto'}
              </button>
            </div>
          </form>

          {team.length > 0 && (
            <p className="text-xs text-slate-500">
              Equipe detectada: {team.map((member) => member.email).join(', ')}
            </p>
          )}

          <div className="space-y-2">
            {visibleSubjects.map((subject) => (
              <div key={subject.id} className="p-3 border border-slate-200 rounded-xl flex items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-bold text-slate-800">{subject.name}</div>
                  <div className="text-xs text-slate-500">
                    {(subject.assigneeEmails || []).length > 0
                      ? subject.assigneeEmails
                          .map((email) => {
                            const normalizedEmail = String(email || '').trim().toLowerCase();
                            const name = teamMemberNameByEmail.get(normalizedEmail);
                            return name ? `${name} (${normalizedEmail})` : normalizedEmail;
                          })
                          .join(', ')
                      : 'Sem responsavel definido'}
                  </div>
                  <div className="text-xs text-slate-500 mt-1">
                    {(subject.profileIds || []).length > 0
                      ? `Perfis: ${permissionProfiles.filter((profile) => subject.profileIds.includes(profile.id)).map((profile) => profile.name).join(', ')}`
                      : 'Perfis: sem vinculo'}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleEditSubject(subject)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 text-[11px] font-bold hover:bg-slate-50"
                  >
                    <PencilLine size={12} />
                    Editar
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteSubject(subject)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-red-200 bg-red-50 text-red-700 text-[11px] font-bold hover:bg-red-100"
                  >
                    <Trash2 size={12} />
                    Excluir
                  </button>
                  <button
                    onClick={() => handleToggleSubject(subject)}
                    className={`px-3 py-1.5 rounded-full text-[11px] font-bold uppercase tracking-wider ${
                      subject.active
                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                        : 'bg-slate-100 text-slate-600 border border-slate-200'
                    }`}
                  >
                    {subject.active ? 'Ativo' : 'Inativo'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 sm:gap-5 xl:grid-cols-[minmax(0,0.45fr)_minmax(0,0.55fr)]">
        <div className={`bg-white border border-slate-200 rounded-2xl overflow-hidden ${selectedTicket ? 'hidden xl:block' : 'block'}`}>
          <div className="px-4 py-3 border-b border-slate-100 text-xs font-bold uppercase tracking-wider text-slate-500">
            Tickets da fila
          </div>

          <div className="max-h-[65dvh] xl:max-h-[70vh] overflow-y-auto divide-y divide-slate-100">
            {queueLoading ? (
              <div className="py-12 flex justify-center"><Loader2 className="animate-spin text-slate-400" /></div>
            ) : filteredTickets.length === 0 ? (
              <div className="py-12 text-center text-slate-400 text-sm">Nenhum ticket encontrado.</div>
            ) : (
              filteredTickets.map((ticket) => (
                <button
                  key={ticket.id}
                  onClick={() => setSelectedTicketId(ticket.id)}
                  className={`w-full text-left px-4 py-3 transition-colors border-b ${getTicketCardPriorityClass(ticket.priority)} ${
                    selectedTicketId === ticket.id ? 'ring-1 ring-inset ring-[#3b597b]' : ''
                  }`}
                >
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-[#3b597b]">{ticket.protocol}</span>
                    <span className="text-xs sm:text-[13px] text-black">{new Date(ticket.created_at).toLocaleDateString('pt-BR')}</span>
                  </div>
                  <div className="text-[15px] sm:text-[17px] font-semibold text-black mt-1 line-clamp-2 sm:line-clamp-1">{ticket.title}</div>
                  <div className="text-xs text-black mt-1 line-clamp-1">
                    {(ticket.tenant_name || ticket.tenant_slug)} • {ticket.subject?.name || 'Sem assunto'}
                  </div>
                  <div className="mt-2 flex items-center gap-1.5 sm:gap-2 flex-wrap">
                    <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[10px] font-bold uppercase">{formatTicketStatus(ticket.status)}</span>
                    <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 text-[10px] font-bold uppercase">{formatTicketPriority(ticket.priority)}</span>
                    {ticket.assigned_to_email && (
                      <span className="px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 text-[10px] font-bold truncate max-w-[200px]">{ticket.assigned_to_email}</span>
                    )}
                  </div>
                </button>
              ))
            )}
          </div>
        </div>

        <div className={`bg-white border border-slate-200 rounded-2xl overflow-hidden ${selectedTicket ? 'block' : 'hidden xl:block'}`}>
          {!selectedTicket ? (
            <div className="h-full min-h-[320px] flex items-center justify-center text-xs text-slate-400">
              Selecione um ticket para visualizar
            </div>
          ) : (
            <div className="flex flex-col h-full xl:max-h-[70vh]">
              <div className="px-3.5 sm:px-4 py-3 border-b border-slate-100 space-y-2.5">
                <button
                  type="button"
                  onClick={() => setSelectedTicketId('')}
                  className="inline-flex xl:hidden items-center gap-1 text-xs font-bold text-[#3b597b] hover:underline"
                >
                  ← Voltar para a fila
                </button>
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <div className="min-w-0">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-[#3b597b]">{selectedTicket.protocol}</div>
                    <div className="text-base sm:text-[17px] font-bold text-slate-800">{selectedTicket.title}</div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                    {can('action.support.investigate_tenant') && (
                      <button
                        onClick={handleStartTenantInvestigation}
                        disabled={startingInvestigation}
                        className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 sm:py-2 rounded-lg border border-blue-200 bg-blue-50 text-blue-700 text-[11px] sm:text-xs font-bold uppercase tracking-wider hover:bg-blue-100 disabled:opacity-50"
                        title="Abre uma sessao temporaria somente leitura para este cliente"
                      >
                        {startingInvestigation ? <Loader2 className="animate-spin" size={14} /> : <Monitor size={14} />}
                        {startingInvestigation ? 'Iniciando...' : 'Investigar'}
                      </button>
                    )}
                    {!['resolved', 'closed'].includes(selectedTicket.status) && (
                      <button
                        onClick={handleConcludeTicket}
                        disabled={concludingTicket}
                        className="px-2.5 sm:px-3 py-1.5 sm:py-2 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-700 text-[11px] sm:text-xs font-bold uppercase tracking-wider hover:bg-emerald-100 disabled:opacity-50"
                      >
                        {concludingTicket ? 'Concluindo...' : 'Concluir'}
                      </button>
                    )}
                    {can('action.support.delete_ticket') && (
                      <button
                        onClick={handleDeleteTicket}
                        disabled={deletingTicket}
                        className="px-2.5 sm:px-3 py-1.5 sm:py-2 rounded-lg border border-red-200 bg-red-50 text-red-700 text-[11px] sm:text-xs font-bold uppercase tracking-wider hover:bg-red-100 disabled:opacity-50"
                      >
                        {deletingTicket ? 'Excluindo...' : 'Excluir'}
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div className="px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-700">
                    {formatTicketStatus(editState.status)}
                  </div>

                  <div className="px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-700">
                    {formatTicketPriority(editState.priority)}
                  </div>

                  {can('action.support.assign') && (
                    <div className="px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-700">
                      {editState.assignedToEmail || 'Sem responsavel'}
                    </div>
                  )}

                  <div className="px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-700">
                    {selectedTicket.due_at ? formatDate(selectedTicket.due_at) : 'Sem prazo'}
                  </div>
                </div>

                <div className="text-xs text-slate-500">
                  Cliente: <span className="font-semibold text-slate-700">{selectedTicket.tenant_name || selectedTicket.tenant_slug}</span> • Criado em {formatDate(selectedTicket.created_at)}
                </div>
                <div className={`text-xs font-semibold ${getDeadlineTone(selectedTicket)}`}>
                  Prazo: {selectedTicket.due_at ? formatDate(selectedTicket.due_at) : 'Sem prazo'} • {formatRelativeDeadline(selectedTicket.due_at)}
                </div>
              </div>

              <div className="px-4 py-3 border-b border-slate-100 text-xs text-slate-600">
                <p className="whitespace-pre-wrap">{selectedTicket.description}</p>
              </div>

              <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3 bg-slate-50/60">
                {messagesLoading ? (
                  <div className="py-8 flex justify-center"><Loader2 className="animate-spin text-slate-400" /></div>
                ) : messages.length === 0 ? (
                  <div className="text-xs text-slate-400 text-center py-8">Sem mensagens ainda.</div>
                ) : (
                  <div className="space-y-2">
                    <p className="text-[11px] uppercase tracking-wider font-bold text-slate-500">Historico do ticket</p>
                    {messages.map((msg) => {
                      const rawText = String(msg.message || '').trim();
                      const showRawText = rawText.length > 0 && !/^Ato:\s*/i.test(rawText) && rawText !== 'Arquivo anexado';

                      return (
                        <div key={msg.id} className="max-w-full rounded-xl px-3 py-2 text-[15px] border border-slate-200 bg-white text-slate-700">
                          <div className="text-[11px] flex flex-col gap-1 md:flex-row md:items-center md:gap-2">
                            <div className="flex items-center gap-2 whitespace-nowrap">
                              <p><span className="font-bold text-slate-500">Data:</span> {formatDateOnly(msg.created_at)}</p>
                              <p><span className="font-bold text-slate-500">Hora:</span> {formatTimeOnly(msg.created_at)}</p>
                            </div>
                            <p className="md:min-w-[230px] md:max-w-[230px] truncate"><span className="font-bold text-slate-500">Enviado por:</span> {getHistoryActor(msg)}</p>
                            <p className="md:flex-1 truncate"><span className="font-bold text-slate-500">Ato:</span> {getHistoryAction(msg)}</p>
                          </div>

                          {showRawText && <div className="whitespace-pre-wrap mt-1 ml-[2px] text-[15px]">{rawText}</div>}

                          {msg.attachment_url && (
                            <div className="space-y-2 mt-1">
                              {String(msg.attachment_content_type || '').startsWith('image/') && (
                                <img
                                  src={msg.attachment_url}
                                  alt={msg.attachment_file_name || 'Anexo'}
                                  className="max-w-full rounded-lg border border-white/20 bg-white/10"
                                />
                              )}
                              {String(msg.attachment_content_type || '').startsWith('video/') && (
                                <video
                                  src={msg.attachment_url}
                                  controls
                                  className="max-w-full max-h-64 rounded-lg border border-white/20 bg-black/30"
                                />
                              )}
                              <a
                                href={msg.attachment_url}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-2 text-[11px] font-bold underline"
                              >
                                <Paperclip size={12} />
                                {msg.attachment_file_name || 'Abrir anexo'}
                              </a>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="p-3 border-t border-slate-100 bg-white">
                {can('action.support.reply') ? (
                  <div className="space-y-2">
                    <textarea
                      value={draftMessage}
                      onChange={(e) => setDraftMessage(e.target.value)}
                      rows={2}
                      placeholder="Responder ticket..."
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 text-sm"
                    />
                    <div className="flex items-center gap-2">
                      <input
                        ref={attachmentInputRef}
                        type="file"
                        accept="image/*,application/pdf,video/*"
                        onChange={(e) => setDraftAttachment(e.target.files?.[0] || null)}
                        className="block w-full text-xs text-slate-500 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:text-xs file:font-bold file:text-slate-700 hover:file:bg-slate-200"
                      />
                      <button
                        onClick={handleSendMessage}
                        disabled={sendingMessage || (!draftMessage.trim() && !draftAttachment)}
                        className="px-3 py-2 rounded-lg bg-[#3b597b] text-white hover:bg-[#2e4763] disabled:opacity-50 flex items-center gap-2"
                        title="Enviar mensagem"
                      >
                        {sendingMessage ? <Loader2 className="animate-spin" size={16} /> : <Send size={16} />}
                        Enviar
                      </button>
                    </div>
                    {draftAttachment && (
                      <div className="text-xs text-slate-500 flex items-center gap-2">
                        <Paperclip size={12} />
                        {draftAttachment.name}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="text-xs text-slate-400">Sem permissao para responder tickets.</div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
