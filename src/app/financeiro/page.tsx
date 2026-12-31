"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import BankImportPanel, { isTransferCategoryName } from "@/components/BankImportPanel";
import { useSearchParams } from "next/navigation";
import { createSupabaseBrowser } from "@/lib/supabase-browser";
import { holdingAuthFetch } from "@/lib/holding-auth-fetch";
import OverageSettleModal from "@/components/OverageSettleModal";
import {
  Calendar,
  CheckCircle2,
  CreditCard,
  Filter,
  Loader2,
  Pencil,
  Plus,
  Printer,
  Receipt,
  Search,
  Trash2,
  Wallet,
  X,
} from "lucide-react";

type FinanceType = "revenue" | "expense";
type FinanceStatus = "paid" | "pending" | "cancelled";

const statusLabel = (status: FinanceStatus) => status === "paid" ? "Pago" : status === "cancelled" ? "Abonado" : "Pendente";
const statusBadgeClass = (status: FinanceStatus) => status === "paid" ? "bg-emerald-50 text-emerald-700" : status === "cancelled" ? "bg-slate-100 text-slate-500" : "bg-amber-50 text-amber-700";
const isOverageRecord = (record: { metadata?: Record<string, unknown> | null }) => String(record.metadata?.kind || "") === "overage";
type Section = "records" | "payable" | "receivable" | "fluxo";
type DifferenceHandling = "adjust" | "keep_open";
type PeriodFilter = "dia" | "semana" | "quinzena" | "mes" | "trimestre" | "semestre" | "ano";

type SourceKind = "all" | "account" | "card" | "external";

interface FinanceRecord {
  id: string;
  type: FinanceType;
  value: number;
  description: string;
  documento?: string | null;
  tenant_name?: string | null;
  category: string;
  status: FinanceStatus;
  created_at: string;
  payment_method?: string;
  bank_account_id?: string | null;
  bank_id?: string | null;
  metadata?: Record<string, any> | null;
  recurring_period?: string | null;
  is_recurring?: boolean;
  payment_link?: string | null;
  source_id?: string;
  source_label?: string;
  source_kind?: SourceKind;
}

interface BankCard {
  id: string;
  account_id: string;
  name: string;
  brand?: string;
  card_type?: string;
  last_digits?: string;
  credit_limit?: number;
  current_balance?: number;
}

interface BankAccount {
  id: string;
  name: string;
  bank_name?: string;
  agency?: string;
  account_number?: string;
  balance?: number;
  cards?: BankCard[];
}

interface Category {
  id: string;
  name: string;
  type: FinanceType;
  parent_id?: string | null;
}

interface SourceOption {
  id: string;
  kind: SourceKind;
  label: string;
  details?: string;
  amount: number;
  accountId?: string;
  cardId?: string;
}

const periodOptions: PeriodFilter[] = ["dia", "semana", "quinzena", "mes", "trimestre", "semestre", "ano"];
const paymentMethods = ["Pix", "Boleto", "CartaoCredito", "CartaoDebito", "Asaas", "Dinheiro", "Transferencia"];
const FINANCE_MANAGE_PAID_RECORDS_PERMISSION = "action.finance.manage_paid_records";

function formatCurrency(value: number) {
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
  }).format(Number.isFinite(value) ? value : 0);
}

function formatDate(value?: string) {
  if (!value) return "--";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "--";
  return date.toLocaleDateString("pt-BR");
}

function startOfDay(date: Date) {
  const out = new Date(date);
  out.setHours(0, 0, 0, 0);
  return out;
}

function endOfDay(date: Date) {
  const out = new Date(date);
  out.setHours(23, 59, 59, 999);
  return out;
}

