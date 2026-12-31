"use client";

import { useState, useEffect, useMemo } from 'react';
import { 
  Users, 
  Search, 
  CheckCircle2, 
  AlertCircle, 
  RefreshCw,
  Building2,
  MessageCircle,
  Smartphone,
  TrendingUp,
  X,
  MessageSquare,
  ChevronDown,
  ChevronRight,
  Check,
  FileCheck,
  FileText,
  Loader2,
  Trash2,
  FileSpreadsheet,
  ArrowUp,
  ArrowDown,
  ArrowUpDown,
  Receipt
} from 'lucide-react';

import { supabaseGlass } from '@/lib/supabase-glass';
import { supabase } from '@/lib/supabase';
import { createSupabaseBrowser } from '@/lib/supabase-browser';
import { holdingAuthFetch } from '@/lib/holding-auth-fetch';
import OverageSettleModal from '@/components/OverageSettleModal';
import { computeGlassSubscription } from '@/lib/glass-pricing';
import GlassDueDateButton from '@/components/GlassDueDateButton';
import { glassSubscriptionLabel, subscriptionDaysUntilDue } from '@/lib/subscription-due-date';

// Tipagem baseada na tabela vidracarias do Glass
interface Vidracaria {
  id: string;
  nome: string;
  slug: string;
  email: string;
  plan: string;
  ativa: boolean;
  status_assinatura: string;
  vencimento_assinatura?: string;
  updated_at: string | null;
  created_at: string;
  phone?: string;
  modulos_ativos?: string[];
  limite_usuarios?: number;
  limite_mensagens_whatsapp?: number;
  limite_usuarios_whats?: number;
  patrocinador_id?: string;
  ciclo_pagamento?: 'monthly' | 'semiannual' | 'annual';
}

interface TenantPurgePreview {
  eligible: boolean;
  reason: string | null;
  registrosIdentificados?: number;
  contasAuthIdentificadas?: number;
  tabelas?: Record<string, number>;
}

interface Module {
  id: string;
  nome: string;
  ordem?: number;
  slug?: string;
  parent_slug?: string;
}

interface UsageTenantRow {
  vidracariaId: string;
  usage: {
    registeredUsers: number;
    activeUsers: number;
    whatsappUsers: number;
    sectors: number;
    messagesSent: number;
    marketingMessagesSent?: number;
    consultflexBasicSuccess: number;
    consultflexCompleteSuccess: number;
    consultflexSuccessTotal: number;
    consultflexFailed: number;
    consultflexUnknown: number;
    consultflexCountedRows: number;
  };
  limits: {
    users: number;
    whatsappUsers: number;
    messages: number;
    marketingMessages?: number;
  };
  status: {
    users: 'ok' | 'warning' | 'exceeded';
    whatsappUsers: 'ok' | 'warning' | 'exceeded';
    messages: 'ok' | 'warning' | 'exceeded';
    marketingMessages?: 'ok' | 'warning' | 'exceeded';
  };
  overage: {
    extraUsers: number;
    extraWhatsappUsers: number;
    extraMessages: number;
    extraMarketingMessages?: number;
    consultflexBasicSuccess: number;
    consultflexCompleteSuccess: number;
    values: {
      users: number;
      whatsappUsers: number;
      messages: number;
      marketingMessages?: number;
      consultflexBasic: number;
      consultflexComplete: number;
      consultflexTotal: number;
      accessAddons?: number;
      total: number;
    };
  };
}

interface UsageResponse {
  messagesPeriodStart: string;
  totals: {
    tenants: number;
    registeredUsers: number;
    activeUsers: number;
    whatsappUsers: number;
    sectors: number;
    messagesSent: number;
    marketingMessagesSent?: number;
    consultflexBasicSuccess: number;
    consultflexCompleteSuccess: number;
    consultflexSuccess: number;
    overageMonthly: number;
    usersExceeded: number;
    whatsappUsersExceeded: number;
    messagesExceeded: number;
  };
  tenants: UsageTenantRow[];
}

interface ClosingPreviewTenant {
  tenantId: string;
  tenantName: string;
  status: 'with_charge' | 'without_charge' | 'error';
  reason?: string;
  consultflex?: {
    basic?: number;
    complete?: number;
    failed?: number;
    unknown?: number;
    amountFinal?: number;
  };
  autentique?: { uso: number; franquia: number | null; excedentes: number; valor: number };
  extras?: {
    users?: number;
    whatsappUsers?: number;
    messages?: number;
  };
  values?: {
    users?: number;
    whatsappUsers?: number;
    messages?: number;
    marketingMessages?: number;
    autentique?: number;
    consultflexTotal?: number;
    total?: number;
  };
  existingRecordId?: string | null;
  error?: string;
}

interface ClosingPreviewReport {
  scanned: number;
  withCharge: number;
  withoutCharge: number;
  errors: number;
  projectedRevenueTotal: number;
  refMonth: string | null;
  dueDate: string | null;
  tenantBreakdown: ClosingPreviewTenant[];
}

interface GlassUserRow {
  userId: string;
  email: string | null;
  nomeExibicao: string;
  pessoaNome: string | null;
  perfilId: string | null;
  possuiPerfil: boolean;
  ativo: boolean;
  isMaster: boolean;
  createdAt: string | null;
  lastSignInAt: string | null;
  emailConfirmado: boolean | null;
  contaTecnica: boolean;
  authExiste: boolean;
  vidracariaId: string | null;
  vidracariaNome: string;
  vidracariaSlug: string | null;
  vidracariaAtiva: boolean | null;
  vidracariaExiste: boolean;
}

interface TenantInvoiceHistoryItem {
  id: string;
  createdAt: string;
  reference: string;
  type: string;
  description: string;
  status: string;
  value: number;
  paymentUrl: string | null;
  fiscalUrl: string | null;
  reportUrl: string | null;
  recordId?: string;
  settleable?: boolean;
}

const invoiceStatusBadge = (status: string) => {
  const normalized = String(status).toLowerCase();
  if (['paid', 'authorized'].includes(normalized)) return { label: 'PAGO', className: 'bg-emerald-100 text-emerald-700' };
  if (normalized === 'cancelled') return { label: 'ABONADO', className: 'bg-slate-100 text-slate-500' };
  return { label: 'PENDENTE', className: 'bg-amber-100 text-amber-700' };
};

interface OverageDetailItem {
  id: string;
  name: string;
  document: string;
  user: string;
  seller: string;
  orderNumber: string;
  value: number;
  source: string;
  type: string;
}

interface TenantReport {
  tenant: { id: string; nome: string; slug: string };
  period: { start: string; end: string };
  metrics: Record<string, number> & { auditedDeletesByTable?: Record<string, number> };
}

import { useRouter } from 'next/navigation';

type SortKey = 'nome' | 'status' | 'vencimento' | 'assinatura' | 'faturas';

export default function AssinaturasPage() {
  const router = useRouter();
  const authClient = useMemo(() => createSupabaseBrowser(), []);
  const [loading, setLoading] = useState(true);
  const [tenants, setTenants] = useState<Vidracaria[]>([]);
  const [canAdjustDueDate, setCanAdjustDueDate] = useState(false);
  const [dueDateNotice, setDueDateNotice] = useState('');
  const [dueDatePermissionError, setDueDatePermissionError] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [sponsorMap, setSponsorMap] = useState<Record<string, string>>({});
  const [sort, setSort] = useState<{ key: SortKey; dir: 'asc' | 'desc' } | null>(null);
  const [chargeTenant, setChargeTenant] = useState<Vidracaria | null>(null);
  const [chargeForm, setChargeForm] = useState({ value: '', description: '', dueDate: '', billingType: 'UNDEFINED' });
  const [chargeSaving, setChargeSaving] = useState(false);
  const [chargeError, setChargeError] = useState('');
  const [chargeResult, setChargeResult] = useState<{ invoiceUrl: string | null } | null>(null);
  
  // Configuração de Módulos e Limites
  const [modules, setModules] = useState<Module[]>([]);
  const [systemPlan, setSystemPlan] = useState<any>(null);
  const [selectedVidracaria, setSelectedVidracaria] = useState<Vidracaria | null>(null);
  const [modalModules, setModalModules] = useState<string[]>([]);
  const [modalUsers, setModalUsers] = useState<number>(0);
  const [modalWpp, setModalWpp] = useState<number>(0);
  const [modalWppUsers, setModalWppUsers] = useState<number>(0);
  const [saving, setSaving] = useState(false);
  const [expandedCards, setExpandedCards] = useState<Record<string, boolean>>({});
  const [usageLoading, setUsageLoading] = useState(false);
  const [usageError, setUsageError] = useState('');
  const [usageByTenant, setUsageByTenant] = useState<Record<string, UsageTenantRow>>({});
  const [usageTotals, setUsageTotals] = useState<UsageResponse['totals'] | null>(null);
  const [messagesPeriodStart, setMessagesPeriodStart] = useState('');
  const [usageRangeEnd, setUsageRangeEnd] = useState('');
  const [selectedUsage, setSelectedUsage] = useState<UsageTenantRow | null>(null);
  const [selectedUsageTenant, setSelectedUsageTenant] = useState<Vidracaria | null>(null);
  const [tenantToDelete, setTenantToDelete] = useState<Vidracaria | null>(null);
  const [deleteConfirmInput, setDeleteConfirmInput] = useState('');
  const [deleteTenantConfirmInput, setDeleteTenantConfirmInput] = useState('');
  const [deletePreview, setDeletePreview] = useState<TenantPurgePreview | null>(null);
  const [deletePreviewError, setDeletePreviewError] = useState('');
  const [isLoadingDeletePreview, setIsLoadingDeletePreview] = useState(false);
  const [isDeletingTenant, setIsDeletingTenant] = useState(false);
  const [showAuthCleanupModal, setShowAuthCleanupModal] = useState(false);
  const [orphanAuthUserId, setOrphanAuthUserId] = useState('');
  const [isCleaningAuthUser, setIsCleaningAuthUser] = useState(false);
  const [showGlassUsersModal, setShowGlassUsersModal] = useState(false);
  const [glassUsersLoading, setGlassUsersLoading] = useState(false);
  const [glassUsersError, setGlassUsersError] = useState('');
  const [glassUsers, setGlassUsers] = useState<GlassUserRow[]>([]);
  const [glassUsersSearch, setGlassUsersSearch] = useState('');
  const [glassUsersTenantFilter, setGlassUsersTenantFilter] = useState('all');
  const [glassUsersStatusFilter, setGlassUsersStatusFilter] = useState<'all' | 'active' | 'inactive' | 'no-profile' | 'tenant-inactive' | 'unverified'>('all');
  const [glassUsersSort, setGlassUsersSort] = useState<
    'last-access-desc' | 'last-access-asc' | 'name-asc' | 'tenant-asc' | 'created-asc' | 'created-desc'
  >('last-access-desc');
  const [showClosingPreviewModal, setShowClosingPreviewModal] = useState(false);
  const [closingPreviewLoading, setClosingPreviewLoading] = useState(false);
  const [closingPreviewError, setClosingPreviewError] = useState('');
  const [closingPreviewReport, setClosingPreviewReport] = useState<ClosingPreviewReport | null>(null);
  const [invoiceHistoryTenant, setInvoiceHistoryTenant] = useState<Vidracaria | null>(null);
  const [invoiceHistory, setInvoiceHistory] = useState<TenantInvoiceHistoryItem[]>([]);
  const [invoiceHistoryLoading, setInvoiceHistoryLoading] = useState(false);
  const [invoiceHistoryError, setInvoiceHistoryError] = useState('');
  const [overageDetailsInvoice, setOverageDetailsInvoice] = useState<TenantInvoiceHistoryItem | null>(null);
  const [settleInvoice, setSettleInvoice] = useState<TenantInvoiceHistoryItem | null>(null);
  const [overageDetails, setOverageDetails] = useState<OverageDetailItem[]>([]);
  const [overageDetailsLoading, setOverageDetailsLoading] = useState(false);
  const [overageDetailsError, setOverageDetailsError] = useState('');
  const [tenantReport, setTenantReport] = useState<TenantReport | null>(null);
  const [tenantReportLoading, setTenantReportLoading] = useState(false);
  const [tenantReportError, setTenantReportError] = useState('');
  const [tenantReportTenant, setTenantReportTenant] = useState<Vidracaria | null>(null);
  const [tenantReportStart, setTenantReportStart] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString().slice(0, 10));
  const [tenantReportEnd, setTenantReportEnd] = useState(() => new Date().toISOString().slice(0, 10));
  
  // Estado para Emissão de Nota
  const [isEmitModalOpen, setIsEmitModalOpen] = useState(false);
  const [vidracariaToEmit, setVidracariaToEmit] = useState<Vidracaria | null>(null);
  const [emitData, setEmitData] = useState({ valor: '', descricao: '' });
  const [emitReferencia, setEmitReferencia] = useState('');
  const [emitCompetencia, setEmitCompetencia] = useState('');
  const [isEmitting, setIsEmitting] = useState(false);

  const formatCurrency = (value: number) => {
    return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(value || 0));
  };

  const buildUsageRange = () => {
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);

    return {
      startIso: start.toISOString(),
      endIso: now.toISOString(),
    };
  };

  const getToneClasses = (status: 'ok' | 'warning' | 'exceeded') => {
    if (status === 'exceeded') return 'border-red-200 bg-red-50 text-red-700';
    if (status === 'warning') return 'border-amber-200 bg-amber-50 text-amber-700';
    return 'border-emerald-200 bg-emerald-50 text-emerald-700';
  };

  async function fetchUsageSummary() {
    setUsageLoading(true);
    setUsageError('');
    try {
      const range = buildUsageRange();
      const query = new URLSearchParams({
        startDate: range.startIso,
        endDate: range.endIso,
      });

      const response = await holdingAuthFetch(`/api/admin/subscription-usage?${query.toString()}`, { cache: 'no-store' });
      const payload = await response.json();

      if (!response.ok) {
        throw new Error(payload?.error || 'Falha ao carregar consumo de assinatura');
      }

      const mapped = (payload.tenants || []).reduce((acc: Record<string, UsageTenantRow>, item: UsageTenantRow) => {
        acc[item.vidracariaId] = item;
        return acc;
      }, {});

      setUsageByTenant(mapped);
      setUsageTotals(payload.totals || null);
      setMessagesPeriodStart(payload.messagesPeriodStart || '');
      setUsageRangeEnd(payload.rangeEnd || range.endIso);
      // Use the tenants returned by the API which includes all vidracaria fields
      setTenants(payload.tenants || []);
    } catch (err: any) {
      setUsageError(err?.message || 'Falha ao carregar consumo de assinatura');
    } finally {
      setUsageLoading(false);
    }
  }

  async function fetchData() {
    setLoading(true);
    try {
      try {
        const response = await holdingAuthFetch('/api/admin/tenant-due-date');
        const permission = await response.json();
        if (!response.ok || typeof permission.canEdit !== 'boolean') throw new Error(permission.error || 'Permissão de vencimento não confirmada.');
        setCanAdjustDueDate(permission.canEdit);
        setDueDatePermissionError('');
      } catch (error) {
        setCanAdjustDueDate(false);
        setDueDatePermissionError(error instanceof Error ? error.message : 'Não foi possível verificar a permissão de vencimento.');
      }
      // Tenants are now fetched via fetchUsageSummary() to bypass RLS

      const { data: mData } = await supabaseGlass
        .from('modules')
        .select('*')
        .order('ordem');
      setModules(mData || []);

      const { data: pData } = await supabase
        .from('system_plans')
        .select('*')
        .eq('sistema', '791glass')
        .single();
      if (pData) setSystemPlan(pData);

      const { data: sData } = await authClient
        .from('patrocinadores')
        .select('id, nome');

      const { data: vDataHold } = await authClient
        .from('vouchers')
        .select('patrocinador_id, usado_por_vidracaria_id')
        .not('usado_por_vidracaria_id', 'is', null);

      const map: Record<string, string> = {};
      vDataHold?.forEach(v => {
        const sponsor = sData?.find(s => s.id === v.patrocinador_id);
        if (sponsor) map[v.usado_por_vidracaria_id] = sponsor.nome;
      });
      setSponsorMap(map);

      await fetchUsageSummary();
    } catch (err: any) {
      console.error('Erro ao buscar dados:', err.message);
    } finally {
      setLoading(false);
    }
  }

  async function fetchGlassUsers() {
    setGlassUsersLoading(true);
    setGlassUsersError('');

    try {
      let accessToken = '';

      const { data: sessionData } = await authClient.auth.getSession();
      accessToken = sessionData.session?.access_token || '';

      if (!accessToken) {
        const { data: refreshed } = await authClient.auth.refreshSession();
        accessToken = refreshed.session?.access_token || '';
      }

      if (!accessToken) {
        throw new Error('Sessao nao encontrada. Faca login novamente.');
      }

      const response = await fetch('/api/admin/glass-users?includeTechnical=true', {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
        cache: 'no-store',
      });

      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload?.error || 'Falha ao carregar usuarios do Glass.');
      }

      setGlassUsers(payload.users || []);
    } catch (err: any) {
      setGlassUsersError(err?.message || 'Falha ao carregar usuarios do Glass.');
    } finally {
      setGlassUsersLoading(false);
    }
  }

  async function fetchClosingPreview() {
    setClosingPreviewLoading(true);
    setClosingPreviewError('');
    try {
      let accessToken = '';

      const { data: sessionData } = await authClient.auth.getSession();
      accessToken = sessionData.session?.access_token || '';

      if (!accessToken) {
        const { data: refreshed } = await authClient.auth.refreshSession();
        accessToken = refreshed.session?.access_token || '';
      }

      if (!accessToken) {
        throw new Error('Sessao nao encontrada. Faca login novamente.');
      }

      const response = await fetch('/api/admin/closing-preview', {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
        cache: 'no-store',
      });

      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload?.error || 'Falha ao carregar previa de fechamento.');
      }

      setClosingPreviewReport(payload?.report || null);
    } catch (err: any) {
      setClosingPreviewError(err?.message || 'Falha ao carregar previa de fechamento.');
      setClosingPreviewReport(null);
    } finally {
      setClosingPreviewLoading(false);
    }
  }

  async function openInvoiceHistory(tenant: Vidracaria) {
    setInvoiceHistoryTenant(tenant);
    setInvoiceHistory([]);
    setInvoiceHistoryError('');
    setInvoiceHistoryLoading(true);
    try {
      const { data: sessionData } = await authClient.auth.getSession();
      const token = sessionData.session?.access_token;
      if (!token) throw new Error('Sessão não encontrada. Faça login novamente.');
      const response = await fetch(`/api/admin/tenant-invoices?tenantId=${encodeURIComponent(tenant.id)}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload?.error || 'Falha ao carregar histórico de faturas.');
      setInvoiceHistory(Array.isArray(payload?.invoices) ? payload.invoices : []);
    } catch (error: any) {
      setInvoiceHistoryError(error?.message || 'Falha ao carregar histórico de faturas.');
    } finally {
      setInvoiceHistoryLoading(false);
    }
  }

  async function generateTenantReport() {
    if (!tenantReportTenant) return;
    setTenantReportLoading(true);
    setTenantReportError('');
    try {
      const { data } = await authClient.auth.getSession();
      const token = data.session?.access_token;
      if (!token) throw new Error('Sessao nao encontrada.');
      const query = new URLSearchParams({ tenantId: tenantReportTenant.id, start: tenantReportStart, end: tenantReportEnd });
      const response = await fetch(`/api/admin/tenant-report?${query.toString()}`, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload?.error || 'Falha ao gerar relatorio.');
      setTenantReport(payload);
    } catch (error: unknown) {
      setTenantReportError(error instanceof Error ? error.message : 'Falha ao gerar relatorio.');
      setTenantReport(null);
    } finally {
      setTenantReportLoading(false);
    }
  }

  async function downloadConsultflexReport(reportUrl: string, reference: string) {
    try {
      const { data: sessionData } = await authClient.auth.getSession();
      const token = sessionData.session?.access_token;
      if (!token) throw new Error('Sessão não encontrada.');
      const response = await fetch(reportUrl, { headers: { Authorization: `Bearer ${token}` } });
      if (!response.ok) {
        const errorBody = await response.text();
        let errorMessage = 'Não foi possível gerar o demonstrativo.';
        try {
          errorMessage = JSON.parse(errorBody)?.error || errorMessage;
        } catch {
          if (errorBody.trim()) errorMessage = errorBody.slice(0, 300);
        }
        throw new Error(errorMessage);
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `consultflex-${reference}.pdf`;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (error: any) {
      alert(error?.message || 'Não foi possível baixar o demonstrativo.');
    }
  }

  async function openOverageDetails(invoice: TenantInvoiceHistoryItem) {
    setOverageDetailsInvoice(invoice);
    setOverageDetails([]);
    setOverageDetailsError('');
    setOverageDetailsLoading(true);
    try {
      if (!invoice.reportUrl) throw new Error('Demonstrativo não disponível para esta fatura.');
      const { data: sessionData } = await authClient.auth.getSession();
      const token = sessionData.session?.access_token;
      if (!token) throw new Error('Sessão não encontrada. Faça login novamente.');
      const response = await fetch(`${invoice.reportUrl}${invoice.reportUrl.includes('?') ? '&' : '?'}format=json`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload?.error || 'Falha ao carregar os detalhes do excedente.');
      setOverageDetails(Array.isArray(payload?.items) ? payload.items : []);
    } catch (error: any) {
      setOverageDetailsError(error?.message || 'Falha ao carregar os detalhes do excedente.');
    } finally {
      setOverageDetailsLoading(false);
    }
  }

  useEffect(() => {
    fetchData();
  }, []);

  useEffect(() => {
    if (!tenantToDelete) return;

    let cancelled = false;
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 35_000);

    const loadPreview = async () => {
      try {
        const query = new URLSearchParams({ vidracariaId: tenantToDelete.id });
        const response = await holdingAuthFetch(`/api/admin/vidracarias/purge?${query.toString()}`, {
          signal: controller.signal,
        });
        const payload = await response.json();
        if (!response.ok) throw new Error(payload?.error || payload?.reason || 'Falha ao verificar a elegibilidade do tenant.');
        if (!cancelled) setDeletePreview(payload as TenantPurgePreview);
      } catch (error: unknown) {
        if (!cancelled) {
          const isAbort = error instanceof DOMException && error.name === 'AbortError';
          setDeletePreviewError(
            isAbort
              ? 'Tempo limite excedido ao verificar o tenant (consulta ao Asaas/banco demorou demais). Tente novamente.'
              : error instanceof Error
                ? error.message
                : 'Falha ao verificar a elegibilidade do tenant.'
          );
        }
      } finally {
        window.clearTimeout(timeoutId);
        if (!cancelled) setIsLoadingDeletePreview(false);
      }
    };

    void loadPreview();
    return () => {
      cancelled = true;
      window.clearTimeout(timeoutId);
      controller.abort();
    };
  }, [tenantToDelete]);

  const getStatusBadge = (tenant: Vidracaria) => {
    const label = glassSubscriptionLabel(tenant);
    if (label === 'BLOQUEADA') {
      return <span className="bg-slate-100 text-slate-700 text-[10px] px-2 py-1 rounded-full flex items-center gap-1 uppercase tracking-wide"><AlertCircle size={10} /> BLOQUEADA</span>;
    }
    if (label === 'ATRASADA') {
      return <span className="bg-amber-100 text-amber-700 text-[10px] px-2 py-1 rounded-full flex items-center gap-1 uppercase tracking-wide"><AlertCircle size={10} /> ATRASADA</span>;
    }
    if (label === 'INATIVA') {
      return <span className="bg-red-100 text-red-700 text-[10px] px-2 py-1 rounded-full flex items-center gap-1 uppercase tracking-wide"><AlertCircle size={10} /> INATIVA</span>;
    }
    return <span className="bg-emerald-100 text-emerald-700 text-[10px] px-2 py-1 rounded-full flex items-center gap-1 uppercase tracking-wide"><CheckCircle2 size={10} /> ATIVA</span>;
  };

  const openModal = (vid: Vidracaria) => {
    setSelectedVidracaria(vid);
    setModalModules(vid.modulos_ativos || []);
    
    const defaultUsers = systemPlan?.system_limits?.usersIncluded ? Number(systemPlan.system_limits.usersIncluded) : 5;
    const defaultWpp = systemPlan?.system_limits?.wppMessages ? Number(systemPlan.system_limits.wppMessages) : 1000;
    const defaultWppUsers = systemPlan?.system_limits?.wppDevices ? Number(systemPlan.system_limits.wppDevices) : 1;
    
    setModalUsers(vid.limite_usuarios ?? defaultUsers);
    setModalWpp(vid.limite_mensagens_whatsapp ?? defaultWpp);
    setModalWppUsers(vid.limite_usuarios_whats ?? defaultWppUsers);
  };

  const handleSaveModal = async () => {
    if (!selectedVidracaria) return;
    setSaving(true);

    try {
      const { error } = await supabaseGlass
        .from('vidracarias')
        .update({
          modulos_ativos: modalModules,
          limite_usuarios: modalUsers,
          limite_mensagens_whatsapp: modalWpp,
          limite_usuarios_whats: modalWppUsers
        })
        .eq('id', selectedVidracaria.id);

      if (error) throw error;

      setTenants(prev => prev.map(v => 
        v.id === selectedVidracaria.id 
          ? { ...v, modulos_ativos: modalModules, limite_usuarios: modalUsers, limite_mensagens_whatsapp: modalWpp, limite_usuarios_whats: modalWppUsers }
          : v
      ));

      setSelectedVidracaria(null);
    } catch (err: any) {
      console.error(err);
      alert('Erro ao salvar: ' + err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleEmitInvoice = async () => {
    if (!vidracariaToEmit || !emitData.valor) return;
    setIsEmitting(true);
    try {
      const res = await holdingAuthFetch('/api/notas-fiscais/emitir', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          vidracaria_id: vidracariaToEmit.id,
          valor: parseFloat(emitData.valor),
          descricao: emitData.descricao,
          competencia: emitCompetencia,
          referencia: emitReferencia,
        })
      });

      const result = await res.json();
      console.log('[NFSe] Resultado:', result);

      if (result.success) {
        alert('Nota Fiscal emitida com sucesso! ✅');
        setIsEmitModalOpen(false);
      } else {
        throw new Error(result.error || result.message || 'Erro desconhecido na emissão');
      }
    } catch (err: any) {
      alert('Erro na emissão: ' + err.message);
    } finally {
      setIsEmitting(false);
    }
  };

  const REQUIRED_DELETE_CONFIRMATION = 'EXCLUIR VIDRACARIA DEFINITIVAMENTE';

  const handleDeleteTenant = async () => {
    if (
      !tenantToDelete
      || !deletePreview?.eligible
      || !Number.isSafeInteger(deletePreview.registrosIdentificados)
      || !Number.isSafeInteger(deletePreview.contasAuthIdentificadas)
      || deleteConfirmInput.trim().toUpperCase() !== REQUIRED_DELETE_CONFIRMATION
      || deleteTenantConfirmInput.trim().toLowerCase() !== tenantToDelete.id.toLowerCase()
    ) {
      alert('Confirme a frase e o ID exato do tenant após conferir a prévia.');
      return;
    }

    setIsDeletingTenant(true);
    try {
      const response = await holdingAuthFetch('/api/admin/vidracarias/purge', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          vidracariaId: tenantToDelete.id,
          confirmacao: deleteConfirmInput.trim(),
          confirmacaoTenant: deleteTenantConfirmInput.trim(),
          confirmacaoRegistros: deletePreview.registrosIdentificados,
          confirmacaoContasAuth: deletePreview.contasAuthIdentificadas,
        }),
      });

      const payload = await response.json();
      if (!response.ok) {
        if (payload?.excluidaDefinitivamente) {
          setTenantToDelete(null);
          setDeleteConfirmInput('');
          setDeleteTenantConfirmInput('');
          setDeletePreview(null);
          setDeletePreviewError('');
          setIsLoadingDeletePreview(false);
          await fetchData();
        }
        throw new Error(payload?.error || 'Falha ao excluir definitivamente a vidracaria.');
      }

      alert(`Vidracaria excluida definitivamente com sucesso. ${Number(payload?.contasAuthRemovidas || 0)} conta(s) Auth vinculada(s) exclusivamente a ela foram removidas.`);
      setTenantToDelete(null);
      setDeleteConfirmInput('');
      setDeleteTenantConfirmInput('');
      setDeletePreview(null);
      setDeletePreviewError('');
      setIsLoadingDeletePreview(false);
      await fetchData();
    } catch (err: any) {
      alert(err?.message || 'Erro ao excluir vidracaria.');
    } finally {
      setIsDeletingTenant(false);
    }
  };

  const handleCleanupAuthUser = async (userIdArg?: string, technical = false) => {
    const normalizedUserId = String(userIdArg || orphanAuthUserId).trim();
    if (!normalizedUserId) {
      alert('Informe o userId do usuario que deve ser removido do Auth.');
      return;
    }

    const technicalWarning = technical ? '\n\nEsta é uma conta técnica de suporte/chat. Sua exclusão pode interromper essas funcionalidades.' : '';
    if (!window.confirm(`Confirma remover permanentemente do Auth o usuario ${normalizedUserId}?${technicalWarning}`)) {
      return;
    }

    setIsCleaningAuthUser(true);
    try {
      let accessToken = '';

      const { data: sessionData } = await authClient.auth.getSession();
      accessToken = sessionData.session?.access_token || '';

      if (!accessToken) {
        const { data: refreshed } = await authClient.auth.refreshSession();
        accessToken = refreshed.session?.access_token || '';
      }

      if (!accessToken) {
        throw new Error('Sessao nao encontrada. Faca login novamente.');
      }

      const response = await fetch(`/api/admin/auth-users/${encodeURIComponent(normalizedUserId)}${technical ? '?confirmTechnical=true' : ''}`, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      });

      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload?.error || 'Falha ao excluir usuario no Auth.');
      }

      alert('Usuario removido do Auth com sucesso.');
      setOrphanAuthUserId('');
      setShowAuthCleanupModal(false);
    } catch (err: any) {
      alert(err?.message || 'Erro ao excluir usuario do Auth.');
    } finally {
      setIsCleaningAuthUser(false);
    }
  };

  const toggleModule = (mod: Module) => {
    setModalModules(prev => {
      const isSelected = prev.includes(mod.id) || !!(mod.slug && prev.includes(mod.slug));
      let newSelection = [...prev];

      if (isSelected) {
        newSelection = newSelection.filter(val => val !== mod.id && val !== mod.slug);
        if (!mod.parent_slug) {
          const children = modules.filter(m => m.parent_slug === mod.slug);
          children.forEach(c => {
            newSelection = newSelection.filter(val => val !== c.id && val !== c.slug);
          });
        }
      } else {
        if (mod.slug) newSelection.push(mod.slug);
        if (!mod.parent_slug) {
          const children = modules.filter(m => m.parent_slug === mod.slug);
          children.forEach(c => {
            if (c.slug && !newSelection.includes(c.slug)) {
              newSelection.push(c.slug);
            }
          });
        } else {
          const parent = modules.find(m => m.slug === mod.parent_slug);
          if (parent && parent.slug && !newSelection.includes(parent.slug)) {
            newSelection.push(parent.slug);
          }
        }
      }
      return newSelection;
    });
  };

  const filteredTenants = tenants.filter(v => 
    (v.nome || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
    (v.email || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
    (v.slug || '').toLowerCase().includes(searchTerm.toLowerCase())
  );

  const daysUntilDue = (tenant: Vidracaria) => {
    return subscriptionDaysUntilDue(tenant.vencimento_assinatura);
  };

  const statusLabelOf = (tenant: Vidracaria) => glassSubscriptionLabel(tenant);

  const subscriptionValueOf = (tenant: Vidracaria) => computeGlassSubscription({
    tenant,
    plan: systemPlan,
    modules,
    sponsored: Boolean(sponsorMap[tenant.id]),
  }).total;

  const extrasValueOf = (tenant: Vidracaria) => Number(usageByTenant[tenant.id]?.overage.values.total || 0);

  const sortedTenants = (() => {
    if (!sort) {
      return [...filteredTenants].sort((a, b) => {
        const createdAtDifference = new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
        return Number.isNaN(createdAtDifference)
          ? (a.nome || '').localeCompare(b.nome || '', 'pt-BR')
          : createdAtDifference || (a.nome || '').localeCompare(b.nome || '', 'pt-BR');
      });
    }
    const valueOf = (tenant: Vidracaria): string | number => {
      switch (sort.key) {
        case 'nome': return (tenant.nome || '').toLocaleLowerCase('pt-BR');
        case 'status': return statusLabelOf(tenant);
        case 'vencimento': return daysUntilDue(tenant) ?? Number.POSITIVE_INFINITY;
        case 'assinatura': return subscriptionValueOf(tenant);
        case 'faturas': return extrasValueOf(tenant);
      }
    };
    const factor = sort.dir === 'asc' ? 1 : -1;
    return [...filteredTenants].sort((a, b) => {
      const va = valueOf(a);
      const vb = valueOf(b);
      const cmp = typeof va === 'number' && typeof vb === 'number' ? va - vb : String(va).localeCompare(String(vb), 'pt-BR');
      return cmp * factor;
    });
  })();

  const toggleSort = (key: SortKey) => {
    setSort((current) => {
      if (!current || current.key !== key) return { key, dir: 'asc' };
      if (current.dir === 'asc') return { key, dir: 'desc' };
      return null;
    });
  };

  const renderSortHeader = ({ label, sortKey, align = 'left', title }: { label: string; sortKey: SortKey; align?: 'left' | 'center'; title?: string }) => {
    const active = sort?.key === sortKey;
    const Icon = !active ? ArrowUpDown : sort.dir === 'asc' ? ArrowUp : ArrowDown;
    return (
      <th className={`px-4 py-2 text-[10px] uppercase tracking-widest whitespace-nowrap ${align === 'center' ? 'text-center' : ''}`} title={title} aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
        <button type="button" onClick={() => toggleSort(sortKey)} className={`inline-flex items-center gap-1 uppercase tracking-widest hover:text-[#3b597b] ${active ? 'text-[#3b597b]' : ''}`}>
          {label}
          <Icon size={11} className={active ? '' : 'opacity-40'} />
        </button>
      </th>
    );
  };

  const openChargeModal = (tenant: Vidracaria) => {
    const due = new Date(Date.now() - 3 * 60 * 60 * 1000 + 3 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    setChargeTenant(tenant);
    setChargeForm({ value: '', description: '', dueDate: due, billingType: 'UNDEFINED' });
    setChargeError('');
    setChargeResult(null);
  };

  const submitCharge = async () => {
    if (!chargeTenant || chargeSaving) return;
    setChargeSaving(true);
    setChargeError('');
    try {
      const res = await holdingAuthFetch(`/api/admin/tenant-panel/${chargeTenant.id}/charge`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          value: Number(String(chargeForm.value).replace(/\./g, '').replace(',', '.')),
          description: chargeForm.description,
          dueDate: chargeForm.dueDate,
          billingType: chargeForm.billingType,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json?.error || 'Falha ao emitir a cobrança.');
      setChargeResult({ invoiceUrl: json.invoiceUrl || null });
    } catch (err) {
      setChargeError(err instanceof Error ? err.message : 'Falha ao emitir a cobrança.');
    } finally {
      setChargeSaving(false);
    }
  };

  const glassUsersTenantOptions = useMemo(() => {
    const unique = new Map<string, string>();
    glassUsers.forEach((user) => {
      const key = user.vidracariaId || 'sem-vidracaria';
      const label = user.vidracariaNome || 'Sem vidracaria';
      if (!unique.has(key)) unique.set(key, label);
    });

    return Array.from(unique.entries())
      .map(([value, label]) => ({ value, label }))
      .sort((a, b) => a.label.localeCompare(b.label, 'pt-BR'));
  }, [glassUsers]);

  const filteredGlassUsers = glassUsers.filter((user) => {
    const term = glassUsersSearch.trim().toLowerCase();
    const matchesTerm = !term || [
      user.nomeExibicao,
      user.pessoaNome || '',
      user.email || '',
      user.vidracariaNome || '',
      user.vidracariaSlug || '',
      user.userId,
      user.perfilId || '',
    ].some((value) => String(value || '').toLowerCase().includes(term));

    const tenantKey = user.vidracariaId || 'sem-vidracaria';
    const matchesTenant = glassUsersTenantFilter === 'all' || tenantKey === glassUsersTenantFilter;

    const isTenantInactive = user.vidracariaAtiva === false || !user.vidracariaExiste;
    const matchesStatus = glassUsersStatusFilter === 'all'
      || (glassUsersStatusFilter === 'active' && user.ativo)
      || (glassUsersStatusFilter === 'inactive' && user.possuiPerfil && !user.ativo)
      || (glassUsersStatusFilter === 'no-profile' && !user.possuiPerfil)
      || (glassUsersStatusFilter === 'tenant-inactive' && isTenantInactive)
      || (glassUsersStatusFilter === 'unverified' && user.emailConfirmado === false);

    return matchesTerm && matchesTenant && matchesStatus;
  }).sort((left, right) => {
    if (glassUsersSort === 'name-asc') {
      return String(left.nomeExibicao || '').localeCompare(String(right.nomeExibicao || ''), 'pt-BR');
    }

    if (glassUsersSort === 'tenant-asc') {
      return String(left.vidracariaNome || '').localeCompare(String(right.vidracariaNome || ''), 'pt-BR');
    }

    if (glassUsersSort === 'created-asc' || glassUsersSort === 'created-desc') {
      const leftCreatedAt = left.createdAt ? new Date(left.createdAt).getTime() : 0;
      const rightCreatedAt = right.createdAt ? new Date(right.createdAt).getTime() : 0;
      return glassUsersSort === 'created-asc'
        ? leftCreatedAt - rightCreatedAt
        : rightCreatedAt - leftCreatedAt;
    }

    const leftTime = left.lastSignInAt ? new Date(left.lastSignInAt).getTime() : 0;
    const rightTime = right.lastSignInAt ? new Date(right.lastSignInAt).getTime() : 0;

    if (glassUsersSort === 'last-access-asc') {
      return leftTime - rightTime;
    }

    return rightTime - leftTime;
  });

  return (
    <div className="space-y-4 sm:space-y-6 animate-in fade-in duration-500 pb-8 sm:pb-12">
      
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 sm:gap-4">
        <div className="min-w-0">
          <h1 className="text-lg sm:text-2xl font-bold text-slate-800 tracking-tight uppercase flex items-center gap-2">
            <Users className="text-[#3b597b] shrink-0" size={22} />
            <span className="truncate">Assinaturas (Glass)</span>
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5 sm:mt-1">
            Monitoramento centralizado de todas as vidraçarias cadastradas no SaaS.
          </p>
        </div>
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1 md:flex-wrap md:justify-end md:overflow-visible md:pb-0">
          <button
            onClick={async () => {
              setShowClosingPreviewModal(true);
              await fetchClosingPreview();
            }}
            className="shrink-0 bg-white border border-emerald-200 text-emerald-700 px-3 sm:px-4 py-2 rounded-lg text-xs sm:text-sm font-bold flex items-center gap-1.5 sm:gap-2 hover:bg-emerald-50 transition-all"
          >
            <TrendingUp size={15} /> Previa de Fechamento
          </button>
          <button
            type="button"
            onClick={() => router.push('/assinaturas/relatorio-consumo')}
            className="shrink-0 bg-white border border-blue-200 text-blue-700 px-3 sm:px-4 py-2 rounded-lg text-xs sm:text-sm font-bold flex items-center gap-1.5 sm:gap-2 hover:bg-blue-50 transition-all"
          >
            <FileSpreadsheet size={15} /> Relatório de Consumo
          </button>
          <button type="button" onClick={() => router.push('/assinaturas/consumo-ia')} className="shrink-0 bg-white border border-blue-200 text-blue-700 px-3 sm:px-4 py-2 rounded-lg text-xs sm:text-sm font-bold hover:bg-blue-50">
            Consumo de IA
          </button>
          <button
            onClick={async () => {
              setShowGlassUsersModal(true);
              if (glassUsers.length === 0) {
                await fetchGlassUsers();
              }
            }}
            className="shrink-0 bg-white border border-blue-200 text-blue-700 px-3 sm:px-4 py-2 rounded-lg text-xs sm:text-sm font-bold flex items-center gap-1.5 sm:gap-2 hover:bg-blue-50 transition-all"
          >
            <Users size={15} /> Usuarios do Glass
          </button>
          <button
            onClick={() => {
              setShowAuthCleanupModal(true);
              setOrphanAuthUserId('');
            }}
            className="shrink-0 bg-white border border-amber-200 text-amber-700 px-3 sm:px-4 py-2 rounded-lg text-xs sm:text-sm font-bold flex items-center gap-1.5 sm:gap-2 hover:bg-amber-50 transition-all"
          >
            <Trash2 size={15} /> Remover Auth
          </button>
          <button 
            onClick={() => fetchData()}
            className="shrink-0 bg-white border border-slate-200 text-slate-600 px-3 sm:px-4 py-2 rounded-lg text-xs sm:text-sm font-bold flex items-center gap-1.5 sm:gap-2 hover:bg-slate-50 transition-all"
          >
            <RefreshCw size={15} className={loading || usageLoading ? 'animate-spin' : ''} /> Sincronizar
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-7 gap-2.5 sm:gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-3 sm:p-4 shadow-sm">
          <p className="text-[10px] font-black uppercase tracking-[0.14em] text-slate-400">Clientes</p>
          <p className="mt-1.5 sm:mt-2 text-xl sm:text-2xl font-black text-slate-800">{usageTotals?.tenants ?? tenants.length}</p>
          <p className="text-[10px] sm:text-[11px] text-slate-500 font-medium">Base de vidraçarias</p>
        </div>
        <div className="bg-white border border-red-200 rounded-xl p-3 sm:p-4 shadow-sm">
          <p className="text-[10px] font-black uppercase tracking-[0.14em] text-red-500">Excesso Sistema</p>
          <p className="mt-1.5 sm:mt-2 text-xl sm:text-2xl font-black text-red-700">{usageTotals?.usersExceeded ?? 0}</p>
          <p className="text-[10px] sm:text-[11px] text-red-600 font-medium">Acima do limite</p>
        </div>
        <div className="bg-white border border-amber-200 rounded-xl p-3 sm:p-4 shadow-sm">
          <p className="text-[10px] font-black uppercase tracking-[0.14em] text-amber-600">Excesso WPP</p>
          <p className="mt-1.5 sm:mt-2 text-xl sm:text-2xl font-black text-amber-700">{usageTotals?.whatsappUsersExceeded ?? 0}</p>
          <p className="text-[10px] sm:text-[11px] text-amber-700 font-medium">Acima do limite WPP</p>
        </div>
        <div className="bg-white border border-blue-200 rounded-xl p-3 sm:p-4 shadow-sm">
          <p className="text-[10px] font-black uppercase tracking-[0.14em] text-blue-600">Msgs no Ciclo</p>
          <p className="mt-1.5 sm:mt-2 text-xl sm:text-2xl font-black text-blue-700">{usageTotals?.messagesSent ?? 0}</p>
          <p className="text-[10px] sm:text-[11px] text-blue-600 font-medium">SAC • Mkt: {usageTotals?.marketingMessagesSent ?? 0}</p>
        </div>
        <div className="bg-white border border-blue-200 rounded-xl p-3 sm:p-4 shadow-sm">
          <p className="text-[10px] font-black uppercase tracking-[0.14em] text-blue-600">CFX Básica</p>
          <p className="mt-1.5 sm:mt-2 text-xl sm:text-2xl font-black text-blue-700">{usageTotals?.consultflexBasicSuccess ?? 0}</p>
          <p className="text-[10px] sm:text-[11px] text-blue-600 font-medium">Com sucesso</p>
        </div>
        <div className="bg-white border border-violet-200 rounded-xl p-3 sm:p-4 shadow-sm">
          <p className="text-[10px] font-black uppercase tracking-[0.14em] text-violet-600">CFX Completa</p>
          <p className="mt-1.5 sm:mt-2 text-xl sm:text-2xl font-black text-violet-700">{usageTotals?.consultflexCompleteSuccess ?? 0}</p>
          <p className="text-[10px] sm:text-[11px] text-violet-600 font-medium">Com sucesso</p>
        </div>
        <div className="col-span-2 md:col-span-2 xl:col-span-1 bg-white border border-[#3b597b]/25 rounded-xl p-3 sm:p-4 shadow-sm">
          <p className="text-[10px] font-black uppercase tracking-[0.14em] text-[#3b597b]">Excesso Estimado</p>
          <p className="mt-1.5 sm:mt-2 text-lg sm:text-xl font-black text-[#2f4a66]">{formatCurrency(usageTotals?.overageMonthly || 0)}</p>
          <p className="text-[10px] sm:text-[11px] text-[#3b597b] font-medium">Adicional mensal</p>
        </div>
      </div>

      {dueDatePermissionError && <p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">{dueDatePermissionError}</p>}
      {dueDateNotice && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{dueDateNotice}</p>}
      {usageError && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-3 text-sm text-red-700 font-medium">
          {usageError}
        </div>
      )}

      {/* Filtros e Busca */}
      <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm flex flex-col md:flex-row gap-4 items-center">
        <div className="relative flex-1 w-full">
          <Search className="absolute left-3 top-2.5 text-slate-400" size={18} />
          <input 
            type="text" 
            placeholder="Buscar por vidraçaria, email ou slug..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full bg-slate-50 border border-slate-100 rounded-lg pl-10 pr-4 h-[40px] text-sm focus:outline-none focus:ring-2 focus:ring-[#3b597b]/10"
          />
        </div>
      </div>

      {(messagesPeriodStart || usageRangeEnd) && (
        <div className="text-[11px] text-slate-500 font-medium">
          Período fixo (mês atual): {messagesPeriodStart ? new Date(messagesPeriodStart).toLocaleDateString('pt-BR') : '-'} até {usageRangeEnd ? new Date(usageRangeEnd).toLocaleDateString('pt-BR') : '-'}
        </div>
      )}

      {/* Lista Mobile de Assinaturas */}
      <div className="space-y-3 md:hidden">
        {loading ? (
          <div className="rounded-xl border border-slate-200 bg-white px-6 py-12 text-center text-slate-400">
            <RefreshCw className="animate-spin mx-auto mb-2" size={24} />
            Carregando base de dados do Glass...
          </div>
        ) : filteredTenants.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white px-6 py-12 text-center text-slate-400">
            Nenhum cliente encontrado.
          </div>
        ) : (
          sortedTenants.map((tenant) => {
            const usage = usageByTenant[tenant.id];
            const valorTotal = subscriptionValueOf(tenant);
            const extras = Number(usage?.overage.values?.total || 0);

            return (
              <div key={tenant.id} className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => router.push(`/assinaturas/${tenant.id}`)}
                    className="flex min-w-0 flex-1 items-start gap-2.5 text-left"
                  >
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-[#3b597b]">
                      <Building2 size={17} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-bold text-slate-800">{tenant.nome}</p>
                      <p className="truncate text-[11px] text-slate-500">
                        /{tenant.slug} · {tenant.email || 'Sem e-mail'}
                      </p>
                      {sponsorMap[tenant.id] && (
                        <p className="mt-0.5 text-[10px] font-black uppercase text-red-600">
                          Patrocinado por {sponsorMap[tenant.id]}
                        </p>
                      )}
                    </div>
                  </button>
                  <div className="shrink-0">{getStatusBadge(tenant)}</div>
                </div>

                <div className="grid grid-cols-3 gap-2 rounded-lg bg-slate-50 p-2.5 text-center">
                  <div>
                    <p className="text-[9px] font-bold uppercase tracking-wider text-slate-400">Assinatura</p>
                    <p className="mt-0.5 text-xs font-black text-slate-800">
                      {new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(valorTotal)}
                    </p>
                    <p className="text-[9px] font-bold uppercase text-slate-400">
                      {tenant.ciclo_pagamento === 'annual' ? 'Anual' : tenant.ciclo_pagamento === 'semiannual' ? 'Semestral' : 'Mensal'}
                    </p>
                  </div>
                  <div>
                    <p className="text-[9px] font-bold uppercase tracking-wider text-slate-400">Vencimento</p>
                    <div className="mt-0.5 flex justify-center">
                      <GlassDueDateButton tenant={tenant} canEdit={canAdjustDueDate} onUpdated={(updated, message) => {
                        setTenants((current) => current.map((item) => item.id === updated.id ? { ...item, ...updated, vencimento_assinatura: updated.vencimento_assinatura || undefined } : item));
                        setDueDateNotice(message);
                      }} />
                    </div>
                  </div>
                  <div>
                    <p className="text-[9px] font-bold uppercase tracking-wider text-slate-400">Extras</p>
                    <button
                      type="button"
                      onClick={() => void openInvoiceHistory(tenant)}
                      className={`mt-0.5 inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-black ${extras > 0 ? 'bg-indigo-100 text-indigo-700' : 'text-slate-500'}`}
                    >
                      <FileText size={11} /> {formatCurrency(extras)}
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-slate-100 pt-2">
                  <button
                    type="button"
                    onClick={() => router.push(`/assinaturas/${tenant.id}`)}
                    className="rounded-lg bg-[#3b597b]/10 px-3 py-1.5 text-[11px] font-bold text-[#3b597b]"
                  >
                    Abrir painel
                  </button>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => openChargeModal(tenant)}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:bg-blue-50 hover:text-[#3b597b]"
                      title="Emitir cobrança avulsa"
                    >
                      <Receipt size={15} />
                    </button>
                    <button
                      type="button"
                      onClick={() => void openInvoiceHistory(tenant)}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:bg-indigo-50 hover:text-indigo-600"
                      title="Faturas"
                    >
                      <FileText size={15} />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setTenantReportTenant(tenant);
                        setTenantReport(null);
                        setTenantReportError('');
                      }}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:bg-emerald-50 hover:text-emerald-600"
                      title="Relatório de uso"
                    >
                      <TrendingUp size={15} />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setTenantToDelete(tenant);
                        setDeleteConfirmInput('');
                        setDeleteTenantConfirmInput('');
                        setDeletePreview(null);
                        setDeletePreviewError('');
                        setIsLoadingDeletePreview(true);
                      }}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:bg-red-50 hover:text-red-600"
                      title="Excluir definitivamente"
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Tabela de Assinaturas (Tablet/Desktop) */}
      <div className="hidden md:block bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[880px] table-fixed text-left border-collapse">
            <colgroup>
              <col className="w-[38%]" />
              <col className="w-[10%]" />
              <col className="w-[14%]" />
              <col className="w-[12%]" />
              <col className="w-[13%]" />
              <col className="w-[13%]" />
            </colgroup>
            <thead>
              <tr className="bg-slate-50/50 border-b border-slate-100 text-slate-500">
                {renderSortHeader({ label: "Vidraçaria / Cliente", sortKey: "nome" })}
                {renderSortHeader({ label: "Status", sortKey: "status", align: "center" })}
                {renderSortHeader({ label: "Vencimento", sortKey: "vencimento", align: "center" })}
                {renderSortHeader({ label: "Assinatura", sortKey: "assinatura", align: "center" })}
                {renderSortHeader({ label: "Extras estimados", sortKey: "faturas", align: "center", title: "Estimativa de excedentes do período, não saldo de faturas. Clique para consultar o histórico." })}
                <th className="px-4 py-2 text-[10px] uppercase tracking-widest text-center whitespace-nowrap">Ações</th>
              </tr>
            </thead>
            <tbody className="">
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-6 py-12 text-center text-slate-400">
                    <RefreshCw className="animate-spin mx-auto mb-2" size={24} />
                    Carregando base de dados do Glass...
                  </td>
                </tr>
              ) : filteredTenants.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-6 py-12 text-center text-slate-400">
                    Nenhum cliente encontrado.
                  </td>
                </tr>
              ) : (
                sortedTenants.map((tenant) => {
                  const usage = usageByTenant[tenant.id];
                  // Valor do ciclo: regra compartilhada com o painel do tenant
                  const valorTotal = subscriptionValueOf(tenant);

                  return (
                    <tr key={tenant.id} className="hover:bg-slate-50/50 transition-colors border-b border-slate-200 group">
                      <td className="px-3 py-1.5 text-slate-700">
                        <div className="flex min-w-0 items-center gap-2.5">
                          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-[#3b597b]">
                            <Building2 size={16} />
                          </div>
                          <div className="flex min-w-0 flex-col leading-tight">
                            <span className="flex min-w-0 items-center gap-1.5 whitespace-nowrap text-sm font-medium">
                              <button
                                type="button"
                                onClick={() => router.push(`/assinaturas/${tenant.id}`)}
                                title={`Abrir painel de controle de ${tenant.nome}`}
                                className="truncate text-left hover:text-[#3b597b] hover:underline"
                              >
                                {tenant.nome}
                              </button>
                              <span className="shrink-0 rounded bg-slate-100 px-1.5 text-[9px] uppercase tracking-tighter text-slate-400">
                                /{tenant.slug}
                              </span>
                            </span>
                            <span className="truncate whitespace-nowrap text-[11px] text-slate-500">
                              {tenant.email || 'E-mail não cadastrado'}
                              <span className="text-slate-400"> · Criada em {new Date(tenant.created_at).toLocaleDateString('pt-BR')}</span>
                              {sponsorMap[tenant.id] && (
                                <span className="font-black uppercase text-red-600"> · Patrocinado por {sponsorMap[tenant.id]}</span>
                              )}
                            </span>
                          </div>
                        </div>
                      </td>
                      <td className="px-2 py-1.5">
                        <div className="flex justify-center">{getStatusBadge(tenant)}</div>
                      </td>
                      <td className="px-2 py-1.5 text-center">
                        <GlassDueDateButton tenant={tenant} canEdit={canAdjustDueDate} onUpdated={(updated, message) => {
                          setTenants((current) => current.map((item) => item.id === updated.id ? { ...item, ...updated, vencimento_assinatura: updated.vencimento_assinatura || undefined } : item));
                          setDueDateNotice(message);
                        }} />
                      </td>
                      <td className="px-2 py-1.5 text-center whitespace-nowrap">
                        <div className="flex flex-col items-center leading-tight">
                          <span className="text-sm font-bold text-slate-700">
                            {new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(valorTotal)}
                          </span>
                          <span className="text-[9px] text-slate-400 font-bold uppercase tracking-tight">
                            {tenant.ciclo_pagamento === 'annual' ? 'Anual' : tenant.ciclo_pagamento === 'semiannual' ? 'Semestral' : 'Mensal'}
                          </span>
                        </div>
                      </td>
                      <td className="px-2 py-1.5 text-center">
                        {(() => {
                          const v = usage?.overage.values;
                          const extras = Number(v?.total || 0);
                          const detail = v ? [
                            v.messages ? `Mensagens SAC ${formatCurrency(v.messages)}` : '',
                            v.marketingMessages ? `Mensagens marketing ${formatCurrency(v.marketingMessages)}` : '',
                            v.consultflexTotal ? `ConsultFlex ${formatCurrency(v.consultflexTotal)}` : '',
                            v.accessAddons ? `Acessos contratados ${formatCurrency(v.accessAddons)}` : '',
                          ].filter(Boolean).join(' · ') : '';
                          return (
                            <button
                              type="button"
                              onClick={() => void openInvoiceHistory(tenant)}
                              title={`Abrir faturas de ${tenant.nome}${detail ? `\nExtras do mês: ${detail}` : ''}`}
                              className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md border px-2 py-0.5 text-[11px] font-black transition hover:underline ${extras > 0 ? 'border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100' : 'border-transparent text-slate-400 hover:text-indigo-700'}`}
                            >
                              <FileText size={12} /> {formatCurrency(extras)}
                            </button>
                          );
                        })()}
                      </td>
                        <td className="px-2 py-1.5 text-center">
                          <div className="flex justify-center gap-0.5">
                          <button
                            type="button"
                            onClick={() => openChargeModal(tenant)}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-lg p-0 text-slate-400 transition-all hover:bg-blue-50 hover:text-[#3b597b]"
                            title="Emitir cobrança avulsa"
                            aria-label="Emitir cobrança avulsa"
                          >
                            <Receipt size={16} />
                          </button>
                          <button 
                            onClick={() => {
                              setVidracariaToEmit(tenant);
                            
                            // Cálculo dinâmico do valor baseado no plano e módulos
                            let valorTotal = sponsorMap[tenant.id] ? 0 : Number(systemPlan?.base_price || 0);
                            
                            // Opcionais
                            const basicIdsLocal = systemPlan?.included_modules || [];
                            const optionals = (tenant.modulos_ativos || []).filter(mId => !basicIdsLocal.includes(mId));
                            optionals.forEach(modId => {
                              valorTotal += (systemPlan?.optional_modules_pricing?.[modId] || 0);
                            });

                            // Usuários Extras
                            const currentUsersLimit = tenant?.limite_usuarios || 0;
                            const baseUsers = systemPlan?.system_limits?.usersIncluded || 5;
                            const extraUsers = Math.max(0, currentUsersLimit - baseUsers);
                            valorTotal += extraUsers * (systemPlan?.system_limits?.extraUserPrice || 0);

                            // WhatsApp Extras
                            const baseWpp = systemPlan?.system_limits?.wppDevices || 1;
                            const extraWpp = Math.max(0, (tenant.limite_usuarios_whats || 0) - baseWpp);
                            valorTotal += extraWpp * (systemPlan?.system_limits?.extraDevicePrice || 0);

                            // Aplicar Desconto do Ciclo
                            if (tenant.ciclo_pagamento === 'semiannual') {
                              const discount = Number(systemPlan?.discount_semestral || 5);
                              valorTotal = valorTotal * (1 - discount / 100);
                            } else if (tenant.ciclo_pagamento === 'annual') {
                              const discount = Number(systemPlan?.discount_anual || 15);
                              valorTotal = valorTotal * (1 - discount / 100);
                            }

                            // Descrição enxuta: apenas módulos pai que NÃO estão na base
                            const modNames = (tenant.modulos_ativos || [])
                              .map(idOrSlug => modules.find(m => m.id === idOrSlug || m.slug === idOrSlug))
                              .filter(m => {
                                if (!m || m.parent_slug) return false;
                                // Se o ID ou Slug do módulo estiver na lista da base, removemos da descrição
                                return !basicIdsLocal.includes(m.id) && !basicIdsLocal.includes(m.slug || '');
                              })
                              .map(m => m?.nome);

                            // Remover duplicatas de nomes
                            const uniqueModNames = Array.from(new Set(modNames));
                            
                            let desc = sponsorMap[tenant.id] ? `Mensalidade 791Glass - Plano Base (Patrocinado)` : `Mensalidade 791Glass - Plano Base`;
                            if (uniqueModNames.length > 0) desc += ` + Adicionais (${uniqueModNames.join(', ')})`;
                            if (extraUsers > 0) desc += ` + ${extraUsers} Usuários Extras`;
                            if (extraWpp > 0) desc += ` + ${extraWpp} Aparelhos Extras`;

                            setEmitData({ 
                              valor: valorTotal.toFixed(2),
                              descricao: desc
                            });
                            setEmitReferencia(crypto.randomUUID());
                            setEmitCompetencia(new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }));
                            setIsEmitModalOpen(true);
                          }}
                          className="inline-flex h-7 w-7 items-center justify-center rounded-lg p-0 text-slate-400 transition-all hover:bg-purple-50 hover:text-purple-600"
                          title="Emitir Nota Fiscal"
                        >
                          <FileCheck size={16} />
                        </button>
                         <button
                           onClick={() => {
                             setTenantReportTenant(tenant);
                             setTenantReport(null);
                             setTenantReportError('');
                           }}
                           className="inline-flex h-7 w-7 items-center justify-center rounded-lg p-0 text-slate-400 transition-all hover:bg-emerald-50 hover:text-emerald-600"
                           title="Relatório de uso por período"
                           aria-label="Relatório de uso por período"
                         >
                           <TrendingUp size={16} />
                         </button>
                         <button
                           onClick={() => {
                             setTenantToDelete(tenant);
                             setDeleteConfirmInput('');
                             setDeleteTenantConfirmInput('');
                             setDeletePreview(null);
                             setDeletePreviewError('');
                             setIsLoadingDeletePreview(true);
                           }}
                           className="inline-flex h-7 w-7 items-center justify-center rounded-lg p-0 text-slate-400 transition-all hover:bg-red-50 hover:text-red-600"
                           title="Excluir definitivamente"
                         >
                           <Trash2 size={16} />
                         </button>
                       </div>
                      </td>
                  </tr>
                );
              }))}
            </tbody>
          </table>
        </div>
      </div>

      {chargeTenant && (
        <div className="fixed inset-0 z-[140] flex items-center justify-center bg-slate-900/65 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-start justify-between border-b border-slate-100 bg-slate-50/50 px-5 py-4">
              <div>
                <p className="text-[10px] font-black uppercase tracking-[0.2em] text-[#3b597b]">Cobrança avulsa</p>
                <h3 className="mt-1 text-base font-black text-slate-800">{chargeTenant.nome}</h3>
              </div>
              <button onClick={() => setChargeTenant(null)} className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-100" aria-label="Fechar"><X size={16} /></button>
            </div>
            {chargeResult ? (
              <div className="space-y-4 p-5">
                <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-800">
                  <CheckCircle2 size={16} /> Cobrança emitida no Asaas. O cliente recebe o aviso por e-mail.
                </div>
                {chargeResult.invoiceUrl && (
                  <a href={chargeResult.invoiceUrl} target="_blank" rel="noreferrer" className="block truncate rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-[#3b597b] hover:bg-slate-50">
                    {chargeResult.invoiceUrl}
                  </a>
                )}
                <div className="flex justify-end">
                  <button onClick={() => setChargeTenant(null)} className="rounded-lg bg-[#3b597b] px-4 py-2 text-[10px] font-black uppercase text-white hover:bg-[#2f4863]">Fechar</button>
                </div>
              </div>
            ) : (
              <div className="space-y-3 p-5">
                <label className="block text-[10px] font-black uppercase tracking-widest text-slate-500">
                  Descrição
                  <input value={chargeForm.description} onChange={(e) => setChargeForm((f) => ({ ...f, description: e.target.value }))} maxLength={300} placeholder="Ex.: Implantação, treinamento, serviço extra..." className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm font-semibold normal-case tracking-normal text-slate-700" />
                </label>
                <div className="grid grid-cols-2 gap-3">
                  <label className="block text-[10px] font-black uppercase tracking-widest text-slate-500">
                    Valor (R$)
                    <input value={chargeForm.value} onChange={(e) => setChargeForm((f) => ({ ...f, value: e.target.value.replace(/[^\d.,]/g, '') }))} inputMode="decimal" placeholder="0,00" className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3 text-right text-sm font-semibold text-slate-700" />
                  </label>
                  <label className="block text-[10px] font-black uppercase tracking-widest text-slate-500">
                    Vencimento
                    <input type="date" value={chargeForm.dueDate} onChange={(e) => setChargeForm((f) => ({ ...f, dueDate: e.target.value }))} className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm font-semibold text-slate-700" />
                  </label>
                </div>
                <label className="block text-[10px] font-black uppercase tracking-widest text-slate-500">
                  Forma de pagamento
                  <select value={chargeForm.billingType} onChange={(e) => setChargeForm((f) => ({ ...f, billingType: e.target.value }))} className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm font-semibold normal-case tracking-normal text-slate-700">
                    <option value="UNDEFINED">Cliente escolhe (boleto, Pix ou cartão)</option>
                    <option value="BOLETO">Boleto</option>
                    <option value="PIX">Pix</option>
                  </select>
                </label>
                {chargeError && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">{chargeError}</div>}
                <div className="flex justify-end gap-2 pt-1">
                  <button onClick={() => setChargeTenant(null)} className="rounded-lg border border-slate-200 px-4 py-2 text-[10px] font-black uppercase text-slate-600">Cancelar</button>
                  <button onClick={submitCharge} disabled={chargeSaving} className="inline-flex items-center gap-1.5 rounded-lg bg-[#3b597b] px-4 py-2 text-[10px] font-black uppercase text-white hover:bg-[#2f4863] disabled:opacity-50">
                    {chargeSaving ? <Loader2 size={13} className="animate-spin" /> : <Receipt size={13} />} Emitir cobrança
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {tenantReportTenant && (
        <div className="fixed inset-0 z-[140] flex items-center justify-center bg-slate-900/65 p-4 backdrop-blur-sm">
          <div className="w-full max-w-4xl overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-start justify-between border-b border-slate-100 bg-slate-50/50 px-6 py-4">
              <div>
                <p className="text-[10px] font-black uppercase tracking-[0.2em] text-emerald-600">Relatório de uso</p>
                <h3 className="mt-1 text-xl font-black text-slate-800">{tenantReportTenant.nome}</h3>
                <p className="mt-1 text-xs text-slate-500">Base para análise de consumo, limites e futuros planos.</p>
              </div>
              <button onClick={() => setTenantReportTenant(null)} className="rounded-lg border border-slate-200 p-2 text-slate-500 hover:bg-slate-100" aria-label="Fechar"><X size={18} /></button>
            </div>
            <div className="space-y-4 p-6">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label className="text-[10px] font-black uppercase tracking-widest text-slate-500">Data inicial<input type="date" value={tenantReportStart} onChange={(event) => setTenantReportStart(event.target.value)} className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm font-semibold text-slate-700" /></label>
                <label className="text-[10px] font-black uppercase tracking-widest text-slate-500">Data final<input type="date" value={tenantReportEnd} onChange={(event) => setTenantReportEnd(event.target.value)} className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm font-semibold text-slate-700" /></label>
                <button type="button" onClick={generateTenantReport} disabled={tenantReportLoading} className="mt-auto inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 text-xs font-black uppercase tracking-widest text-white hover:bg-emerald-700 disabled:opacity-50">{tenantReportLoading ? <Loader2 size={15} className="animate-spin" /> : <TrendingUp size={15} />} Gerar relatório</button>
              </div>
              {tenantReportError && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">{tenantReportError}</div>}
              {tenantReport && (
                <>
                  <p className="text-xs font-semibold text-slate-500">Período: {new Date(`${tenantReport.period.start}T12:00:00`).toLocaleDateString('pt-BR')} até {new Date(`${tenantReport.period.end}T12:00:00`).toLocaleDateString('pt-BR')}</p>
                  <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                    {[
                      ['Orçamentos criados', tenantReport.metrics.budgetsCreated],
                      ['Orçamentos aprovados', tenantReport.metrics.budgetsApproved],
                      ['Clientes criados', tenantReport.metrics.clientsCreated],
                      ['Projetos criados', tenantReport.metrics.projectsCreated],
                      ['Sacadas criadas', tenantReport.metrics.sacadasCreated],
                      ['OS criadas', tenantReport.metrics.workOrdersCreated],
                      ['Exclusões auditadas', tenantReport.metrics.auditedDeletes],
                      ['WhatsApp recebidas', tenantReport.metrics.whatsappReceived],
                      ['WhatsApp enviadas', tenantReport.metrics.whatsappSent],
                    ].map(([label, value]) => <div key={String(label)} className="rounded-xl border border-slate-200 bg-slate-50 p-3"><p className="text-[10px] font-black uppercase tracking-wider text-slate-500">{label}</p><p className="mt-2 text-2xl font-black text-slate-800">{value}</p></div>)}
                  </div>
                  <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 p-4"><span className="text-sm font-bold text-emerald-800">Valor dos orçamentos aprovados</span><strong className="text-xl text-emerald-700">{formatCurrency(tenantReport.metrics.budgetsApprovedValue)}</strong></div>
                  <p className="text-[11px] text-slate-400">“Exclusões auditadas” considera apenas deletes registrados no histórico de auditoria.</p>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal de Emissão de Nota Fiscal */}
      {isEmitModalOpen && vidracariaToEmit && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-300">
          <div className="bg-white rounded-3xl w-full max-w-md shadow-2xl overflow-hidden border border-slate-200">
            <div className="p-6 border-b border-slate-100 flex items-center justify-between bg-slate-50/50">
              <div className="flex items-center gap-3">
                <div className="p-2 bg-purple-50 text-purple-600 rounded-xl">
                  <FileCheck size={20} />
                </div>
                <h2 className="text-lg font-bold text-slate-800 uppercase tracking-tight">Emitir NFS-e</h2>
              </div>
              <button onClick={() => setIsEmitModalOpen(false)} className="text-slate-400 hover:text-slate-600">
                ✕
              </button>
            </div>

            <div className="p-8 space-y-6">
              <p className="text-xs text-slate-500 uppercase font-bold tracking-widest text-center">
                Confirmar dados para <span className="text-purple-600">{vidracariaToEmit.nome}</span>
              </p>

              <div className="space-y-4">
                <div>
                  <label htmlFor="emit-competencia" className="block text-[10px] text-slate-400 uppercase font-black tracking-widest mb-2">Competência do serviço</label>
                  <input id="emit-competencia" type="date" value={emitCompetencia} onChange={e => setEmitCompetencia(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 h-[48px] text-sm" />
                </div>
                <div>
                  <label className="block text-[10px] text-slate-400 uppercase font-black tracking-widest mb-2">Valor da Nota (R$)</label>
                  <input 
                    type="number" 
                    value={emitData.valor}
                    onChange={(e) => setEmitData({...emitData, valor: e.target.value})}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 h-[48px] text-sm font-bold text-slate-800 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-slate-400 uppercase font-black tracking-widest mb-2">Discriminação do Serviço</label>
                  <textarea 
                    value={emitData.descricao}
                    onChange={(e) => setEmitData({...emitData, descricao: e.target.value})}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl p-4 text-sm text-slate-600 focus:outline-none min-h-[100px]"
                  />
                </div>
              </div>

              <div className="p-4 bg-amber-50 border border-amber-100 rounded-2xl flex gap-3">
                <AlertCircle size={18} className="text-amber-500 shrink-0" />
                <p className="text-[10px] text-amber-700 uppercase leading-relaxed font-bold">
                  Competências desde 01/11/2026 são enviadas ao Emissor Nacional em produção quando habilitado. Não emita manualmente uma assinatura que já teve nota automática. Não repita uma operação de resultado incerto.
                </p>
              </div>
            </div>

            <div className="p-6 border-t border-slate-100 bg-slate-50/30 flex gap-3">
              <button 
                onClick={() => setIsEmitModalOpen(false)}
                className="flex-1 py-3 text-[10px] font-black uppercase tracking-widest text-slate-400 hover:text-slate-600"
              >Cancelar</button>
              <button 
                onClick={handleEmitInvoice}
                disabled={isEmitting}
                className="flex-[2] bg-purple-600 text-white py-3 rounded-xl text-[10px] font-black uppercase tracking-widest shadow-lg shadow-purple-900/20 flex items-center justify-center gap-2 hover:bg-purple-700 disabled:opacity-50"
              >
                {isEmitting ? <Loader2 size={16} className="animate-spin" /> : <FileCheck size={16} />}
                {isEmitting ? 'Transmitindo...' : 'Emitir Agora'}
              </button>
            </div>
          </div>
        </div>
      )}

      {selectedUsage && selectedUsageTenant && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
          <div className="w-full max-w-2xl rounded-3xl border border-slate-200 bg-white shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 bg-slate-50/40">
              <div>
                <p className="text-[10px] font-black uppercase tracking-[0.2em] text-slate-400">Monitoramento de Consumo</p>
                <h3 className="text-xl font-black text-slate-800 mt-1">{selectedUsageTenant.nome}</h3>
                <p className="text-[11px] text-slate-500 font-medium">Período de consumo: {messagesPeriodStart ? new Date(messagesPeriodStart).toLocaleDateString('pt-BR') : '-'} até {usageRangeEnd ? new Date(usageRangeEnd).toLocaleDateString('pt-BR') : '-'}</p>
              </div>
              <button
                onClick={() => {
                  setSelectedUsage(null);
                  setSelectedUsageTenant(null);
                }}
                className="rounded-lg border border-slate-200 p-2 text-slate-500 hover:bg-slate-100 transition"
                aria-label="Fechar"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-6 space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                <div className={`rounded-xl border p-3 ${getToneClasses(selectedUsage.status.users)}`}>
                  <p className="text-[10px] font-black uppercase tracking-[0.18em] flex items-center gap-1"><Users size={12} /> Sistema</p>
                  <p className="mt-2 text-xl font-black">{selectedUsage.usage.registeredUsers} cadastrados</p>
                  <p className="text-[11px] font-medium">Ativos no cadastro: {selectedUsage.usage.activeUsers}</p>
                  <p className="text-[11px] font-medium">Limite: {selectedUsage.limits.users} acessos simultâneos. Cadastros não geram excedente.</p>
                </div>
                <div className={`rounded-xl border p-3 ${getToneClasses(selectedUsage.status.whatsappUsers)}`}>
                  <p className="text-[10px] font-black uppercase tracking-[0.18em] flex items-center gap-1"><Smartphone size={12} /> WhatsApp</p>
                  <p className="mt-2 text-xl font-black">{selectedUsage.usage.whatsappUsers}/{selectedUsage.limits.whatsappUsers}</p>
                  <p className="text-[11px] font-medium">Setores: {selectedUsage.usage.sectors}</p>
                </div>
                <div className={`rounded-xl border p-3 ${getToneClasses(selectedUsage.status.messages)}`}>
                  <p className="text-[10px] font-black uppercase tracking-[0.18em] flex items-center gap-1"><MessageSquare size={12} /> Mensagens SAC</p>
                  <p className="mt-2 text-xl font-black">{selectedUsage.usage.messagesSent}/{selectedUsage.limits.messages}</p>
                  <p className="text-[11px] font-medium">No ciclo atual</p>
                </div>
                <div className={`rounded-xl border p-3 ${getToneClasses(selectedUsage.status.marketingMessages || 'ok')}`}>
                  <p className="text-[10px] font-black uppercase tracking-[0.18em] flex items-center gap-1"><MessageSquare size={12} /> Marketing</p>
                  <p className="mt-2 text-xl font-black">{selectedUsage.usage.marketingMessagesSent ?? 0}/{selectedUsage.limits.marketingMessages ?? 0}</p>
                  <p className="text-[11px] font-medium">Mensagens em massa</p>
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
                <p className="text-[10px] font-black uppercase tracking-[0.2em] text-slate-500 flex items-center gap-1"><TrendingUp size={12} /> Estimativa de Excedentes</p>
                <div className="mt-3 space-y-2 text-sm text-slate-700">
                  <div className="flex items-center justify-between">
                    <span>Acessos adicionais contratados</span>
                    <strong>{formatCurrency(selectedUsage.overage.values.accessAddons ?? 0)}</strong>
                  </div>
                  <div className="flex items-center justify-between">
                    <span>Mensagens SAC extras ({selectedUsage.overage.extraMessages})</span>
                    <strong>{formatCurrency(selectedUsage.overage.values.messages)}</strong>
                  </div>
                  <div className="flex items-center justify-between">
                    <span>Mensagens Marketing extras ({selectedUsage.overage.extraMarketingMessages ?? 0})</span>
                    <strong>{formatCurrency(selectedUsage.overage.values.marketingMessages ?? 0)}</strong>
                  </div>
                  <div className="flex items-center justify-between">
                    <span>ConsultFlex Básica ({selectedUsage.overage.consultflexBasicSuccess})</span>
                    <strong>{formatCurrency(selectedUsage.overage.values.consultflexBasic)}</strong>
                  </div>
                  <div className="flex items-center justify-between">
                    <span>ConsultFlex Completa ({selectedUsage.overage.consultflexCompleteSuccess})</span>
                    <strong>{formatCurrency(selectedUsage.overage.values.consultflexComplete)}</strong>
                  </div>
                  <div className="h-px bg-slate-200 my-2" />
                  <div className="flex items-center justify-between text-base">
                    <span className="font-black text-slate-800">Total adicional mensal</span>
                    <span className="font-black text-[#3b597b]">{formatCurrency(selectedUsage.overage.values.total)}</span>
                  </div>
                </div>
              </div>

              <div className="rounded-2xl border border-indigo-200 bg-indigo-50 p-4">
                <p className="text-[10px] font-black uppercase tracking-[0.2em] text-indigo-600">ConsultFlex (Mês)</p>
                <div className="mt-3 grid grid-cols-1 sm:grid-cols-3 gap-2 text-[12px]">
                  <div className="rounded-lg border border-indigo-100 bg-white px-3 py-2">
                    <p className="text-[10px] font-black uppercase tracking-[0.14em] text-indigo-500">Sucesso Básica</p>
                    <p className="mt-1 text-lg font-black text-indigo-700">{selectedUsage.usage.consultflexBasicSuccess}</p>
                  </div>
                  <div className="rounded-lg border border-indigo-100 bg-white px-3 py-2">
                    <p className="text-[10px] font-black uppercase tracking-[0.14em] text-indigo-500">Sucesso Completa</p>
                    <p className="mt-1 text-lg font-black text-indigo-700">{selectedUsage.usage.consultflexCompleteSuccess}</p>
                  </div>
                  <div className="rounded-lg border border-indigo-100 bg-white px-3 py-2">
                    <p className="text-[10px] font-black uppercase tracking-[0.14em] text-indigo-500">Falha / Indefinida</p>
                    <p className="mt-1 text-lg font-black text-indigo-700">{selectedUsage.usage.consultflexFailed + selectedUsage.usage.consultflexUnknown}</p>
                  </div>
                </div>
                <p className="mt-3 text-[10px] font-semibold text-indigo-600">
                  Linhas consideradas no período: {selectedUsage.usage.consultflexCountedRows}
                </p>
              </div>

              <div className="text-right">
                <button
                  onClick={() => openInvoiceHistory(selectedUsageTenant)}
                  className="mr-3 inline-flex items-center gap-2 rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-2 text-[11px] font-black uppercase tracking-[0.14em] text-indigo-700 hover:bg-indigo-100"
                >
                  <FileText size={15} /> Histórico de Faturas
                </button>
                <button
                  onClick={() => {
                    setSelectedUsage(null);
                    setSelectedUsageTenant(null);
                  }}
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-2 text-[11px] font-black uppercase tracking-[0.14em] text-slate-600 hover:bg-slate-100"
                >
                  Fechar Painel
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {invoiceHistoryTenant && (
        <div className="fixed inset-0 z-[120] flex items-center justify-center p-4 bg-slate-900/65 backdrop-blur-sm">
          <div className="w-full max-w-6xl overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-start justify-between border-b border-slate-100 bg-slate-50/40 px-6 py-4">
              <div>
                <p className="text-[10px] font-black uppercase tracking-[0.2em] text-slate-400">Histórico de Faturamento</p>
                <h3 className="mt-1 text-xl font-black text-slate-800">{invoiceHistoryTenant.nome}</h3>
              </div>
              <button onClick={() => setInvoiceHistoryTenant(null)} className="rounded-lg border border-slate-200 p-2 text-slate-500 hover:bg-slate-100" aria-label="Fechar"><X size={18} /></button>
            </div>
            <div className="max-h-[65vh] overflow-auto">
              {invoiceHistoryLoading ? <div className="p-12 text-center text-sm font-semibold text-slate-400">Carregando faturas...</div> : invoiceHistoryError ? <div className="p-8 text-sm font-semibold text-red-600">{invoiceHistoryError}</div> : (
                <table className="w-full text-left">
                  <thead className="sticky top-0 bg-white text-[10px] font-black uppercase tracking-widest text-slate-400 shadow-sm"><tr><th className="px-5 py-3">Data</th><th className="px-5 py-3">Tipo</th><th className="px-5 py-3">Descrição</th><th className="px-5 py-3 text-center">Status</th><th className="px-5 py-3 text-right">Valor</th><th className="px-5 py-3 text-center">Pgto</th><th className="px-5 py-3 text-center">Detalhes</th><th className="px-5 py-3 text-center">Fiscal</th></tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {invoiceHistory.length === 0 ? <tr><td colSpan={8} className="px-5 py-10 text-center text-sm font-semibold text-slate-400">Nenhuma fatura encontrada.</td></tr> : invoiceHistory.map((invoice) => (
                      <tr key={invoice.id} className="text-[12px] text-slate-700">
                        <td className="px-5 py-3 whitespace-nowrap">{new Date(invoice.createdAt).toLocaleDateString('pt-BR')}</td>
                        <td className="px-5 py-3"><span className={`rounded-lg border px-2.5 py-1 text-[10px] font-bold uppercase ${invoice.type === 'Excedente' ? 'border-amber-200 bg-amber-50 text-amber-700' : 'border-sky-200 bg-sky-50 text-sky-700'}`}>{invoice.type}</span></td>
                        <td className="px-5 py-3"><div className="font-black text-[#3b597b]">{invoice.reference}</div><div className="mt-0.5 text-[11px] text-slate-500">{invoice.description}</div></td>
                        <td className="px-5 py-3 text-center"><span className={`inline-flex rounded-lg px-2.5 py-1 text-[10px] font-bold ${invoiceStatusBadge(invoice.status).className}`}>{invoiceStatusBadge(invoice.status).label}</span></td>
                        <td className="px-5 py-3 text-right font-bold whitespace-nowrap">{formatCurrency(invoice.value)}</td>
                        <td className="px-5 py-3 text-center"><div className="inline-flex items-center gap-1.5">{invoice.paymentUrl ? <a href={invoice.paymentUrl} target="_blank" rel="noreferrer" className="inline-flex rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-[10px] font-black uppercase text-emerald-700">{['paid', 'authorized'].includes(String(invoice.status).toLowerCase()) ? 'Ver' : 'Pagar'}</a> : !invoice.settleable && '—'}{invoice.settleable && invoice.recordId && <button onClick={() => setSettleInvoice(invoice)} title="Dar baixa: recebido por fora ou abonar" className="inline-flex rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-[10px] font-black uppercase text-slate-700 hover:bg-slate-100">Baixar</button>}</div></td>
                        <td className="px-5 py-3 text-center">{invoice.type === 'Excedente' && invoice.reportUrl ? <button onClick={() => openOverageDetails(invoice)} aria-label="Detalhar fatura do excedente" title="Detalhar fatura do excedente" className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[10px] font-black uppercase text-amber-700 hover:bg-amber-100"><FileText size={14} /> Detalhar</button> : <span className="text-slate-300">-</span>}</td>
                        <td className="px-5 py-3 text-center">{invoice.fiscalUrl && <a href={invoice.fiscalUrl} target="_blank" rel="noreferrer" title="Ver nota fiscal" aria-label="Ver nota fiscal" className="inline-flex rounded-lg border border-purple-200 bg-purple-50 p-2 text-purple-600"><FileCheck size={14} /></a>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}

      {settleInvoice?.recordId && invoiceHistoryTenant && (
        <OverageSettleModal
          recordId={settleInvoice.recordId}
          titulo={`${settleInvoice.reference} - ${settleInvoice.description}`}
          tenantName={invoiceHistoryTenant.nome}
          valor={settleInvoice.value}
          onClose={() => setSettleInvoice(null)}
          onDone={async (warnings) => {
            setSettleInvoice(null);
            if (warnings.length > 0) alert(`Baixa registrada, com avisos:\n- ${warnings.join('\n- ')}`);
            await openInvoiceHistory(invoiceHistoryTenant);
          }}
        />
      )}

      {overageDetailsInvoice && (
        <div className="fixed inset-0 z-[130] flex items-center justify-center bg-slate-900/65 p-4 backdrop-blur-sm">
          <div className="w-full max-w-7xl overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-start justify-between border-b border-slate-100 bg-slate-50/50 px-6 py-4">
              <div>
                <p className="text-[10px] font-black uppercase tracking-[0.2em] text-amber-600">Detalhamento do excedente</p>
                <h3 className="mt-1 text-xl font-black text-slate-800">{invoiceHistoryTenant?.nome} · {overageDetailsInvoice.reference.replace(/^EXC[-\s]*/, 'EXC - ')}</h3>
                <p className="mt-1 text-xs text-slate-500">Consumos e excedentes incluídos nesta cobrança.</p>
              </div>
              <button onClick={() => setOverageDetailsInvoice(null)} className="rounded-lg border border-slate-200 p-2 text-slate-500 hover:bg-slate-100" aria-label="Fechar"><X size={18} /></button>
            </div>
            <div className="max-h-[70vh] overflow-auto">
              {overageDetailsLoading ? <div className="p-12 text-center text-sm font-semibold text-slate-400">Carregando utilizações...</div> : overageDetailsError ? <div className="p-8 text-sm font-semibold text-red-600">{overageDetailsError}</div> : (
                <table className="w-full min-w-[1050px] text-left">
                  <thead className="sticky top-0 bg-white text-[10px] font-black uppercase tracking-widest text-slate-400 shadow-sm"><tr><th className="px-4 py-3">Nome</th><th className="px-4 py-3">CPF/CNPJ</th><th className="px-4 py-3">Orç/Ped</th><th className="px-4 py-3">Usuário</th><th className="px-4 py-3">Vendedor</th><th className="px-4 py-3 text-right">Valor</th><th className="px-4 py-3">Fonte</th><th className="px-4 py-3">Tipo</th></tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {overageDetails.length === 0 ? <tr><td colSpan={8} className="px-4 py-10 text-center text-sm font-semibold text-slate-400">Nenhuma utilização encontrada.</td></tr> : overageDetails.map((item) => (
                      <tr key={item.id} className="text-xs text-slate-700 hover:bg-slate-50">
                        <td className="px-4 py-3 font-semibold text-slate-800">{item.name}</td><td className="px-4 py-3 whitespace-nowrap">{item.document}</td><td className="px-4 py-3 whitespace-nowrap font-semibold">{item.orderNumber}</td><td className="px-4 py-3">{item.user}</td><td className="px-4 py-3">{item.seller}</td><td className="px-4 py-3 text-right font-black whitespace-nowrap">{formatCurrency(item.value)}</td><td className="px-4 py-3">{item.source}</td><td className="px-4 py-3 whitespace-nowrap">{item.type}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
            <div className="flex justify-end gap-3 border-t border-slate-100 bg-slate-50/30 px-6 py-4">
              {overageDetailsInvoice.reportUrl && <button onClick={() => downloadConsultflexReport(overageDetailsInvoice.reportUrl || '', overageDetailsInvoice.reference)} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-[11px] font-black uppercase tracking-widest text-slate-600 hover:bg-slate-100"><FileText size={15} /> Baixar PDF</button>}
              <button onClick={() => setOverageDetailsInvoice(null)} className="rounded-xl border border-slate-200 px-4 py-2 text-[11px] font-black uppercase tracking-widest text-slate-600 hover:bg-slate-100">Fechar</button>
            </div>
          </div>
        </div>
      )}

      {showClosingPreviewModal && (
        <div className="fixed inset-0 z-[115] flex items-center justify-center p-4 bg-slate-900/65 backdrop-blur-sm">
          <div className="w-full max-w-6xl rounded-3xl border border-emerald-200 bg-white shadow-2xl overflow-hidden">
            <div className="px-6 py-4 border-b border-emerald-100 bg-emerald-50/40 flex items-center justify-between gap-3">
              <div>
                <p className="text-[10px] font-black uppercase tracking-[0.2em] text-emerald-600">Previa de Fechamento</p>
                <h3 className="text-lg font-black text-slate-900 mt-1">Projecao de faturamento mensal da Holding</h3>
                {closingPreviewReport?.refMonth && (
                  <p className="text-[12px] text-slate-600 mt-1">
                    Referencia: {closingPreviewReport.refMonth} | Vencimento: {closingPreviewReport.dueDate || '-'}
                  </p>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => fetchClosingPreview()}
                  disabled={closingPreviewLoading}
                  className="inline-flex items-center gap-2 rounded-xl border border-emerald-200 bg-white px-3 py-2 text-[11px] font-black uppercase tracking-[0.12em] text-emerald-700 hover:bg-emerald-50 disabled:opacity-50"
                >
                  {closingPreviewLoading ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
                  Atualizar
                </button>
                <button
                  onClick={() => setShowClosingPreviewModal(false)}
                  className="rounded-lg border border-slate-200 p-2 text-slate-500 hover:bg-slate-100 transition"
                  aria-label="Fechar"
                >
                  <X size={18} />
                </button>
              </div>
            </div>

            <div className="p-6 space-y-4 max-h-[78vh] overflow-y-auto">
              {closingPreviewError && (
                <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm font-medium text-red-700">
                  {closingPreviewError}
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <p className="text-[10px] font-black uppercase tracking-[0.15em] text-slate-500">Tenants</p>
                  <p className="mt-2 text-xl font-black text-slate-800">{closingPreviewReport?.scanned || 0}</p>
                </div>
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3">
                  <p className="text-[10px] font-black uppercase tracking-[0.15em] text-emerald-600">Com cobranca</p>
                  <p className="mt-2 text-xl font-black text-emerald-700">{closingPreviewReport?.withCharge || 0}</p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <p className="text-[10px] font-black uppercase tracking-[0.15em] text-slate-500">Sem cobranca</p>
                  <p className="mt-2 text-xl font-black text-slate-700">{closingPreviewReport?.withoutCharge || 0}</p>
                </div>
                <div className="rounded-xl border border-red-200 bg-red-50 p-3">
                  <p className="text-[10px] font-black uppercase tracking-[0.15em] text-red-500">Erros</p>
                  <p className="mt-2 text-xl font-black text-red-700">{closingPreviewReport?.errors || 0}</p>
                </div>
                <div className="rounded-xl border border-[#3b597b]/25 bg-[#3b597b]/5 p-3">
                  <p className="text-[10px] font-black uppercase tracking-[0.15em] text-[#3b597b]">Faturamento projetado</p>
                  <p className="mt-2 text-xl font-black text-[#2f4a66]">{formatCurrency(closingPreviewReport?.projectedRevenueTotal || 0)}</p>
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200 overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse min-w-[980px]">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-[10px] uppercase tracking-widest text-slate-500">
                        <th className="px-3 py-2">Tenant</th>
                        <th className="px-3 py-2">Status</th>
                        <th className="px-3 py-2 text-right">CFX Bas</th>
                        <th className="px-3 py-2 text-right">CFX Comp</th>
                        <th className="px-3 py-2 text-right">CFX Erro</th>
                        <th className="px-3 py-2 text-right">Extras</th>
                        <th className="px-3 py-2 text-right">Autentique</th>
                        <th className="px-3 py-2 text-right">ConsultFlex</th>
                        <th className="px-3 py-2 text-right">Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(closingPreviewReport?.tenantBreakdown || []).map((item) => {
                        const extrasTotal =
                          Number(item.values?.users || 0)
                          + Number(item.values?.whatsappUsers || 0)
                          + Number(item.values?.messages || 0)
                          + Number(item.values?.marketingMessages || 0);
                        return (
                          <tr key={item.tenantId} className="hover:bg-slate-50/70">
                            <td className="px-3 py-2">
                              <p className="text-[12px] font-bold text-slate-800">{item.tenantName || item.tenantId}</p>
                              <p className="text-[10px] text-slate-500">{item.reason || '-'}</p>
                            </td>
                            <td className="px-3 py-2 text-[11px] font-bold uppercase">
                              {item.status === 'with_charge' ? 'Com cobranca' : item.status === 'without_charge' ? 'Sem cobranca' : 'Erro'}
                            </td>
                            <td className="px-3 py-2 text-right text-[12px] font-semibold">{Number(item.consultflex?.basic || 0)}</td>
                            <td className="px-3 py-2 text-right text-[12px] font-semibold">{Number(item.consultflex?.complete || 0)}</td>
                            <td className="px-3 py-2 text-right text-[12px] font-semibold">{Number(item.consultflex?.failed || 0)}</td>
                            <td className="px-3 py-2 text-right text-[12px] font-semibold">{formatCurrency(extrasTotal)}</td>
                            <td className="px-3 py-2 text-right text-[12px] font-semibold" title={`${item.autentique?.uso ?? 0} enviados, ${item.autentique?.franquia ?? '—'} inclusos, ${item.autentique?.excedentes ?? 0} excedentes`}>
                              {formatCurrency(Number(item.values?.autentique || 0))}
                            </td>
                            <td className="px-3 py-2 text-right text-[12px] font-semibold">{formatCurrency(Number(item.values?.consultflexTotal || 0))}</td>
                            <td className="px-3 py-2 text-right text-[12px] font-black text-[#2f4a66]">{formatCurrency(Number(item.values?.total || 0))}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {tenantToDelete && (
        <div className="fixed inset-0 z-[120] flex items-center justify-center p-4 bg-slate-900/65 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-3xl border border-red-200 bg-white shadow-2xl overflow-hidden">
            <div className="px-6 py-4 border-b border-red-100 bg-red-50/60">
              <p className="text-[10px] font-black uppercase tracking-[0.2em] text-red-500">Acao Irreversivel</p>
              <h3 className="text-lg font-black text-slate-900 mt-1">Excluir vidracaria definitivamente</h3>
              <p className="text-[12px] text-slate-600 mt-1">
                Remove os dados do tenant, incluindo pedidos aprovados e anexos, e apaga as contas Auth vinculadas exclusivamente a ele. Contas de suporte e contas com outro vínculo são preservadas.
              </p>
            </div>

            <div className="px-6 py-5 space-y-4">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm">
                <p><strong>Nome:</strong> {tenantToDelete.nome}</p>
                <p><strong>Slug:</strong> /{tenantToDelete.slug}</p>
                <p><strong>ID:</strong> {tenantToDelete.id}</p>
              </div>

              <div className={`rounded-xl border p-3 text-sm ${
                deletePreviewError || (deletePreview && !deletePreview.eligible)
                  ? 'border-red-200 bg-red-50 text-red-800'
                  : 'border-amber-200 bg-amber-50 text-amber-900'
              }`}>
                {isLoadingDeletePreview ? (
                  <p className="flex items-center gap-2"><Loader2 size={15} className="animate-spin" /> Verificando trial, pagamentos e dados relacionados...</p>
                ) : deletePreviewError ? (
                  <p>{deletePreviewError}</p>
                ) : deletePreview && !deletePreview.eligible ? (
                  <p>{deletePreview.reason || 'Este tenant não está elegível para exclusão.'}</p>
                ) : deletePreview?.eligible ? (
                  <>
                    <p className="font-bold">Prévia da exclusão</p>
                    <p className="mt-1">
                      {Number(deletePreview.registrosIdentificados || 0).toLocaleString('pt-BR')} registros
                      {' '}em {Object.keys(deletePreview.tabelas || {}).length.toLocaleString('pt-BR')} tabelas.
                    </p>
                    <p className="mt-1">
                      {Number(deletePreview.contasAuthIdentificadas || 0).toLocaleString('pt-BR')} contas Auth exclusivas também serão removidas.
                    </p>
                    <p className="mt-1 text-xs">Assinatura e pagamentos foram verificados; arquivos e cobranças canceladas também serão removidos.</p>
                  </>
                ) : (
                  <p>A prévia ainda não está disponível. Aguarde a verificação antes de confirmar.</p>
                )}
              </div>

              <label className="block space-y-2">
                <span className="text-[11px] font-black uppercase tracking-[0.14em] text-slate-500">
                  Digite o ID completo do tenant para confirmar
                </span>
                <input
                  type="text"
                  value={deleteTenantConfirmInput}
                  onChange={(e) => setDeleteTenantConfirmInput(e.target.value)}
                  placeholder="Cole o ID exibido acima"
                  className="w-full bg-white border border-slate-300 rounded-xl px-4 h-[44px] text-sm focus:outline-none focus:ring-2 focus:ring-red-200 focus:border-red-400"
                />
              </label>

              <p className="text-[11px] font-black uppercase tracking-[0.14em] text-slate-500">
                Digite exatamente a frase abaixo para confirmar
              </p>
              <p className="rounded-lg bg-slate-100 px-3 py-2 text-[11px] font-black uppercase tracking-[0.14em] text-slate-700">
                {REQUIRED_DELETE_CONFIRMATION}
              </p>
              <input
                type="text"
                value={deleteConfirmInput}
                onChange={(e) => setDeleteConfirmInput(e.target.value)}
                placeholder="Digite a frase de confirmacao"
                className="w-full bg-white border border-slate-300 rounded-xl px-4 h-[44px] text-sm focus:outline-none focus:ring-2 focus:ring-red-200 focus:border-red-400"
              />
            </div>

            <div className="px-6 py-4 border-t border-slate-100 bg-slate-50/60 flex items-center justify-end gap-3">
              <button
                onClick={() => {
                  setTenantToDelete(null);
                  setDeleteConfirmInput('');
                  setDeleteTenantConfirmInput('');
                  setIsLoadingDeletePreview(false);
                }}
                disabled={isDeletingTenant}
                className="px-4 py-2 text-[11px] font-black uppercase tracking-[0.12em] text-slate-500 disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                onClick={handleDeleteTenant}
                disabled={
                  isDeletingTenant
                  || isLoadingDeletePreview
                  || !deletePreview?.eligible
                  || !Number.isSafeInteger(deletePreview.registrosIdentificados)
                  || !Number.isSafeInteger(deletePreview.contasAuthIdentificadas)
                  || deleteConfirmInput.trim().toUpperCase() !== REQUIRED_DELETE_CONFIRMATION
                  || deleteTenantConfirmInput.trim().toLowerCase() !== tenantToDelete.id.toLowerCase()
                }
                className="inline-flex items-center gap-2 rounded-xl bg-red-600 px-4 py-2 text-[11px] font-black uppercase tracking-[0.12em] text-white hover:bg-red-700 disabled:opacity-50"
              >
                {isDeletingTenant ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
                Excluir Definitivamente
              </button>
            </div>
          </div>
        </div>
      )}

      {showAuthCleanupModal && (
        <div className="fixed inset-0 z-[125] flex items-center justify-center p-4 bg-slate-900/65 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-3xl border border-amber-200 bg-white shadow-2xl overflow-hidden">
            <div className="px-6 py-4 border-b border-amber-100 bg-amber-50/60">
              <p className="text-[10px] font-black uppercase tracking-[0.2em] text-amber-600">Manutencao Auth</p>
              <h3 className="text-lg font-black text-slate-900 mt-1">Remover usuario orfao do Auth</h3>
              <p className="text-[12px] text-slate-600 mt-1">
                Use esta acao quando a vidracaria ja foi apagada, mas o usuario ficou preso por referencias legadas no banco.
              </p>
            </div>

            <div className="px-6 py-5 space-y-4">
              <label className="block">
                <span className="text-[11px] font-black uppercase tracking-[0.14em] text-slate-500">User ID do Supabase Auth</span>
                <input
                  type="text"
                  value={orphanAuthUserId}
                  onChange={(e) => setOrphanAuthUserId(e.target.value)}
                  placeholder="Cole aqui o UUID do usuario"
                  className="mt-2 w-full bg-white border border-slate-300 rounded-xl px-4 h-[44px] text-sm focus:outline-none focus:ring-2 focus:ring-amber-200 focus:border-amber-400"
                />
              </label>
              <p className="text-[11px] text-slate-500 leading-relaxed">
                A rotina limpa referencias legadas em pessoas e conversas do WhatsApp antes de tentar excluir o usuario no Auth.
              </p>
            </div>

            <div className="px-6 py-4 border-t border-slate-100 bg-slate-50/60 flex items-center justify-end gap-3">
              <button
                onClick={() => {
                  setShowAuthCleanupModal(false);
                  setOrphanAuthUserId('');
                }}
                disabled={isCleaningAuthUser}
                className="px-4 py-2 text-[11px] font-black uppercase tracking-[0.12em] text-slate-500 disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                onClick={() => {
                  void handleCleanupAuthUser();
                }}
                disabled={isCleaningAuthUser || !orphanAuthUserId.trim()}
                className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-4 py-2 text-[11px] font-black uppercase tracking-[0.12em] text-white hover:bg-amber-600 disabled:opacity-50"
              >
                {isCleaningAuthUser ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
                Remover do Auth
              </button>
            </div>
          </div>
        </div>
      )}

      {showGlassUsersModal && (
        <div className="fixed inset-0 z-[123] flex items-center justify-center p-2 bg-slate-900/65 backdrop-blur-sm">
          <div className="w-[calc(100vw-1rem)] max-w-[1600px] max-h-[94vh] overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl flex flex-col">
            <div className="px-6 py-4 border-b border-slate-100 bg-slate-50/70 flex items-center justify-between gap-4">
              <div>
                <p className="text-[10px] font-black uppercase tracking-[0.2em] text-blue-600">Usuarios 791glass</p>
                <h3 className="text-lg font-black text-slate-900 mt-1">Todos os usuários do 791Glass</h3>
                <p className="text-[12px] text-slate-600 mt-1">
                  Inclui contas sem vidraçaria, não verificadas e técnicas de suporte/chat.
                </p>
              </div>
              <button
                onClick={() => setShowGlassUsersModal(false)}
                className="rounded-lg border border-slate-200 p-2 text-slate-500 hover:bg-slate-100 transition"
                aria-label="Fechar"
              >
                <X size={18} />
              </button>
            </div>

            <div className="px-6 py-4 border-b border-slate-100 bg-white flex flex-col gap-3">
              <div className="flex flex-col md:flex-row gap-3 md:items-center md:justify-between">
                <div className="relative flex-1 max-w-xl">
                  <Search className="absolute left-3 top-2.5 text-slate-400" size={18} />
                  <input
                    type="text"
                    placeholder="Buscar por nome, email, vidracaria, perfil ou user ID..."
                    value={glassUsersSearch}
                    onChange={(e) => setGlassUsersSearch(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-100 rounded-lg pl-10 pr-4 h-[40px] text-sm focus:outline-none focus:ring-2 focus:ring-blue-100"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-black uppercase tracking-[0.14em] text-slate-400">
                    {filteredGlassUsers.length} usuario(s)
                  </span>
                  <button
                    onClick={() => fetchGlassUsers()}
                    className="bg-white border border-slate-200 text-slate-600 px-3 py-2 rounded-lg text-sm font-bold flex items-center gap-2 hover:bg-slate-50 transition-all"
                  >
                    <RefreshCw size={15} className={glassUsersLoading ? 'animate-spin' : ''} /> Atualizar
                  </button>
                </div>
              </div>

              <div className="flex flex-col md:flex-row gap-3 md:items-center">
                <select
                  value={glassUsersTenantFilter}
                  onChange={(e) => setGlassUsersTenantFilter(e.target.value)}
                  className="h-[40px] rounded-lg border border-slate-200 bg-white px-3 text-sm font-bold text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-100"
                >
                  <option value="all">Todas as vidracarias</option>
                  {glassUsersTenantOptions.map((option) => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </select>

                <select
                  value={glassUsersStatusFilter}
                  onChange={(e) => setGlassUsersStatusFilter(e.target.value as 'all' | 'active' | 'inactive' | 'no-profile' | 'tenant-inactive' | 'unverified')}
                  className="h-[40px] rounded-lg border border-slate-200 bg-white px-3 text-sm font-bold text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-100"
                >
                  <option value="all">Todos os status</option>
                  <option value="active">Usuarios ativos</option>
                  <option value="inactive">Usuarios inativos</option>
                  <option value="no-profile">Usuários sem perfil</option>
                  <option value="tenant-inactive">Vidracaria inativa/excluida</option>
                  <option value="unverified">E-mail não verificado</option>
                </select>

                <select
                  value={glassUsersSort}
                  onChange={(e) => setGlassUsersSort(e.target.value as
                    | 'last-access-desc'
                    | 'last-access-asc'
                    | 'name-asc'
                    | 'tenant-asc'
                    | 'created-asc'
                    | 'created-desc')}
                  className="h-[40px] rounded-lg border border-slate-200 bg-white px-3 text-sm font-bold text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-100"
                >
                  <option value="last-access-desc">Ultimo acesso: mais recente</option>
                  <option value="last-access-asc">Ultimo acesso: mais antigo</option>
                  <option value="created-asc">Conta criada: mais antiga</option>
                  <option value="created-desc">Conta criada: mais recente</option>
                  <option value="name-asc">Nome do usuario</option>
                  <option value="tenant-asc">Nome da vidracaria</option>
                </select>
              </div>
            </div>

            <div className="flex-1 overflow-auto">
              {glassUsersError && (
                <div className="m-6 bg-red-50 border border-red-200 rounded-xl p-3 text-sm text-red-700 font-medium">
                  {glassUsersError}
                </div>
              )}

              {glassUsersLoading ? (
                <div className="px-6 py-16 text-center text-slate-400">
                  <RefreshCw className="animate-spin mx-auto mb-2" size={24} />
                  Carregando usuarios do 791glass...
                </div>
              ) : filteredGlassUsers.length === 0 ? (
                <div className="px-6 py-16 text-center text-slate-400">
                  Nenhum usuario encontrado.
                </div>
              ) : (
                <table className="w-full text-left border-collapse min-w-[1260px]">
                  <thead>
                    <tr className="bg-slate-50/60 border-b border-slate-100 text-slate-500">
                      <th className="px-4 py-3 text-[10px] uppercase tracking-widest whitespace-nowrap">Usuario</th>
                      <th className="px-4 py-3 text-[10px] uppercase tracking-widest whitespace-nowrap">Vidracaria</th>
                      <th className="px-4 py-3 text-[10px] uppercase tracking-widest whitespace-nowrap">Perfil</th>
                      <th className="px-4 py-3 text-[10px] uppercase tracking-widest whitespace-nowrap">Status</th>
                      <th className="px-4 py-3 text-[10px] uppercase tracking-widest whitespace-nowrap">Ultimo Acesso</th>
                      <th className="px-4 py-3 text-[10px] uppercase tracking-widest whitespace-nowrap">Conta Criada</th>
                      <th className="px-4 py-3 text-[10px] uppercase tracking-widest whitespace-nowrap">User ID</th>
                      <th className="px-4 py-3 text-[10px] uppercase tracking-widest text-center whitespace-nowrap">Acoes</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredGlassUsers.map((user) => (
                      <tr key={user.userId} className="border-b border-slate-100 hover:bg-slate-50/50">
                        <td className="px-4 py-3 align-top">
                          <div className="text-sm font-bold text-slate-800">{user.nomeExibicao || user.pessoaNome || 'Sem nome'}</div>
                          <div className="text-xs text-slate-500 mt-0.5">{user.email || 'E-mail nao encontrado'}</div>
                          {user.contaTecnica && (
                            <div className="text-[10px] font-black uppercase tracking-[0.12em] text-amber-700 mt-1">Conta técnica de suporte/chat</div>
                          )}
                          {user.pessoaNome && user.pessoaNome !== user.nomeExibicao && (
                            <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-slate-400 mt-1">
                              Pessoa: {user.pessoaNome}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 align-top">
                          <div className="text-sm font-bold text-slate-800">{user.vidracariaNome}</div>
                          <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-slate-400 mt-1">
                            {user.vidracariaSlug ? `/${user.vidracariaSlug}` : 'Sem slug'}
                          </div>
                          {(!user.vidracariaExiste || user.vidracariaAtiva === false) && (
                            <div className="mt-1 inline-flex rounded-full bg-red-100 px-2 py-1 text-[10px] font-black uppercase tracking-[0.12em] text-red-700">
                              {!user.vidracariaId ? 'SEM VIDRACARIA' : !user.vidracariaExiste ? 'VIDRACARIA EXCLUIDA' : 'VIDRACARIA INATIVA'}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 align-top text-sm text-slate-700 font-semibold whitespace-nowrap">
                          {user.perfilId || 'sem perfil'}
                          {user.isMaster && (
                            <div className="text-[10px] font-black uppercase tracking-[0.12em] text-amber-600 mt-1">MASTER</div>
                          )}
                        </td>
                        <td className="px-4 py-3 align-top whitespace-nowrap">
                          <span className={`inline-flex rounded-full px-2 py-1 text-[10px] font-black uppercase tracking-wide ${!user.possuiPerfil ? 'bg-slate-100 text-slate-700' : user.ativo ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-700'}`}>
                            {!user.possuiPerfil ? 'SEM PERFIL' : user.ativo ? 'ATIVO' : 'INATIVO'}
                          </span>
                          {user.emailConfirmado === false && (
                            <div className="text-[10px] font-black uppercase tracking-[0.12em] text-amber-700 mt-1">E-mail não verificado</div>
                          )}
                          {!user.authExiste && (
                            <div className="text-[10px] font-black uppercase tracking-[0.12em] text-red-500 mt-1">Sem conta no Auth</div>
                          )}
                          {(!user.vidracariaExiste || user.vidracariaAtiva === false) && (
                            <div className="text-[10px] font-black uppercase tracking-[0.12em] text-red-500 mt-1">
                              {!user.vidracariaExiste ? 'USUARIO ORFAO' : 'TENANT BLOQUEADO'}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 align-top text-sm text-slate-600 whitespace-nowrap">
                          {user.lastSignInAt ? new Date(user.lastSignInAt).toLocaleString('pt-BR') : 'Nunca'}
                        </td>
                        <td className="px-4 py-3 align-top text-sm text-slate-600 whitespace-nowrap">
                          {user.createdAt ? new Date(user.createdAt).toLocaleString('pt-BR') : '—'}
                        </td>
                        <td className="px-4 py-3 align-top">
                          <div className="text-[11px] font-mono text-slate-600 break-all max-w-[280px]">{user.userId}</div>
                        </td>
                        <td className="px-4 py-3 align-top text-center whitespace-nowrap">
                          <button
                            type="button"
                            onClick={async () => {
                              setShowAuthCleanupModal(false);
                              setOrphanAuthUserId(user.userId);
                              await handleCleanupAuthUser(user.userId, user.contaTecnica);
                              await fetchGlassUsers();
                            }}
                            disabled={isCleaningAuthUser || !user.authExiste}
                            className="inline-flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[10px] font-black uppercase tracking-[0.12em] text-red-700 hover:bg-red-100 disabled:opacity-50"
                          >
                            {isCleaningAuthUser && orphanAuthUserId.trim() === user.userId ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />}
                            Remover do Auth
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal de Configuração de Módulos (Migrado do 791glass) */}
      {selectedVidracaria && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-[700px] flex flex-col max-h-[90vh] overflow-hidden animate-in zoom-in-95 duration-200">
            
            <div className="flex items-center justify-between p-6 border-b border-slate-100 bg-slate-50/50 shrink-0">
              <div>
                <h2 className="text-lg font-bold text-slate-800 uppercase tracking-tight">Configurar Acessos</h2>
                <p className="text-[13px] text-slate-500 font-medium mt-1 text-slate-500">
                  Ajustando módulos para <span className="text-[#3b597b]">{selectedVidracaria.nome}</span>
                </p>
              </div>
              <button 
                onClick={() => setSelectedVidracaria(null)}
                className="w-8 h-8 flex items-center justify-center rounded-full bg-slate-100 text-slate-500 hover:bg-slate-200 transition-colors"
              >
                ✕
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-8 text-slate-900">
              <div className="flex flex-col gap-4">
                <div className="bg-slate-50 p-4 rounded-xl border border-slate-100 flex items-center justify-between">
                  <label className="text-[12px] text-slate-700 uppercase tracking-wide">Total de Usuários</label>
                  <input 
                    type="number" 
                    value={modalUsers}
                    onChange={(e) => setModalUsers(Number(e.target.value))}
                    className="w-24 bg-white border border-slate-300 rounded-md px-3 h-[40px] focus:outline-none focus:border-[#3b597b] focus:ring-1 focus:ring-[#3b597b]" 
                  />
                </div>

                <div className="bg-emerald-50/50 p-4 rounded-xl border border-emerald-100 flex flex-col gap-4 text-slate-900">
                  <h3 className="text-[11px] text-emerald-700 uppercase tracking-wider flex items-center gap-1.5">
                    <MessageCircle size={14} /> Integração WhatsApp
                  </h3>
                  <div className="flex flex-wrap items-center gap-6">
                    <div className="flex items-center gap-3">
                      <label className="text-[12px] text-slate-700 uppercase tracking-wide">Aparelhos</label>
                      <input 
                        type="number" 
                        value={modalWppUsers}
                        onChange={(e) => setModalWppUsers(Number(e.target.value))}
                        className="w-20 bg-white border border-emerald-200 rounded-md px-3 h-[40px] focus:outline-none focus:border-emerald-500" 
                      />
                    </div>
                    <div className="flex items-center gap-3">
                      <label className="text-[12px] text-slate-700 uppercase tracking-wide">Limite Msgs</label>
                      <input 
                        type="number" 
                        value={modalWpp}
                        onChange={(e) => setModalWpp(Number(e.target.value))}
                        className="w-24 bg-white border border-emerald-200 rounded-md px-3 h-[40px] focus:outline-none focus:border-emerald-500" 
                      />
                    </div>
                  </div>
                </div>
              </div>

              <div>
                <h3 className="text-[11px] text-slate-400 uppercase tracking-wider mb-3">Módulos Ativos</h3>
                <div className="space-y-3">
                  {modules.filter(m => !m.parent_slug).map(parent => {
                    const children = modules.filter(m => m.parent_slug === parent.slug);
                    const isExpanded = expandedCards[parent.id] !== false;
                    const isParentChecked = modalModules.includes(parent.id) || !!(parent.slug && modalModules.includes(parent.slug));

                    return (
                      <div key={parent.id} className="border border-slate-200 rounded-lg overflow-hidden">
                        <div className="flex items-center justify-between p-3 bg-slate-50/50 border-b border-slate-100">
                          <label className="flex items-center gap-3 flex-1 cursor-pointer">
                            <input 
                              type="checkbox" 
                              checked={isParentChecked}
                              onChange={() => toggleModule(parent)}
                              className="w-4 h-4 rounded border-slate-300 text-[#3b597b]"
                            />
                            <span className="text-[13px] uppercase tracking-wide">{parent.nome}</span>
                          </label>
                          {children.length > 0 && (
                            <button onClick={() => setExpandedCards(prev => ({ ...prev, [parent.id]: !isExpanded }))}>
                              {isExpanded ? <ChevronDown size={18} /> : <ChevronRight size={18} />}
                            </button>
                          )}
                        </div>

                        {children.length > 0 && isExpanded && (
                          <div className="p-2 grid grid-cols-2 gap-1 bg-white">
                            {children.map(child => {
                              const isChildChecked = modalModules.includes(child.id) || !!(child.slug && modalModules.includes(child.slug));
                              return (
                                <label key={child.id} className="flex items-center gap-3 p-2 hover:bg-slate-50 rounded-lg cursor-pointer">
                                  <input 
                                    type="checkbox" 
                                    checked={isChildChecked}
                                    onChange={() => toggleModule(child)}
                                    className="w-3.5 h-3.5 rounded border-slate-300 text-[#3b597b]"
                                  />
                                  <span className="text-[12px] text-slate-600">{child.nome}</span>
                                </label>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="p-4 border-t border-slate-100 bg-slate-50 flex items-center justify-end gap-3 shrink-0">
              <button onClick={() => setSelectedVidracaria(null)} className="px-5 py-2 text-sm text-slate-500 uppercase">Cancelar</button>
              <button 
                onClick={handleSaveModal}
                disabled={saving}
                className="bg-[#3b597b] text-white px-6 py-2 rounded-lg text-sm flex items-center gap-2"
              >
                {saving ? <RefreshCw className="animate-spin" size={16} /> : <Check size={16} />}
                SALVAR ALTERAÇÕES
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