function toDateInput(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function getPeriodLabel(period: PeriodFilter) {
  const labels: Record<PeriodFilter, string> = {
    dia: "Hoje",
    semana: "Semana",
    quinzena: "Quinzena",
    mes: "Mes",
    trimestre: "Trimestre",
    semestre: "Semestre",
    ano: "Ano",
  };
  return labels[period];
}

function getRangeByPeriod(period: PeriodFilter) {
  const now = new Date();
  const start = new Date(now);

  if (period === "dia") start.setDate(now.getDate());
  if (period === "semana") start.setDate(now.getDate() - 6);
  if (period === "quinzena") start.setDate(now.getDate() - 14);
  if (period === "mes") start.setDate(now.getDate() - 29);
  if (period === "trimestre") start.setDate(now.getDate() - 89);
  if (period === "semestre") start.setDate(now.getDate() - 179);
  if (period === "ano") start.setDate(now.getDate() - 364);

  return {
    start: toDateInput(startOfDay(start)),
    end: toDateInput(endOfDay(now)),
  };
}

function signedValue(record: FinanceRecord) {
  return record.type === "revenue" ? Number(record.value || 0) : -Number(record.value || 0);
}

function formatCurrencyInput(value: string) {
  const digits = value.replace(/\D/g, "");
  if (!digits) return "";
  const amount = Number(digits) / 100;
  return new Intl.NumberFormat("pt-BR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

function parseCurrencyInput(value: string) {
  const digits = value.replace(/\D/g, "");
  if (!digits) return "";
  return (Number(digits) / 100).toFixed(2);
}

function getDisplayDescription(record: FinanceRecord) {
  const tenantName = record.tenant_name || (record.metadata && typeof record.metadata === "object" ? record.metadata?.tenant_name : null);
  const description = String(record.description || "");

  if (!tenantName) {
    return description
      .replace(/\s*-\s*Tenant:\s*/gi, " - ")
      .replace(/\bTenant:\s*/gi, "")
      .trim();
  }

  return description
    .replace(/Tenant:\s*[0-9a-f-]+/gi, String(tenantName))
    .replace(/\s*-\s*Tenant:\s*/gi, " - ")
    .replace(/\bTenant:\s*/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function isCreditCard(card?: BankCard | null) {
  return String(card?.card_type || "").toLowerCase().includes("credit") || Number(card?.credit_limit || 0) > 0;
}

export default function FinancePage() {
  const searchParams = useSearchParams();
  const supabase = useMemo(() => createSupabaseBrowser(), []);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [settling, setSettling] = useState(false);
  const [printing, setPrinting] = useState(false);

  const [records, setRecords] = useState<FinanceRecord[]>([]);
  const [accounts, setAccounts] = useState<BankAccount[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [permissionCodes, setPermissionCodes] = useState<Set<string>>(new Set());
  const [unrestrictedFallback, setUnrestrictedFallback] = useState(true);

  const [activeSection, setActiveSection] = useState<Section>("records");
  const [filter, setFilter] = useState<"all" | "revenue" | "expense">("all");
  const [searchTerm, setSearchTerm] = useState("");

  const [flowPeriod, setFlowPeriod] = useState<PeriodFilter>("dia");
  const [flowDateStart, setFlowDateStart] = useState(() => toDateInput(startOfDay(new Date())));
  const [flowDateEnd, setFlowDateEnd] = useState(() => toDateInput(endOfDay(new Date())));

  const [openPeriod, setOpenPeriod] = useState<PeriodFilter>("mes");
  const [openDateStart, setOpenDateStart] = useState(() => getRangeByPeriod("mes").start);
  const [openDateEnd, setOpenDateEnd] = useState(() => getRangeByPeriod("mes").end);

  const [sourceDropdownOpen, setSourceDropdownOpen] = useState(false);
  const [selectedSourceIds, setSelectedSourceIds] = useState<string[]>(["all"]);

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingRecord, setEditingRecord] = useState<FinanceRecord | null>(null);

  const [isSettleModalOpen, setIsSettleModalOpen] = useState(false);
  const [settleRecord, setSettleRecord] = useState<FinanceRecord | null>(null);
  const [overageSettleRecord, setOverageSettleRecord] = useState<FinanceRecord | null>(null);
  const [undoingStatement, setUndoingStatement] = useState(false);

  const [form, setForm] = useState({
    type: "expense" as FinanceType,
    description: "",
    documento: "",
    value: "",
    valueDisplay: "",
    categoryId: "",
    subcategoryId: "",
    sourceId: "",
    status: "paid" as FinanceStatus,
    date: toDateInput(new Date()),
    payrollPaymentDate: "",
    is_recurring: false,
    recurring_period: "monthly",
  });

  const [settleForm, setSettleForm] = useState({
    paidAmount: "",
    bankAccountId: "",
    paymentMethod: "Pix",
    differenceHandling: "adjust" as DifferenceHandling,
  });

  const accountById = useMemo(() => {
    const map = new Map<string, BankAccount>();
    accounts.forEach((acc) => map.set(acc.id, acc));
    return map;
  }, [accounts]);

  const cardById = useMemo(() => {
    const map = new Map<string, BankCard & { account: BankAccount }>();
    accounts.forEach((acc) => {
      (acc.cards || []).forEach((card) => map.set(card.id, { ...card, account: acc }));
    });
    return map;
  }, [accounts]);

  const getCardSpentAmount = (card?: BankCard | null, records: FinanceRecord[] = normalizedRecords) => {
    if (!card) return 0;

    return records.reduce((sum, record: any) => {
      const recordCardId = String(record?.metadata?.card_id || '');
      if (recordCardId !== card.id) return sum;
      if (record.type !== 'expense') return sum;

      const cardStatementReference = String(record?.metadata?.card_statement_reference || '');
      const cardStatementGenerated = Boolean(record?.metadata?.card_statement_generated);

      if (record.status === 'paid' && !cardStatementReference) {
        return sum + Number(record.value || 0);
      }

      if (record.status === 'pending' && cardStatementGenerated) {
        return sum + Number(record.value || 0);
      }

      return sum;
    }, 0);
  };

  const getCardAvailableLimit = (card?: BankCard | null, records: FinanceRecord[] = normalizedRecords) => {
    const limit = Number(card?.credit_limit || 0);
    return Number((limit - getCardSpentAmount(card, records)).toFixed(2));
  };

  const findAsaasAccount = (record: FinanceRecord) => {
    const metadata = (record.metadata && typeof record.metadata === "object") ? record.metadata : {};
    const candidateValues = [
      record.bank_id,
      record.payment_method,
      metadata?.bank_id,
      metadata?.bank_name,
      metadata?.source,
      metadata?.account_name,
    ]
      .map((value) => String(value || "").trim())
      .filter(Boolean);

    const normalizedCandidates = candidateValues.map((value) => value.toLowerCase());
    return accounts.find((account) => {
      const accountName = `${account.bank_name || ""} ${account.name || ""}`.toLowerCase();
      if (/asaas/.test(accountName)) return true;
      return normalizedCandidates.some((candidate) => candidate === "asaas" || candidate.includes("asaas")) && /asaas/.test(accountName);
    }) || null;
  };

  const resolveSourceForRecord = (record: FinanceRecord): { id: string; label: string; kind: SourceKind } => {
    const metadata = (record.metadata && typeof record.metadata === "object") ? record.metadata : {};
    const cardId = metadata?.card_id ? String(metadata.card_id) : "";

    if (cardId && cardById.has(cardId)) {
      const card = cardById.get(cardId)!;
      return {
        id: `card:${cardId}`,
        label: `${card.account.bank_name || "Banco"} - ${card.name}`,
        kind: "card",
      };
    }

    const bankAccountId = record.bank_account_id ? String(record.bank_account_id) : "";
    if (bankAccountId && accountById.has(bankAccountId)) {
      const account = accountById.get(bankAccountId)!;
      return {
        id: `account:${bankAccountId}`,
        label: `${account.bank_name || "Banco"} - ${account.name}`,
        kind: "account",
      };
    }

    const asaasAccount = findAsaasAccount(record);
    if (asaasAccount) {
      return {
        id: `account:${asaasAccount.id}`,
        label: `${asaasAccount.bank_name || "Banco"} - ${asaasAccount.name}`,
        kind: "account",
      };
    }

    const external = record.bank_id || metadata?.bank_id || record.payment_method || "Sem conta";
    return {
      id: `external:${String(external)}`,
      label: String(external),
      kind: "external",
    };
  };

  const normalizedRecords = useMemo(() => {
    return records.map((record) => {
      const source = resolveSourceForRecord(record);
      return {
        ...record,
        source_id: source.id,
        source_label: source.label,
        source_kind: source.kind,
      };
    });
  }, [records, accountById, cardById]);

  const sourceOptions = useMemo<SourceOption[]>(() => {
    const accountAdjustments = new Map<string, number>();
    const cardAdjustments = new Map<string, number>();
    const externalAdjustments = new Map<string, number>();

    normalizedRecords
      .filter((record) => record.status === "paid")
      .forEach((record) => {
        const signed = signedValue(record);
        if (record.source_kind === "card" && record.source_id?.startsWith("card:")) {
          const cardId = record.source_id.replace("card:", "");
          cardAdjustments.set(cardId, Number(cardAdjustments.get(cardId) || 0) + signed);
          return;
        }

        if (record.source_kind === "account" && record.source_id?.startsWith("account:")) {
          const accountId = record.source_id.replace("account:", "");
          accountAdjustments.set(accountId, Number(accountAdjustments.get(accountId) || 0) + signed);
          return;
        }

        if (record.source_kind === "external" && record.source_id) {
          externalAdjustments.set(record.source_id, Number(externalAdjustments.get(record.source_id) || 0) + signed);
        }
      });

    const accountSources: SourceOption[] = accounts.map((acc) => ({
      id: `account:${acc.id}`,
      kind: "account",
      label: `${acc.bank_name || "Banco"} - ${acc.name}`,
      details: [acc.agency ? `Ag. ${acc.agency}` : null, acc.account_number ? `Conta ${acc.account_number}` : null].filter(Boolean).join(" | "),
      amount: Number(acc.balance || 0) + Number(accountAdjustments.get(acc.id) || 0),
      accountId: acc.id,
    }));

    const cardSources: SourceOption[] = accounts.flatMap((acc) => (acc.cards || []).map((card) => ({
      id: `card:${card.id}`,
      kind: "card" as const,
      label: `${acc.bank_name || "Banco"} - ${card.name}`,
      details: [card.card_type ? String(card.card_type).toUpperCase() : null, card.last_digits ? `•••• ${card.last_digits}` : null].filter(Boolean).join(" | "),
      amount: getCardAvailableLimit(card, normalizedRecords),
      accountId: acc.id,
      cardId: card.id,
    })));

    const allWithoutVirtual = [...accountSources, ...cardSources];
    const allAmount = allWithoutVirtual.reduce((sum, item) => sum + item.amount, 0);

    return [{ id: "all", kind: "all", label: "Todas as contas e cartoes", amount: allAmount }, ...allWithoutVirtual];
  }, [accounts, normalizedRecords]);

  const sourceById = useMemo(() => {
    const map = new Map<string, SourceOption>();
    sourceOptions.forEach((source) => map.set(source.id, source));
    return map;
  }, [sourceOptions]);

  const activeFlowSourceIds = useMemo(() => {
    if (selectedSourceIds.includes("all") || selectedSourceIds.length === 0) {
      return new Set(sourceOptions.filter((s) => s.id !== "all").map((s) => s.id));
    }
    return new Set(selectedSourceIds);
  }, [selectedSourceIds, sourceOptions]);

  const flowCurrentBalance = useMemo(() => {
    if (selectedSourceIds.includes("all") || selectedSourceIds.length === 0) {
      return sourceOptions.reduce((sum, source) => source.id === "all" ? sum : sum + source.amount, 0);
    }
    return selectedSourceIds.reduce((sum, id) => sum + Number(sourceById.get(id)?.amount || 0), 0);
  }, [selectedSourceIds, sourceById, sourceOptions]);

  const stats = useMemo(() => {
    // Transferências entre contas próprias só mudam o dinheiro de conta: ficam fora de receitas/despesas.
    const paid = normalizedRecords.filter((record) => record.status === "paid" && !isTransferCategoryName(record.category));
    const revenue = paid.filter((record) => record.type === "revenue").reduce((sum, r) => sum + Number(r.value || 0), 0);
    const expenses = paid.filter((record) => record.type === "expense").reduce((sum, r) => sum + Number(r.value || 0), 0);
    return {
      revenue,
      expenses,
      balance: flowCurrentBalance,
    };
  }, [normalizedRecords, flowCurrentBalance]);

  const filteredRecords = useMemo(() => {
    return normalizedRecords.filter((record) => {
      const matchesFilter =
        filter === "all" ||
        (filter === "revenue" && record.type === "revenue") ||
        (filter === "expense" && record.type === "expense");
      const text = `${getDisplayDescription(record)} ${record.category} ${record.source_label || ""}`.toLowerCase();
      const matchesSearch = text.includes(searchTerm.toLowerCase());
      return matchesFilter && matchesSearch;
    });
  }, [normalizedRecords, filter, searchTerm]);

  const openRecords = useMemo(() => {
    const kind = activeSection === "receivable" ? "receivable" : "payable";

    return normalizedRecords
      .filter((record) => record.status === "pending")
      .filter((record) => kind === "payable" ? record.type === "expense" : record.type === "revenue")
      .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
  }, [normalizedRecords, activeSection]);

  const flowRecords = useMemo(() => {
    const start = startOfDay(new Date(`${flowDateStart}T00:00:00`));
    const end = endOfDay(new Date(`${flowDateEnd}T00:00:00`));

    return normalizedRecords
      .filter((record) => record.status === "paid")
      .filter((record) => {
        const date = new Date(record.created_at);
        if (date < start || date > end) return false;
        return activeFlowSourceIds.has(record.source_id || "");
      })
      .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
  }, [normalizedRecords, flowDateStart, flowDateEnd, activeFlowSourceIds]);

  const flowIncoming = useMemo(
    () => flowRecords.filter((record) => record.type === "revenue" && !isTransferCategoryName(record.category)).reduce((sum, record) => sum + Number(record.value || 0), 0),
    [flowRecords]
  );
  const flowOutgoing = useMemo(
    () => flowRecords.filter((record) => record.type === "expense" && !isTransferCategoryName(record.category)).reduce((sum, record) => sum + Number(record.value || 0), 0),
    [flowRecords]
  );
  const flowTransfers = useMemo(
    () => flowRecords.filter((record) => isTransferCategoryName(record.category)).reduce((sum, record) => sum + signedValue(record), 0),
    [flowRecords]
  );
  const flowNet = useMemo(() => flowRecords.reduce((sum, record) => sum + signedValue(record), 0), [flowRecords]);
  const flowOpeningBalance = useMemo(() => Number((flowCurrentBalance - flowNet).toFixed(2)), [flowCurrentBalance, flowNet]);
  const flowClosingBalance = useMemo(() => Number((flowOpeningBalance + flowNet).toFixed(2)), [flowOpeningBalance, flowNet]);

  const flowRows = useMemo(() => {
    let running = flowOpeningBalance;
    return flowRecords.map((record) => {
      running += signedValue(record);
      return { record, running };
    });
  }, [flowRecords, flowOpeningBalance]);

  const cardSummary = useMemo(() => {
    const creditCards = accounts.flatMap((account) => account.cards || []).filter((card) => isCreditCard(card));
    const limit = creditCards.reduce((sum, card) => sum + Number(card.credit_limit || 0), 0);
    const spent = creditCards.reduce((sum, card) => sum + getCardSpentAmount(card, normalizedRecords), 0);

    return {
      limit,
      spent,
      available: Number((limit - spent).toFixed(2)),
    };
  }, [accounts, normalizedRecords]);

  const sourceLabelSummary = useMemo(() => {
    if (selectedSourceIds.includes("all") || selectedSourceIds.length === 0) return "Todas as contas e cartoes";
    return selectedSourceIds.map((id) => sourceById.get(id)?.label || id).join(" | ");
  }, [selectedSourceIds, sourceById]);

  const canManagePaidRecords = unrestrictedFallback || permissionCodes.has(FINANCE_MANAGE_PAID_RECORDS_PERMISSION);

  const getAccessToken = useCallback(async () => {
    const { data } = await supabase.auth.getSession();
    return data.session?.access_token || null;
  }, [supabase]);

  const fetchWithAuth = useCallback(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const token = await getAccessToken();
    const headers: HeadersInit = {
      ...(init.headers || {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    };

    return fetch(input, {
      ...init,
      headers,
    });
  }, [getAccessToken]);

  const loadData = async () => {
    setLoading(true);
    try {
      const token = await getAccessToken();
      const [recordsRes, accountsRes, categoriesRes] = await Promise.all([
        fetch("/api/system/finance-records", { cache: "no-store" }),
        holdingAuthFetch("/api/system/bank-accounts", { cache: "no-store" }),
        holdingAuthFetch("/api/system/categories", { cache: "no-store" }),
      ]);

      const recordsJson = await recordsRes.json();
      const accountsJson = await accountsRes.json();
      const categoriesJson = await categoriesRes.json();

      setRecords(recordsJson?.success ? recordsJson.records || [] : []);
      setAccounts(accountsJson?.success ? accountsJson.accounts || [] : []);
      setCategories(Array.isArray(categoriesJson) ? categoriesJson : []);

      if (token) {
        const meRes = await fetch("/api/admin/permissions/me", {
          cache: "no-store",
          headers: { Authorization: `Bearer ${token}` },
        });

        if (meRes.ok) {
          const meJson = await meRes.json();
          setPermissionCodes(new Set(Array.isArray(meJson?.permissionCodes) ? meJson.permissionCodes : []));
          setUnrestrictedFallback(Boolean(meJson?.unrestrictedFallback));
        }
      }
    } catch (err) {
      console.error("Erro ao carregar financeiro:", err);
      setRecords([]);
      setAccounts([]);
      setCategories([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  useEffect(() => {
    const next = getRangeByPeriod(openPeriod);
    setOpenDateStart(next.start);
    setOpenDateEnd(next.end);
  }, [openPeriod]);

  useEffect(() => {
    const next = getRangeByPeriod(flowPeriod);
    setFlowDateStart(next.start);
    setFlowDateEnd(next.end);
  }, [flowPeriod]);

  useEffect(() => {
    const section = searchParams.get("section");
    const kind = searchParams.get("kind");
    if (section === "abertos") {
      setActiveSection(kind === "receivable" ? "receivable" : "payable");
    }
  }, [searchParams]);

  const openNewModal = () => {
    setEditingRecord(null);
    setForm({
      type: "expense",
      description: "",
      documento: "",
      value: "",
      valueDisplay: "",
      categoryId: "",
      subcategoryId: "",
      sourceId: "",
      status: "paid",
      date: toDateInput(new Date()),
      payrollPaymentDate: "",
      is_recurring: false,
      recurring_period: "monthly",
    });
    setIsModalOpen(true);
  };

  const openEditModal = (record: FinanceRecord) => {
    if (record.status === "paid" && !canManagePaidRecords) {
      alert("Seu perfil nao pode editar lancamentos ja pagos.");
      return;
    }

    const recordMetadata = (record.metadata && typeof record.metadata === 'object') ? record.metadata : {};
    const recordCategoryParentId = String(recordMetadata?.category_parent_id || '');
    const recordCategorySubcategoryId = String(recordMetadata?.category_subcategory_id || '');
    const directCategory = categories.find((category) => category.name === record.category) || null;
    const directParent = directCategory?.parent_id ? categories.find((category) => category.id === directCategory.parent_id) || null : null;

    setEditingRecord(record);
    setForm({
      type: record.type,
      description: getDisplayDescription(record) || "",
      documento: String(record.documento || ""),
      value: String(Number(record.value || 0)),
      valueDisplay: formatCurrencyInput(String(Number(record.value || 0) * 100)),
      categoryId: recordCategoryParentId || directParent?.id || (directCategory?.parent_id ? directCategory.parent_id : directCategory?.id || ""),
      subcategoryId: recordCategorySubcategoryId || (directCategory?.parent_id ? directCategory.id : ""),
      sourceId: record.source_id || (record.bank_id ? `external:${record.bank_id}` : ""),
      status: record.status,
      date: toDateInput(new Date(record.created_at)),
      payrollPaymentDate: String(recordMetadata.fator_r_data_pagamento || ""),
      is_recurring: Boolean(record.is_recurring),
      recurring_period: record.recurring_period || "monthly",
    });
    setIsModalOpen(true);
  };

  const statementItemRecords = useMemo(() => {
    if (!editingRecord) return [];
    const metadata = (editingRecord.metadata && typeof editingRecord.metadata === 'object') ? editingRecord.metadata : {};
    const itemIds = Array.isArray(metadata.card_statement_item_ids) ? metadata.card_statement_item_ids.map((value: unknown) => String(value || '')).filter(Boolean) : [];
    if (itemIds.length === 0) return [];
    return records.filter((record) => itemIds.includes(record.id));
  }, [editingRecord, records]);

  const openSettleModal = (record: FinanceRecord) => {
    if (isOverageRecord(record)) {
      setOverageSettleRecord(record);
      return;
    }
    setSettleRecord(record);
    setSettleForm({
      paidAmount: String(Number(record.value || 0)),
      bankAccountId: record.bank_account_id || "",
      paymentMethod: record.payment_method || "Pix",
      differenceHandling: "adjust",
    });
    setIsSettleModalOpen(true);
  };

  const parseSourceSelection = (sourceId: string) => {
    if (!sourceId) {
      return {
        bankAccountId: null as string | null,
        bankId: null as string | null,
        metadataPatch: {} as Record<string, any>,
      };
    }
    if (sourceId.startsWith("external:")) {
      return {
        bankAccountId: null,
        bankId: sourceId.replace("external:", ""),
        metadataPatch: {
          card_id: null,
          card_name: null,
        },
      };
    }

    if (sourceId.startsWith("card:")) {
      const cardId = sourceId.replace("card:", "");
      const card = cardById.get(cardId);
      return {
        bankAccountId: card?.account_id || null,
        bankId: null,
        metadataPatch: {
          card_id: cardId,
          card_name: card?.name || null,
        },
      };
    }

    if (sourceId.startsWith("account:")) {
      const accountId = sourceId.replace("account:", "");
      return {
        bankAccountId: accountId,
        bankId: null,
        metadataPatch: {
          card_id: null,
          card_name: null,
        },
      };
    }

    return { bankAccountId: null, bankId: null, metadataPatch: {} };
  };

  const inferPaymentMethodFromSource = (sourceId: string, fallback?: string | null) => {
    if (!sourceId) return fallback || "Pix";

    if (sourceId.startsWith("card:")) {
      const cardId = sourceId.replace("card:", "");
      const card = cardById.get(cardId);
      return card?.card_type === "debit" ? "CartaoDebito" : "CartaoCredito";
    }

    if (sourceId.startsWith("account:")) {
      return fallback || "Transferencia";
    }

    if (sourceId.startsWith("external:")) {
      const external = sourceId.replace("external:", "").toLowerCase();
      if (external.includes("asaas")) return "Asaas";
      return fallback || sourceId.replace("external:", "") || "Pix";
    }

    return fallback || "Pix";
  };

  const handleSave = async () => {
    if (!form.description.trim()) {
      alert("Informe a descricao do lancamento.");
      return;
    }
    if (!form.value || Number(form.value) <= 0) {
      alert("Informe um valor valido.");
      return;
    }

    setSaving(true);
    try {
      const { bankAccountId, bankId, metadataPatch } = parseSourceSelection(form.sourceId);
      const previousMetadata = (editingRecord?.metadata && typeof editingRecord.metadata === "object") ? editingRecord.metadata : {};
      const selectedRoot = categories.find((category) => category.id === form.categoryId) || null;
      const selectedSubcategory = categories.find((category) => category.id === form.subcategoryId) || null;
      const finalCategoryName = selectedSubcategory?.name || selectedRoot?.name || "Geral";
      const paymentMethod = inferPaymentMethodFromSource(form.sourceId, editingRecord?.payment_method);

      const payload = {
        type: form.type,
        description: form.description.trim(),
        documento: form.documento.trim() || null,
        value: Number(form.value),
        category: finalCategoryName,
        payment_method: paymentMethod,
        status: form.status,
        bank_account_id: bankAccountId,
        bank_id: bankId,
        created_at: new Date(`${form.date}T12:00:00`).toISOString(),
        is_recurring: form.is_recurring,
        recurring_period: form.is_recurring ? form.recurring_period : null,
        metadata: {
          ...previousMetadata,
          fator_r_data_pagamento: form.payrollPaymentDate || null,
          category_parent_id: selectedSubcategory ? selectedSubcategory.parent_id : selectedRoot?.id || null,
          category_parent_name: selectedSubcategory ? (categories.find((category) => category.id === selectedSubcategory.parent_id)?.name || null) : selectedRoot?.name || null,
          category_subcategory_id: selectedSubcategory?.id || null,
          category_subcategory_name: selectedSubcategory?.name || null,
          ...metadataPatch,
        },
      };

      if (editingRecord?.status === "paid" && !canManagePaidRecords) {
        throw new Error("Seu perfil nao pode editar lancamentos ja pagos.");
      }

      const response = await fetchWithAuth("/api/system/finance-records", {
        method: editingRecord ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(editingRecord ? { id: editingRecord.id, ...payload } : payload),
      });

      const json = await response.json();
      if (!json?.success) throw new Error(json?.error || "Falha ao salvar lancamento.");

      setIsModalOpen(false);
      setEditingRecord(null);
      await loadData();
      if ((previousMetadata.bank_link_provider === "inter" || previousMetadata.provider === "inter") &&
          previousMetadata.bank_tx_id && json.record?.metadata?.bank_tx_id !== previousMetadata.bank_tx_id) {
        alert("A movimentação do Inter voltou para revisão porque o lançamento vinculado foi alterado.");
      }
    } catch (err: any) {
      alert(`Erro ao salvar: ${err?.message || "desconhecido"}`);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (record: FinanceRecord) => {
    if (record.status === "paid" && !canManagePaidRecords) {
      alert("Seu perfil nao pode excluir lancamentos ja pagos.");
      return;
    }

    const hasInterLink = (record.metadata?.bank_link_provider === "inter" || record.metadata?.provider === "inter") && record.metadata?.bank_tx_id;
    const confirmed = confirm(`Tem certeza que deseja excluir este lancamento?${hasInterLink ? "\n\nA movimentação do Inter voltará para revisão." : ""}`);
    if (!confirmed) return;

    try {
      const response = await fetchWithAuth(`/api/system/finance-records?id=${record.id}`, { method: "DELETE" });
      const json = await response.json();
      if (!json?.success) throw new Error(json?.error || "Falha ao excluir.");
      await loadData();
    } catch (err: any) {
      alert(`Erro ao excluir: ${err?.message || "desconhecido"}`);
    }
  };

  const handleUndoStatement = async () => {
    if (!editingRecord) return;
    const metadata = (editingRecord.metadata && typeof editingRecord.metadata === 'object') ? editingRecord.metadata : {};
    if (!metadata.card_statement_generated) return;

    const confirmed = confirm('Deseja desfazer esta fatura? Os lançamentos voltarão a aparecer no fechamento do cartão.');
    if (!confirmed) return;

    setUndoingStatement(true);
    try {
      const response = await holdingAuthFetch('/api/system/finance-records/card-statement/undo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ statementId: editingRecord.id }),
      });

      const json = await response.json();
      if (!json?.success) throw new Error(json?.error || 'Falha ao desfazer fatura.');

      setIsModalOpen(false);
      setEditingRecord(null);
      await loadData();
    } catch (err: any) {
      alert(`Erro ao desfazer: ${err?.message || 'desconhecido'}`);
    } finally {
      setUndoingStatement(false);
    }
  };

  const handleSettle = async () => {
    if (!settleRecord) return;
    if (!settleForm.paidAmount || Number(settleForm.paidAmount) <= 0) {
      alert("Informe um valor pago valido.");
      return;
    }

    setSettling(true);
    try {
      const response = await holdingAuthFetch("/api/system/finance-records/settle", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          recordId: settleRecord.id,
          paidAmount: Number(settleForm.paidAmount),
          bankAccountId: settleForm.bankAccountId || null,
          paymentMethod: settleForm.paymentMethod,
          differenceHandling: settleForm.differenceHandling,
        }),
      });

      const json = await response.json();
      if (!json?.success) throw new Error(json?.error || "Falha ao baixar lancamento.");

      setIsSettleModalOpen(false);
      setSettleRecord(null);
      await loadData();
      if (json.bankReviewRequired) {
        alert("A movimentação do Inter voltou para revisão. Confira a baixa antes de criar outro lançamento.");
      }
    } catch (err: any) {
      alert(`Erro ao baixar: ${err?.message || "desconhecido"}`);
    } finally {
      setSettling(false);
    }
  };

  const toggleFlowSource = (sourceId: string) => {
    if (sourceId === "all") {
      setSelectedSourceIds(["all"]);
      return;
    }

    setSelectedSourceIds((prev) => {
      const withoutAll = prev.filter((id) => id !== "all");
      const exists = withoutAll.includes(sourceId);
      const next = exists ? withoutAll.filter((id) => id !== sourceId) : [...withoutAll, sourceId];
      if (next.length === 0) return ["all"];
      return next;
    });
  };

  const sourceOptionsForForm = sourceOptions.filter((source) => source.id !== "all");
  const rootCategories = categories.filter((category) => !category.parent_id && category.type === form.type);
  const subcategoriesForForm = categories.filter((category) => category.parent_id && categories.find((parent) => parent.id === category.parent_id)?.type === form.type && (!form.categoryId || category.parent_id === form.categoryId));

  const buildPdfPayload = (userLabel: string) => {
    const generatedAt = new Date().toISOString();

    if (activeSection === "records") {
      return {
        title: `Extrato financeiro - ${filter === "all" ? "Tudo" : filter === "revenue" ? "Receitas" : "Despesas"}`,
        sectionLabel: "Lançamentos",
        userLabel,
        generatedAt,
        periodLabel: "Dados consolidados da visualização atual",
        columns: ["Data", "Status", "Lançamento", "Documento", "Conta", "Método", "Valor"],
        rows: filteredRecords.map((record) => [
          formatDate(record.created_at),
          statusLabel(record.status),
          getDisplayDescription(record),
          String(record.documento || "--"),
          record.source_label || "Sem conta",
          record.payment_method || "Pix",
          `${record.type === "revenue" ? "+" : "-"} ${formatCurrency(Number(record.value || 0))}`,
        ]),
      };
    }

    if (activeSection === "payable" || activeSection === "receivable") {
      const list = openRecords.filter((record) => activeSection === "payable" ? record.type === "expense" : record.type === "revenue");
      return {
        title: activeSection === "payable" ? "Extrato de contas a pagar em aberto" : "Extrato de contas a receber em aberto",
        sectionLabel: activeSection === "payable" ? "Contas a pagar" : "Contas a receber",
        userLabel,
        generatedAt,
        periodLabel: `Período selecionado: ${formatDate(openDateStart)} até ${formatDate(openDateEnd)}`,
        columns: ["Data", "Lançamento", "Documento", "Conta", "Categoria", "Valor"],
        rows: list.map((record) => [
          formatDate(record.created_at),
          getDisplayDescription(record),
          String(record.documento || "--"),
          record.source_label || "Sem conta",
          record.category || "Geral",
          `${record.type === "revenue" ? "+" : "-"} ${formatCurrency(Number(record.value || 0))}`,
        ]),
      };
    }

    return {
      title: "Extrato de fluxo de caixa",
      sectionLabel: "Fluxo de caixa",
      userLabel,
      generatedAt,
      periodLabel: `${formatDate(flowDateStart)} até ${formatDate(flowDateEnd)} | ${sourceLabelSummary}`,
      columns: ["Data", "Lançamento", "Documento", "Conta", "Valor", "Saldo"],
      rows: [
        ["Saldo inicial", "Saldo final do dia anterior", "--", sourceLabelSummary, formatCurrency(0), formatCurrency(flowOpeningBalance)],
        ...flowRows.map(({ record, running }) => [
          formatDate(record.created_at),
          getDisplayDescription(record),
          String(record.documento || "--"),
          record.source_label || "Sem conta",
          `${record.type === "revenue" ? "+" : "-"} ${formatCurrency(Number(record.value || 0))}`,
          formatCurrency(running),
        ]),
      ],
    };
  };

  const handlePrintPdf = async () => {
    setPrinting(true);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const userLabel = sessionData?.session?.user?.email || "Usuário";
      const payload = buildPdfPayload(userLabel);

      const response = await holdingAuthFetch("/api/system/finance-records/statement-pdf", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        const json = await response.json().catch(() => ({}));
        throw new Error(json?.error || "Falha ao gerar PDF do extrato.");
      }

      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      window.open(url, "_blank", "noopener,noreferrer");
      setTimeout(() => window.URL.revokeObjectURL(url), 10000);
    } catch (err: any) {
      alert(`Erro ao gerar PDF: ${err?.message || "desconhecido"}`);
    } finally {
      setPrinting(false);
    }
  };

  return (
    <div className="space-y-4 sm:space-y-8 animate-in fade-in duration-500 pb-10 sm:pb-20">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 sm:gap-4">
        <div className="min-w-0">
          <h1 className="text-lg sm:text-2xl font-bold text-slate-800 tracking-tight uppercase flex items-center gap-2">
            <Receipt className="text-[#3b597b] shrink-0" size={22} />
            <span className="truncate">Controle Financeiro</span>
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5 sm:mt-1 uppercase tracking-wider">
            Fluxo de caixa consolidado com contas e cartoes da holding.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
          <BankImportPanel
            categories={categories}
            systemBalances={Object.fromEntries(sourceOptions.filter((source) => source.kind === "account" && source.accountId).map((source) => [source.accountId as string, source.amount]))}
            onChanged={() => { void loadData(); }}
            onCategoriesCreated={(created) => {
              const ids = new Set(created.map((category) => category.id));
              setCategories((previous) => [...previous.filter((category) => !ids.has(category.id)), ...created]
                .sort((a, b) => a.name.localeCompare(b.name, "pt-BR")));
            }}
          />
          <button
            onClick={handlePrintPdf}
            disabled={printing}
            className="bg-white text-[#3b597b] border border-[#3b597b]/20 px-3.5 sm:px-5 py-2.5 rounded-xl text-[10px] font-bold flex items-center gap-2 hover:bg-[#f3f7fb] transition-all uppercase tracking-widest"
          >
            {printing ? <Loader2 size={14} className="animate-spin" /> : <Printer size={14} />} PDF
          </button>
          <button
            onClick={openNewModal}
            className="flex-1 sm:flex-none justify-center bg-[#3b597b] text-white px-4 sm:px-5 py-2.5 rounded-xl text-[10px] font-bold flex items-center gap-2 hover:bg-[#2e4763] transition-all uppercase tracking-widest shadow-lg shadow-blue-900/10"
          >
            <Plus size={14} /> Novo lancamento
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-6">
        <div className="bg-white p-4 sm:p-6 rounded-2xl sm:rounded-3xl border border-slate-100 shadow-sm">
          <p className="text-[10px] text-slate-400 uppercase tracking-widest font-bold">Receitas (Pagos)</p>
          <h3 className="text-xl sm:text-2xl font-bold text-emerald-600 tracking-tight mt-1">{formatCurrency(stats.revenue)}</h3>
        </div>
        <div className="bg-white p-4 sm:p-6 rounded-2xl sm:rounded-3xl border border-slate-100 shadow-sm">
          <p className="text-[10px] text-slate-400 uppercase tracking-widest font-bold">Despesas (Pagos)</p>
          <h3 className="text-xl sm:text-2xl font-bold text-red-600 tracking-tight mt-1">{formatCurrency(stats.expenses)}</h3>
        </div>
        <div className="bg-white p-4 sm:p-6 rounded-2xl sm:rounded-3xl border border-slate-100 shadow-sm">
          <p className="text-[10px] text-slate-400 uppercase tracking-widest font-bold">Saldo disponivel</p>
          <h3 className="text-xl sm:text-2xl font-bold text-slate-800 tracking-tight mt-1">{formatCurrency(stats.balance)}</h3>
        </div>
      </div>

      <div className="bg-white rounded-2xl sm:rounded-3xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="p-3.5 sm:p-5 border-b border-slate-100 bg-slate-50/40 space-y-3">
          <div className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto no-scrollbar pb-0.5 sm:flex-wrap">
            <button onClick={() => setActiveSection("records")} className={`shrink-0 text-[10px] px-3.5 sm:px-4 py-1.5 rounded-full uppercase tracking-widest font-bold transition-all ${activeSection === "records" ? "bg-[#3b597b] text-white" : "text-slate-500 hover:text-slate-700"}`}>Tudo</button>
            <button onClick={() => { setActiveSection("records"); setFilter("revenue"); }} className={`shrink-0 text-[10px] px-3.5 sm:px-4 py-1.5 rounded-full uppercase tracking-widest font-bold transition-all ${activeSection === "records" && filter === "revenue" ? "bg-emerald-500 text-white" : "text-slate-500 hover:text-slate-700"}`}>Receitas</button>
            <button onClick={() => { setActiveSection("records"); setFilter("expense"); }} className={`shrink-0 text-[10px] px-3.5 sm:px-4 py-1.5 rounded-full uppercase tracking-widest font-bold transition-all ${activeSection === "records" && filter === "expense" ? "bg-red-500 text-white" : "text-slate-500 hover:text-slate-700"}`}>Despesas</button>
            <button onClick={() => setActiveSection("payable")} className={`shrink-0 text-[10px] px-3.5 sm:px-4 py-1.5 rounded-full uppercase tracking-widest font-bold transition-all ${activeSection === "payable" ? "bg-amber-500 text-white" : "text-slate-500 hover:text-slate-700"}`}>Contas a pagar</button>
            <button onClick={() => setActiveSection("receivable")} className={`shrink-0 text-[10px] px-3.5 sm:px-4 py-1.5 rounded-full uppercase tracking-widest font-bold transition-all ${activeSection === "receivable" ? "bg-emerald-500 text-white" : "text-slate-500 hover:text-slate-700"}`}>Contas a receber</button>
            <button onClick={() => setActiveSection("fluxo")} className={`shrink-0 text-[10px] px-3.5 sm:px-4 py-1.5 rounded-full uppercase tracking-widest font-bold transition-all ${activeSection === "fluxo" ? "bg-blue-500 text-white" : "text-slate-500 hover:text-slate-700"}`}>Fluxo de caixa</button>
          </div>

          {activeSection === "records" && (
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="relative">
                <Search className="absolute left-3 top-2.5 text-slate-400" size={14} />
                <input type="text" value={searchTerm} onChange={(event) => setSearchTerm(event.target.value)} className="bg-white border border-slate-200 rounded-xl pl-9 pr-4 h-[38px] text-xs w-full md:w-72" placeholder="Pesquisar descricao, categoria ou conta..." />
              </div>
            </div>
          )}

          {activeSection === "payable" || activeSection === "receivable" ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                {periodOptions.map((period) => (
                  <button key={period} onClick={() => setOpenPeriod(period)} className={`text-[10px] px-3 py-1.5 rounded-full uppercase tracking-widest font-bold ${openPeriod === period ? "bg-[#3b597b] text-white" : "bg-white border border-slate-200 text-slate-500"}`}>{getPeriodLabel(period)}</button>
                ))}
                <div className="flex flex-wrap items-center gap-2 ml-2 text-[10px] uppercase tracking-widest font-bold text-slate-500">
                  <Calendar size={13} /> Inicio
                  <input type="date" value={openDateStart} onChange={(e) => setOpenDateStart(e.target.value)} className="h-[34px] rounded-lg border border-slate-200 px-2 text-xs normal-case" />
                  Fim
                  <input type="date" value={openDateEnd} onChange={(e) => setOpenDateEnd(e.target.value)} className="h-[34px] rounded-lg border border-slate-200 px-2 text-xs normal-case" />
                </div>
              </div>
            </div>
          ) : null}

          {activeSection === "fluxo" && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                {periodOptions.map((period) => (
                  <button key={period} onClick={() => setFlowPeriod(period)} className={`text-[10px] px-3 py-1.5 rounded-full uppercase tracking-widest font-bold ${flowPeriod === period ? "bg-[#3b597b] text-white" : "bg-white border border-slate-200 text-slate-500"}`}>{getPeriodLabel(period)}</button>
                ))}
                <div className="flex flex-wrap items-center gap-2 ml-2 text-[10px] uppercase tracking-widest font-bold text-slate-500">
                  <Calendar size={13} /> Inicio
                  <input type="date" value={flowDateStart} onChange={(e) => setFlowDateStart(e.target.value)} className="h-[34px] rounded-lg border border-slate-200 px-2 text-xs normal-case" />
                  Fim
                  <input type="date" value={flowDateEnd} onChange={(e) => setFlowDateEnd(e.target.value)} className="h-[34px] rounded-lg border border-slate-200 px-2 text-xs normal-case" />
                </div>
                <div className="relative inline-block">
                  <button onClick={() => setSourceDropdownOpen((prev) => !prev)} className="h-[34px] rounded-full border border-slate-200 bg-white px-3 text-[10px] font-bold uppercase tracking-widest text-slate-700 inline-flex items-center gap-2">
                    <Filter size={13} /> Contas e cartoes
                  </button>
                  {sourceDropdownOpen && (
                    <div className="absolute left-0 top-full z-20 mt-2 w-[420px] max-w-[90vw] rounded-xl border border-slate-200 bg-white shadow-xl p-2 space-y-1">
                      {sourceOptions.map((source) => {
                        const checked = source.id === "all" ? selectedSourceIds.includes("all") : selectedSourceIds.includes(source.id);
                        return (
                          <label key={source.id} className="flex items-start gap-2 rounded-lg px-2 py-2 hover:bg-slate-50 cursor-pointer">
                            <input type="checkbox" checked={checked} onChange={() => toggleFlowSource(source.id)} className="mt-0.5" />
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-bold text-slate-800 uppercase truncate">{source.label}</p>
                              <p className="text-[10px] text-slate-500">{source.details || ""}</p>
                            </div>
                            <p className="text-[10px] font-black text-slate-600">{formatCurrency(source.amount)}</p>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5 sm:gap-3">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 sm:p-4"><p className="text-[10px] uppercase tracking-widest font-black text-slate-500">Saldo inicial</p><p className={`mt-1 text-base sm:text-xl font-bold ${flowOpeningBalance >= 0 ? "text-emerald-600" : "text-red-600"}`}>{formatCurrency(flowOpeningBalance)}</p></div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 sm:p-4"><p className="text-[10px] uppercase tracking-widest font-black text-slate-500">Entrada</p><p className="mt-1 text-base sm:text-xl font-bold text-emerald-600">{formatCurrency(flowIncoming)}</p></div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 sm:p-4"><p className="text-[10px] uppercase tracking-widest font-black text-slate-500">Saida</p><p className="mt-1 text-base sm:text-xl font-bold text-red-600">{formatCurrency(flowOutgoing)}</p></div>
                <div className="rounded-xl border border-slate-200 bg-blue-50 p-3 sm:p-4"><p className="text-[10px] uppercase tracking-widest font-black text-blue-600">Saldo final</p><p className={`mt-1 text-base sm:text-xl font-bold ${flowClosingBalance >= 0 ? "text-emerald-600" : "text-red-600"}`}>{formatCurrency(flowClosingBalance)}</p></div>
              </div>
              {Math.abs(flowTransfers) >= 0.01 && (
                <p className="text-xs text-slate-500">Transferências entre contas (fora de entradas e saídas): <b>{flowTransfers > 0 ? "+" : ""}{formatCurrency(flowTransfers)}</b></p>
              )}
            </div>
          )}
        </div>

        {activeSection === "records" && (
          <>
          <div className="divide-y divide-slate-100 md:hidden">
            {loading ? (
              <div className="px-4 py-10 text-center text-slate-400"><Loader2 className="animate-spin mx-auto" /></div>
            ) : filteredRecords.length === 0 ? (
              <div className="px-4 py-10 text-center text-slate-400 text-xs uppercase tracking-widest">Nenhum lancamento encontrado.</div>
            ) : filteredRecords.map((record) => (
              <div key={record.id} className="p-3.5 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-slate-800 leading-snug">{getDisplayDescription(record)}</p>
                    <p className="text-[10px] uppercase tracking-wider font-bold text-slate-400 mt-0.5">
                      {record.category || "Geral"} · {record.source_label || "Sem conta"}
                    </p>
                  </div>
                  <p className={`shrink-0 text-sm font-black ${record.type === "revenue" ? "text-emerald-600" : "text-red-600"}`}>
                    {record.type === "revenue" ? "+" : "-"} {formatCurrency(Number(record.value || 0))}
                  </p>
                </div>
                <div className="flex items-center justify-between gap-2 pt-1">
                  <div className="flex items-center gap-2 text-[11px] text-slate-500">
                    <span>{formatDate(record.created_at)}</span>
                    <span className={`inline-flex rounded-full px-2 py-0.5 text-[9px] font-black uppercase ${statusBadgeClass(record.status)}`}>
                      {statusLabel(record.status)}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => openEditModal(record)}
                      disabled={record.status === "paid" && !canManagePaidRecords}
                      aria-label="Editar lançamento"
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-blue-200 bg-blue-50 text-blue-700 disabled:opacity-50"
                    ><Pencil size={14} /></button>
                    {record.status === "pending" && (
                      <button onClick={() => openSettleModal(record)} aria-label="Baixar lançamento" className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-700"><CheckCircle2 size={14} /></button>
                    )}
                    <button
                      onClick={() => handleDelete(record)}
                      disabled={record.status === "paid" && !canManagePaidRecords}
                      aria-label="Excluir lançamento"
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-400 hover:text-red-600 disabled:opacity-50"
                    ><Trash2 size={14} /></button>
                  </div>
                </div>
              </div>
            ))}
          </div>
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full min-w-[980px] table-fixed text-left">
              <colgroup>
                <col className="w-[15%]" />
                <col className="w-[34%]" />
                <col className="w-[17%]" />
                <col className="w-[12%]" />
                <col className="w-[13%]" />
                <col className="w-[9%]" />
              </colgroup>
              <thead>
                <tr className="text-[10px] text-slate-400 uppercase tracking-[0.2em] font-black border-b border-slate-50 bg-slate-50/50">
                  <th className="px-6 py-3">Data / Status</th>
                  <th className="px-6 py-3">Descricao / Categoria</th>
                  <th className="px-6 py-3">Conta</th>
                  <th className="px-6 py-3">Metodo</th>
                  <th className="px-6 py-3 text-right">Valor</th>
                  <th className="px-6 py-3 text-right">Acoes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  <tr><td colSpan={6} className="px-6 py-10 text-center text-slate-400"><Loader2 className="animate-spin mx-auto" /></td></tr>
                ) : filteredRecords.length === 0 ? (
                  <tr><td colSpan={6} className="px-6 py-10 text-center text-slate-400 text-xs uppercase tracking-widest">Nenhum lancamento encontrado.</td></tr>
                ) : filteredRecords.map((record) => (
                  <tr key={record.id} className="hover:bg-slate-50">
                    <td className="px-6 py-3 text-xs">
                      <p className="text-slate-700">{formatDate(record.created_at)}</p>
                      <span className={`inline-flex mt-1 rounded-full px-2 py-0.5 text-[10px] font-black uppercase ${statusBadgeClass(record.status)}`}>
                        {statusLabel(record.status)}
                      </span>
                    </td>
                    <td className="px-6 py-3">
                      <p className="text-sm font-semibold text-slate-800">{getDisplayDescription(record)}</p>
                      <p className="text-[10px] uppercase tracking-wider font-black text-slate-500">{record.category || "Geral"}</p>
                    </td>
                    <td className="px-6 py-3 text-xs text-slate-600 uppercase tracking-widest font-bold">{record.source_label || "Sem conta"}</td>
                    <td className="px-6 py-3 text-xs text-slate-600 uppercase tracking-widest font-bold">{record.payment_method || "Pix"}</td>
                    <td className={`whitespace-nowrap px-4 py-3 text-right text-sm font-black ${record.type === "revenue" ? "text-emerald-600" : "text-red-600"}`}>{record.type === "revenue" ? "+" : "-"} {formatCurrency(Number(record.value || 0))}</td>
                    <td className="px-6 py-3 text-right">
                      <div className="flex justify-end gap-1">
                        <button
                          onClick={() => openEditModal(record)}
                          disabled={record.status === "paid" && !canManagePaidRecords}
                          aria-label="Editar lançamento"
                          title={record.status === "paid" && !canManagePaidRecords ? "Sem permissao para editar lancamento pago" : "Editar lançamento"}
                          className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100 disabled:cursor-not-allowed disabled:opacity-50"
                        ><Pencil size={13} /></button>
                        {record.status === "pending" && (
                          <button onClick={() => openSettleModal(record)} aria-label="Baixar lançamento" title="Baixar lançamento" className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"><CheckCircle2 size={13} /></button>
                        )}
                        <button
                          onClick={() => handleDelete(record)}
                          disabled={record.status === "paid" && !canManagePaidRecords}
                          aria-label="Excluir lançamento"
                          title={record.status === "paid" && !canManagePaidRecords ? "Sem permissao para excluir lancamento pago" : "Excluir lançamento"}
                          className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-400 hover:border-red-200 hover:bg-red-50 hover:text-red-600 disabled:cursor-not-allowed disabled:opacity-50"
                        ><Trash2 size={13} /></button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        )}

        {activeSection === "payable" && (
          <>
          <div className="divide-y divide-slate-100 md:hidden">
            {loading ? (
              <div className="px-4 py-10 text-center text-slate-400"><Loader2 className="animate-spin mx-auto" /></div>
            ) : openRecords.filter((record) => record.type === "expense").length === 0 ? (
              <div className="px-4 py-10 text-center text-slate-400 text-xs uppercase tracking-widest">Nenhuma conta a pagar para o periodo.</div>
            ) : openRecords.filter((record) => record.type === "expense").map((record) => (
              <div key={record.id} className="p-3.5 flex items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-slate-800 truncate">{getDisplayDescription(record)}</p>
                  <p className="text-[11px] text-slate-500 mt-0.5">{formatDate(record.created_at)} · {record.source_label || "Sem conta"}</p>
                  <p className="text-[10px] font-bold uppercase text-slate-400">{record.category || "Geral"}</p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <p className="text-sm font-black text-red-600">- {formatCurrency(Number(record.value || 0))}</p>
                  <button onClick={() => openSettleModal(record)} aria-label="Baixar lançamento" className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-700"><CheckCircle2 size={15} /></button>
                </div>
              </div>
            ))}
          </div>
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full min-w-[760px] text-left">
              <thead>
                <tr className="text-[10px] text-slate-400 uppercase tracking-[0.2em] font-black border-b border-slate-50 bg-slate-50/50">
                  <th className="px-6 py-3">Data</th>
                  <th className="px-6 py-3">Lancamento</th>
                  <th className="px-6 py-3">Conta</th>
                  <th className="px-6 py-3">Categoria</th>
                  <th className="px-6 py-3 text-right">Valor</th>
                  <th className="px-6 py-3 text-right">Acao</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  <tr><td colSpan={6} className="px-6 py-10 text-center text-slate-400"><Loader2 className="animate-spin mx-auto" /></td></tr>
                ) : openRecords.filter((record) => record.type === "expense").length === 0 ? (
                  <tr><td colSpan={6} className="px-6 py-10 text-center text-slate-400 text-xs uppercase tracking-widest">Nenhuma conta a pagar para o periodo.</td></tr>
                ) : openRecords.filter((record) => record.type === "expense").map((record) => (
                  <tr key={record.id} className="hover:bg-slate-50">
                    <td className="px-6 py-3 text-xs text-slate-700">{formatDate(record.created_at)}</td>
                    <td className="px-6 py-3 text-sm font-semibold text-slate-800">{getDisplayDescription(record)}</td>
                    <td className="px-6 py-3 text-xs text-slate-600 uppercase tracking-widest font-bold">{record.source_label || "Sem conta"}</td>
                    <td className="px-6 py-3 text-xs text-slate-600">{record.category || "Geral"}</td>
                    <td className={`whitespace-nowrap px-4 py-3 text-right text-sm font-black ${record.type === "revenue" ? "text-emerald-600" : "text-red-600"}`}>{record.type === "revenue" ? "+" : "-"} {formatCurrency(Number(record.value || 0))}</td>
                    <td className="px-6 py-3 text-right">
                      <button onClick={() => openSettleModal(record)} aria-label="Baixar lançamento" title="Baixar lançamento" className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"><CheckCircle2 size={13} /></button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        )}

        {activeSection === "receivable" && (
          <>
          <div className="divide-y divide-slate-100 md:hidden">
            {loading ? (
              <div className="px-4 py-10 text-center text-slate-400"><Loader2 className="animate-spin mx-auto" /></div>
            ) : openRecords.filter((record) => record.type === "revenue").length === 0 ? (
              <div className="px-4 py-10 text-center text-slate-400 text-xs uppercase tracking-widest">Nenhuma conta a receber para o periodo.</div>
            ) : openRecords.filter((record) => record.type === "revenue").map((record) => (
              <div key={record.id} className="p-3.5 flex items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-slate-800 truncate">{getDisplayDescription(record)}</p>
                  <p className="text-[11px] text-slate-500 mt-0.5">{formatDate(record.created_at)} · {record.source_label || "Sem conta"}</p>
                  <p className="text-[10px] font-bold uppercase text-slate-400">{record.category || "Geral"}</p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <p className="text-sm font-black text-emerald-600">+ {formatCurrency(Number(record.value || 0))}</p>
                  <button onClick={() => openSettleModal(record)} aria-label="Baixar lançamento" className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-700"><CheckCircle2 size={15} /></button>
                </div>
              </div>
            ))}
          </div>
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full min-w-[760px] text-left">
              <thead>
                <tr className="text-[10px] text-slate-400 uppercase tracking-[0.2em] font-black border-b border-slate-50 bg-slate-50/50">
                  <th className="px-6 py-3">Data</th>
                  <th className="px-6 py-3">Lancamento</th>
                  <th className="px-6 py-3">Conta</th>
                  <th className="px-6 py-3">Categoria</th>
                  <th className="px-6 py-3 text-right">Valor</th>
                  <th className="px-6 py-3 text-right">Acao</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  <tr><td colSpan={6} className="px-6 py-10 text-center text-slate-400"><Loader2 className="animate-spin mx-auto" /></td></tr>
                ) : openRecords.filter((record) => record.type === "revenue").length === 0 ? (
                  <tr><td colSpan={6} className="px-6 py-10 text-center text-slate-400 text-xs uppercase tracking-widest">Nenhuma conta a receber para o periodo.</td></tr>
                ) : openRecords.filter((record) => record.type === "revenue").map((record) => (
                  <tr key={record.id} className="hover:bg-slate-50">
                    <td className="px-6 py-3 text-xs text-slate-700">{formatDate(record.created_at)}</td>
                    <td className="px-6 py-3 text-sm font-semibold text-slate-800">{getDisplayDescription(record)}</td>
                    <td className="px-6 py-3 text-xs text-slate-600 uppercase tracking-widest font-bold">{record.source_label || "Sem conta"}</td>
                    <td className="px-6 py-3 text-xs text-slate-600">{record.category || "Geral"}</td>
                    <td className={`whitespace-nowrap px-4 py-3 text-right text-sm font-black ${record.type === "revenue" ? "text-emerald-600" : "text-red-600"}`}>{record.type === "revenue" ? "+" : "-"} {formatCurrency(Number(record.value || 0))}</td>
                    <td className="px-6 py-3 text-right">
                      <button onClick={() => openSettleModal(record)} aria-label="Baixar lançamento" title="Baixar lançamento" className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"><CheckCircle2 size={13} /></button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        )}

        {activeSection === "fluxo" && (
          <>
          <div className="divide-y divide-slate-100 md:hidden">
            <div className="p-3.5 bg-slate-50/70 flex items-center justify-between gap-2">
              <div>
                <p className="text-xs font-bold text-slate-700">Saldo inicial</p>
                <p className="text-[10px] text-slate-500">{sourceLabelSummary}</p>
              </div>
              <p className={`text-sm font-black ${flowOpeningBalance >= 0 ? "text-emerald-600" : "text-red-600"}`}>{formatCurrency(flowOpeningBalance)}</p>
            </div>
            {flowRows.length ? flowRows.map(({ record, running }) => (
              <div key={record.id} className="p-3.5 space-y-1">
                <div className="flex items-start justify-between gap-2">
                  <p className="text-sm font-semibold text-slate-800 leading-snug min-w-0 flex-1">{getDisplayDescription(record)}</p>
                  <p className={`shrink-0 text-sm font-black ${record.type === "revenue" ? "text-emerald-600" : "text-red-600"}`}>
                    {record.type === "revenue" ? "+" : "-"} {formatCurrency(Number(record.value || 0))}
                  </p>
                </div>
                <div className="flex items-center justify-between text-[11px] text-slate-500">
                  <span>{formatDate(record.created_at)} · {record.source_label || "Sem conta"}</span>
                  <span className={`font-bold ${running >= 0 ? "text-emerald-600" : "text-red-600"}`}>Saldo: {formatCurrency(running)}</span>
                </div>
              </div>
            )) : (
              <div className="px-4 py-10 text-center text-slate-400 text-xs uppercase tracking-widest">Nenhum lancamento efetivado no periodo.</div>
            )}
          </div>
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full min-w-[760px] text-left">
              <thead>
                <tr className="text-[10px] text-slate-400 uppercase tracking-[0.2em] font-black border-b border-slate-50 bg-slate-50/50">
                  <th className="px-6 py-3">Data</th>
                  <th className="px-6 py-3">Lancamento</th>
                  <th className="px-6 py-3">Conta</th>
                  <th className="px-6 py-3 text-right">Valor</th>
                  <th className="px-6 py-3 text-right">Saldo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50">
                <tr className="bg-slate-50/50">
                  <td className="px-6 py-3 text-xs text-slate-500">Saldo inicial</td>
                  <td className="px-6 py-3 text-xs font-bold text-slate-700">Saldo final do dia anterior</td>
                  <td className="px-6 py-3 text-xs text-slate-500">{sourceLabelSummary}</td>
                  <td className="px-6 py-3 text-right text-xs font-bold text-slate-600">{formatCurrency(0)}</td>
                  <td className={`px-6 py-3 text-right text-sm font-black ${flowOpeningBalance >= 0 ? "text-emerald-600" : "text-red-600"}`}>{formatCurrency(flowOpeningBalance)}</td>
                </tr>

                {flowRows.length ? flowRows.map(({ record, running }) => (
                  <tr key={record.id} className="hover:bg-slate-50">
                    <td className="px-6 py-3 text-xs text-slate-700">{formatDate(record.created_at)}</td>
                    <td className="px-6 py-3 text-sm font-semibold text-slate-800">{getDisplayDescription(record)}</td>
                    <td className="px-6 py-3 text-xs text-slate-600 uppercase tracking-widest font-bold">{record.source_label || "Sem conta"}</td>
                    <td className={`px-6 py-3 text-right text-sm font-black ${record.type === "revenue" ? "text-emerald-600" : "text-red-600"}`}>{record.type === "revenue" ? "+" : "-"} {formatCurrency(Number(record.value || 0))}</td>
                    <td className={`px-6 py-3 text-right text-sm font-black ${running >= 0 ? "text-emerald-600" : "text-red-600"}`}>{formatCurrency(running)}</td>
                  </tr>
                )) : (
                  <tr>
                    <td colSpan={5} className="px-6 py-10 text-center text-slate-400 text-xs uppercase tracking-widest">Nenhum lancamento efetivado no periodo.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          </>
        )}
      </div>

      {isModalOpen && (
        <div className="fixed inset-0 z-[170] bg-black/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white rounded-t-2xl sm:rounded-3xl shadow-2xl w-full max-w-3xl max-h-[90dvh] flex flex-col border border-slate-200 overflow-hidden pb-safe">
            <div className="p-4 sm:p-5 border-b border-slate-100 bg-slate-50/60 flex items-center justify-between shrink-0">
              <h2 className="text-xs font-black uppercase tracking-widest text-slate-800">{editingRecord ? "Editar lancamento" : "Novo lancamento"}</h2>
              <button onClick={() => setIsModalOpen(false)} className="text-slate-400 hover:text-slate-700 p-1"><X size={18} /></button>
            </div>

            <div className="p-4 sm:p-5 grid grid-cols-1 md:grid-cols-2 gap-4 overflow-y-auto">
              <div>
                <label className="block text-[10px] uppercase tracking-widest font-black text-slate-500 mb-1">Tipo</label>
                <div className="flex rounded-lg border border-slate-200 overflow-hidden">
                  <button onClick={() => setForm((p) => ({ ...p, type: "revenue" }))} className={`flex-1 h-[36px] text-xs font-bold uppercase ${form.type === "revenue" ? "bg-emerald-50 text-emerald-700" : "bg-white text-slate-500"}`}>Receita</button>
                  <button onClick={() => setForm((p) => ({ ...p, type: "expense" }))} className={`flex-1 h-[36px] text-xs font-bold uppercase ${form.type === "expense" ? "bg-red-50 text-red-700" : "bg-white text-slate-500"}`}>Despesa</button>
                </div>
              </div>

              <div>
                <label className="block text-[10px] uppercase tracking-widest font-black text-slate-500 mb-1">Valor</label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={form.valueDisplay}
                  onChange={(e) => {
                    const formatted = formatCurrencyInput(e.target.value);
                    setForm((p) => ({ ...p, valueDisplay: formatted, value: parseCurrencyInput(formatted) }));
                  }}
                  className="w-full h-[38px] rounded-lg border border-slate-200 px-3 text-sm"
                />
              </div>

              <div className="md:col-span-2">
                <label className="block text-[10px] uppercase tracking-widest font-black text-slate-500 mb-1">Descricao</label>
                <input type="text" value={form.description} onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))} className="w-full h-[38px] rounded-lg border border-slate-200 px-3 text-sm" />
              </div>

              <div className="md:col-span-2">
                <label className="block text-[10px] uppercase tracking-widest font-black text-slate-500 mb-1">Documento</label>
                <input type="text" value={form.documento} onChange={(e) => setForm((p) => ({ ...p, documento: e.target.value }))} placeholder="Nota, contrato, boleto, protocolo..." className="w-full h-[38px] rounded-lg border border-slate-200 px-3 text-sm" />
              </div>

              <div>
                <label className="block text-[10px] uppercase tracking-widest font-black text-slate-500 mb-1">Data</label>
                <input type="date" value={form.date} onChange={(e) => setForm((p) => ({ ...p, date: e.target.value }))} className="w-full h-[38px] rounded-lg border border-slate-200 px-3 text-sm" />
              </div>
              {form.type === "expense" && <div>
                <label htmlFor="finance-payroll-payment-date" className="block text-[10px] uppercase tracking-widest font-black text-slate-500 mb-1">Pagamento real da folha (fator R)</label>
                <input id="finance-payroll-payment-date" type="date" value={form.payrollPaymentDate} onChange={(e) => setForm((p) => ({ ...p, payrollPaymentDate: e.target.value }))} className="w-full h-[38px] rounded-lg border border-slate-200 px-3 text-sm" />
                <p className="text-xs text-slate-500">Para folha paga, informe a data efetiva. Não é a competência nem o vencimento.</p>
              </div>}

              <div>
                <label className="block text-[10px] uppercase tracking-widest font-black text-slate-500 mb-1">Status</label>
                <select value={form.status} onChange={(e) => setForm((p) => ({ ...p, status: e.target.value as FinanceStatus }))} className="w-full h-[38px] rounded-lg border border-slate-200 px-3 text-sm">
                  <option value="paid">Pago</option>
                  <option value="pending">Pendente</option>
                </select>
              </div>

              <div>
                <label className="block text-[10px] uppercase tracking-widest font-black text-slate-500 mb-1">Categoria</label>
                <select value={form.categoryId} onChange={(e) => setForm((p) => ({ ...p, categoryId: e.target.value, subcategoryId: "" }))} className="w-full h-[38px] rounded-lg border border-slate-200 px-3 text-sm">
                  <option value="">Selecione a categoria...</option>
                  {categories.filter((cat) => !cat.parent_id && cat.type === form.type).map((cat) => (
                    <option key={cat.id} value={cat.id}>{cat.name}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[10px] uppercase tracking-widest font-black text-slate-500 mb-1">Subcategoria</label>
                <select
                  value={form.subcategoryId}
                  onChange={(e) => {
                    const selectedSubcategory = categories.find((category) => category.id === e.target.value) || null;
                    setForm((p) => ({
                      ...p,
                      subcategoryId: e.target.value,
                      categoryId: selectedSubcategory?.parent_id || p.categoryId,
                    }));
                  }}
                  className="w-full h-[38px] rounded-lg border border-slate-200 px-3 text-sm"
                >
                  <option value="">Selecione a subcategoria...</option>
                  {categories.filter((cat) => cat.parent_id && (!form.categoryId || cat.parent_id === form.categoryId)).map((cat) => (
                    <option key={cat.id} value={cat.id}>{cat.name}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[10px] uppercase tracking-widest font-black text-slate-500 mb-1">Conta / Cartao</label>
                <select value={form.sourceId} onChange={(e) => setForm((p) => ({ ...p, sourceId: e.target.value }))} className="w-full h-[38px] rounded-lg border border-slate-200 px-3 text-sm">
                  <option value="">Sem conta</option>
                  {sourceOptionsForForm.map((source) => (
                    <option key={source.id} value={source.id}>{source.label}</option>
                  ))}
                </select>
              </div>

              {editingRecord && (editingRecord.metadata?.card_statement_generated || Array.isArray(editingRecord.metadata?.card_statement_item_ids)) && (
                <div className="md:col-span-2 rounded-2xl border border-slate-200 bg-slate-50 p-4 space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="text-[10px] uppercase tracking-widest font-black text-slate-500">Lançamentos que compõem esta fatura</p>
                      <p className="text-xs text-slate-500">{statementItemRecords.length} lançamento(s) vinculado(s)</p>
                    </div>
                    <button
                      type="button"
                      onClick={handleUndoStatement}
                      disabled={undoingStatement}
                      className="rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-[10px] font-black uppercase tracking-widest text-red-700 hover:bg-red-100 disabled:opacity-60"
                    >
                      {undoingStatement ? 'Desfazendo...' : 'Desfazer cartão'}
                    </button>
                  </div>

                  <div className="max-h-56 overflow-auto rounded-xl border border-slate-200 bg-white">
                    {statementItemRecords.length === 0 ? (
                      <div className="px-4 py-6 text-center text-xs uppercase tracking-widest text-slate-400">Nenhum lançamento detalhado encontrado.</div>
                    ) : (
                      <table className="w-full text-left">
                        <thead>
                          <tr className="text-[10px] text-slate-400 uppercase tracking-[0.2em] font-black border-b border-slate-100 bg-slate-50/70">
                            <th className="px-4 py-2">Data</th>
                            <th className="px-4 py-2">Lançamento</th>
                            <th className="px-4 py-2">Categoria</th>
                            <th className="px-4 py-2 text-right">Valor</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {statementItemRecords.map((item) => (
                            <tr key={item.id}>
                              <td className="px-4 py-2 text-xs text-slate-600">{formatDate(item.created_at)}</td>
                              <td className="px-4 py-2 text-sm text-slate-800">{item.description}</td>
                              <td className="px-4 py-2 text-xs uppercase tracking-widest text-slate-500">{item.category || 'Geral'}</td>
                              <td className="px-4 py-2 text-right text-sm font-black text-red-600">{formatCurrency(Number(item.value || 0))}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="p-4 border-t border-slate-100 bg-slate-50/60 flex gap-3">
              <button onClick={() => setIsModalOpen(false)} className="flex-1 h-[38px] rounded-lg border border-slate-200 text-xs font-bold uppercase tracking-widest text-slate-600">Cancelar</button>
              <button onClick={handleSave} disabled={saving} className="flex-[2] h-[38px] rounded-lg bg-[#3b597b] text-white text-xs font-black uppercase tracking-widest disabled:opacity-60 inline-flex items-center justify-center gap-2">
                {saving ? <Loader2 className="animate-spin" size={14} /> : <CheckCircle2 size={14} />} Confirmar
              </button>
            </div>
          </div>
        </div>
      )}

      {overageSettleRecord && (
        <OverageSettleModal
          recordId={overageSettleRecord.id}
          titulo={getDisplayDescription(overageSettleRecord)}
          tenantName={overageSettleRecord.tenant_name}
          valor={Number(overageSettleRecord.value || 0)}
          onClose={() => setOverageSettleRecord(null)}
          onDone={async (warnings) => {
            setOverageSettleRecord(null);
            if (warnings.length > 0) alert(`Baixa registrada, com avisos:\n- ${warnings.join("\n- ")}`);
            await loadData();
          }}
        />
      )}

      {isSettleModalOpen && settleRecord && (
        <div className="fixed inset-0 z-[170] bg-black/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white rounded-t-2xl sm:rounded-3xl shadow-2xl w-full max-w-2xl max-h-[90dvh] flex flex-col border border-slate-200 overflow-hidden pb-safe">
            <div className="p-4 sm:p-5 border-b border-slate-100 bg-slate-50/60 flex items-center justify-between shrink-0">
              <h2 className="text-xs font-black uppercase tracking-widest text-slate-800">Baixar lancamento</h2>
              <button onClick={() => setIsSettleModalOpen(false)} className="text-slate-400 hover:text-slate-700 p-1"><X size={18} /></button>
            </div>

            <div className="p-4 sm:p-5 grid grid-cols-1 md:grid-cols-2 gap-4 overflow-y-auto">
              <div className="md:col-span-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
                <p className="text-sm font-semibold text-slate-800">{getDisplayDescription(settleRecord)}</p>
                <p className="text-xs text-slate-500 mt-1">Valor original: {formatCurrency(Number(settleRecord.value || 0))}</p>
              </div>

              <div>
                <label className="block text-[10px] uppercase tracking-widest font-black text-slate-500 mb-1">Valor pago</label>
                <input type="number" value={settleForm.paidAmount} onChange={(e) => setSettleForm((p) => ({ ...p, paidAmount: e.target.value }))} className="w-full h-[38px] rounded-lg border border-slate-200 px-3 text-sm" />
              </div>

              <div>
                <label className="block text-[10px] uppercase tracking-widest font-black text-slate-500 mb-1">Metodo</label>
                <select value={settleForm.paymentMethod} onChange={(e) => setSettleForm((p) => ({ ...p, paymentMethod: e.target.value }))} className="w-full h-[38px] rounded-lg border border-slate-200 px-3 text-sm">
                  {paymentMethods.map((method) => <option key={method} value={method}>{method}</option>)}
                </select>
              </div>

              <div className="md:col-span-2">
                <label className="block text-[10px] uppercase tracking-widest font-black text-slate-500 mb-1">Conta bancaria</label>
                <select value={settleForm.bankAccountId} onChange={(e) => setSettleForm((p) => ({ ...p, bankAccountId: e.target.value }))} className="w-full h-[38px] rounded-lg border border-slate-200 px-3 text-sm">
                  <option value="">Sem conta bancaria</option>
                  {accounts.map((account) => (
                    <option key={account.id} value={account.id}>{`${account.bank_name || "Banco"} - ${account.name}`}</option>
                  ))}
                </select>
              </div>

              <div className="md:col-span-2 space-y-2">
                <label className="flex items-center gap-2 text-xs text-slate-700">
                  <input type="radio" checked={settleForm.differenceHandling === "adjust"} onChange={() => setSettleForm((p) => ({ ...p, differenceHandling: "adjust" }))} />
                  Fechar lancamento com valor pago.
                </label>
                <label className="flex items-center gap-2 text-xs text-slate-700">
                  <input type="radio" checked={settleForm.differenceHandling === "keep_open"} onChange={() => setSettleForm((p) => ({ ...p, differenceHandling: "keep_open" }))} />
                  Manter diferenca em aberto.
                </label>
              </div>
            </div>

            <div className="p-4 border-t border-slate-100 bg-slate-50/60 flex gap-3 justify-end">
              <button onClick={() => setIsSettleModalOpen(false)} className="h-[38px] rounded-lg border border-slate-200 px-4 text-xs font-bold uppercase tracking-widest text-slate-600">Cancelar</button>
              <button onClick={handleSettle} disabled={settling} className="h-[38px] rounded-lg bg-emerald-600 px-4 text-xs font-black uppercase tracking-widest text-white disabled:opacity-60 inline-flex items-center gap-2">
                {settling ? <Loader2 className="animate-spin" size={14} /> : <Wallet size={14} />} Confirmar baixa
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
