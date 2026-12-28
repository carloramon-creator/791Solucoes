"use client";

import { holdingAuthFetch } from '@/lib/holding-auth-fetch';
import { useEffect, useState } from 'react';
import { supabaseGlass } from '@/lib/supabase-glass';
import { createSupabaseBrowser } from '@/lib/supabase-browser';
import { ArrowLeft, Check, Save, Layers, AlertCircle, ChevronDown, ChevronRight, Loader2 } from 'lucide-react';
import Link from 'next/link';

interface Module {
  id: string;
  nome: string;
  ordem?: number;
  slug?: string;
  parent_slug?: string;
}

const supabase = createSupabaseBrowser();

// Função auxiliar para formatar moeda brasileira em tempo real
const formatCurrency = (value: string) => {
  if (!value) return '';
  const digits = value.replace(/\D/g, '');
  const amount = Number(digits) / 100;
  return new Intl.NumberFormat('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
};

// Função para converter string formatada (1.250,50) de volta para número (1250.50)
const parseCurrency = (formattedValue: string) => {
  return Number(formattedValue.replace(/\D/g, '')) / 100;
};

export default function PlanosGlassPage() {
  const [modules, setModules] = useState<Module[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  // Catálogo por linha de system_plans: o vigente mantém sistema='791glass' intocado
  // e o Mini vive em sistema='791glass-mini', preservando todas as consultas .single() existentes.
  const [planoSistema, setPlanoSistema] = useState<'791glass' | '791glass-mini'>('791glass');
  const isMini = planoSistema === '791glass-mini';
  // Nome comercial editável de cada plano (Prime, Mini, etc.), salvo na linha do plano selecionado.
  const [planName, setPlanName] = useState('');
  
  // Estados do formulário por COMBOS
  const [basePrice, setBasePrice] = useState('');
  const [bundlePrices, setBundlePrices] = useState<Record<string, string>>({
    financeiro: '',
    producao: '',
    comunicacao: '',
    rh: '',
    fiscal: ''
  });

  const [limits, setLimits] = useState({
    usersIncluded: '',
    baseUsersIncluded: '',
    extraUserPrice: '',
    wppDevices: '',
    extraDevicePrice: '',
    wppMessages: '',
    extraMessagePrice: '',
    consultflexBasicPrice: '',
    consultflexCompletePrice: '',
    mktMessages: '', 
    extraMktMessagePrice: '',
    iaEstoqueUsos: '',
    iaEstoquePeriodo: '',
    iaFinanceiroUsos: '',
    iaFinanceiroPeriodo: '',
    iaBalanceteUsos: '',
    iaBalancetePeriodo: '',
    autentiqueDocsIncluded: '',
    autentiqueExtraDocPrice: '',
    baseSignDocsIncluded: '',
    baseSignExtraDocPrice: '',
    whatsappIaMonthlyPrice: '',
    whatsappIaIncludedInteractions: '',
    whatsappIaExtraInteractionPrice: '',
    trialDias: ''
  });
  const [iaTenants, setIaTenants] = useState<Array<{
    id: string;
    nome_fantasia: string | null;
    cnpj: string | null;
    status_assinatura: string | null;
    whatsapp_ia_ativo: boolean;
    whatsapp_ia_limite_mensal: number;
  }>>([]);
  const [savingIaTenantId, setSavingIaTenantId] = useState<string | null>(null);
  const [loadedLimits, setLoadedLimits] = useState<{
    usersIncluded: number;
    wppDevices: number;
    wppMessages: number;
  } | null>(null);
  const [propagationMode, setPropagationMode] = useState<'none' | 'default' | 'all'>('none');

  const [expandedCards, setExpandedCards] = useState<Record<string, boolean>>({});
  const [selectedBasicModules, setSelectedBasicModules] = useState<string[]>([]);

  const BUNDLES = [
    { id: 'financeiro', name: 'Financeiro', items: ['Contas a Pagar', 'Contas a Receber', 'Fluxo de Caixa', 'Agendamentos', 'Bancos'] },
    { id: 'producao', name: 'Produção & Engenharia', items: ['Ordens de Serviço', 'Gestão de Produção', 'Etapas de Produção', 'Relatórios', 'Engenharia de Sacadas', 'Otimização 1D (Barras) e 2D (Chapas de Vidro)'] },
    { id: 'comunicacao', name: 'Comunicação', items: ['WhatsApp Business', 'CRM (Vendas)'] },
    { id: 'rh', name: 'Recursos Humanos (RH)', items: ['Colaboradores', 'Comissões'] },
    { id: 'fiscal', name: 'Notas Fiscais (NF-e)', items: ['NF-e', 'NFC-e'] },
  ];

  // Cálculo do valor total
  const totalFullValue = parseCurrency(basePrice || '0') + 
    Object.values(bundlePrices).reduce((sum, val) => sum + parseCurrency(val || '0'), 0);

  const handleSave = async () => {
    setSaving(true);
    const rawAutentiqueQuota = limits.autentiqueDocsIncluded.trim();
    const rawAutentiquePrice = limits.autentiqueExtraDocPrice.trim();
    const autentiqueQuota = rawAutentiqueQuota === '' ? null : Number(rawAutentiqueQuota);
    const autentiquePrice = rawAutentiquePrice === '' ? null : parseCurrency(rawAutentiquePrice);
    if (autentiqueQuota !== null && (!Number.isSafeInteger(autentiqueQuota) || autentiqueQuota < 0)) {
      setSaving(false);
      alert('A franquia de assinaturas 791 Sign deve ser um número inteiro igual ou maior que zero.');
      return;
    }
    if (autentiquePrice !== null && (!Number.isFinite(autentiquePrice) || autentiquePrice < 0)) {
      setSaving(false);
      alert('O valor por documento excedente deve ser igual ou maior que zero.');
      return;
    }
    const rawBaseSignQuota = limits.baseSignDocsIncluded.trim();
    const rawBaseSignPrice = limits.baseSignExtraDocPrice.trim();
    const baseSignQuota = isMini || rawBaseSignQuota === '' ? null : Number(rawBaseSignQuota);
    const baseSignPrice = isMini || rawBaseSignPrice === '' ? null : parseCurrency(rawBaseSignPrice);
    if (baseSignQuota !== null && (!Number.isSafeInteger(baseSignQuota) || baseSignQuota < 0)) {
      setSaving(false);
      alert('A franquia de assinaturas do Plano Base deve ser um número inteiro igual ou maior que zero.');
      return;
    }
    if (baseSignPrice !== null && (!Number.isFinite(baseSignPrice) || baseSignPrice < 0)) {
      setSaving(false);
      alert('O valor por assinatura excedente no Plano Base deve ser igual ou maior que zero.');
      return;
    }
    const nextUsersIncluded = Number(limits.usersIncluded || 0);
    const nextBaseUsersIncluded = isMini || limits.baseUsersIncluded.trim() === ''
      ? null
      : Math.max(1, Math.trunc(Number(limits.baseUsersIncluded) || 0));
    const nextWppDevices = Number(limits.wppDevices || 0);
    const nextWppMessages = Number(limits.wppMessages || 0);
    const nextIaLimits = {
      iaEstoqueUsos: limits.iaEstoqueUsos === '' ? null : Number(limits.iaEstoqueUsos),
      iaEstoquePeriodo: limits.iaEstoquePeriodo || null,
      iaFinanceiroUsos: limits.iaFinanceiroUsos === '' ? null : Number(limits.iaFinanceiroUsos),
      iaFinanceiroPeriodo: limits.iaFinanceiroPeriodo || null,
      iaBalanceteUsos: limits.iaBalanceteUsos === '' ? null : Number(limits.iaBalanceteUsos),
      iaBalancetePeriodo: limits.iaBalancetePeriodo || null,
    };
    const nextTrialDias = isMini || limits.trialDias === ''
      ? null
      : Math.min(365, Math.max(1, Math.trunc(Number(limits.trialDias) || 0))) || null;
    
    const payload = {
      name: planName.trim() || (planoSistema === '791glass-mini' ? 'Mini' : '791glass'), 
      sistema: planoSistema, 
      base_price: parseCurrency(basePrice) || 0,
      bundle_prices: Object.fromEntries(
        Object.entries(bundlePrices).map(([k, v]) => [k, parseCurrency(v)])
      ), 
      system_limits: {
        ...limits,
        usersIncluded: nextUsersIncluded,
        baseUsersIncluded: nextBaseUsersIncluded,
        wppDevices: nextWppDevices,
        wppMessages: nextWppMessages,
        extraUserPrice: parseCurrency(limits.extraUserPrice),
        extraDevicePrice: parseCurrency(limits.extraDevicePrice),
        extraMessagePrice: parseCurrency(limits.extraMessagePrice),
        consultflexBasicPrice: parseCurrency(limits.consultflexBasicPrice),
        consultflexCompletePrice: parseCurrency(limits.consultflexCompletePrice),
        mktMessages: Number(limits.mktMessages || 0),  
        extraMktMessagePrice: parseCurrency(limits.extraMktMessagePrice),
        autentiqueDocsIncluded: autentiqueQuota,
        autentiqueExtraDocPrice: autentiquePrice,
        baseSignDocsIncluded: baseSignQuota,
        baseSignExtraDocPrice: baseSignPrice,
        whatsappIaMonthlyPrice: limits.whatsappIaMonthlyPrice.trim() === '' ? null : parseCurrency(limits.whatsappIaMonthlyPrice),
        whatsappIaIncludedInteractions: limits.whatsappIaIncludedInteractions.trim() === '' ? null : Math.max(0, Math.trunc(Number(limits.whatsappIaIncludedInteractions) || 0)),
        whatsappIaExtraInteractionPrice: limits.whatsappIaExtraInteractionPrice.trim() === '' ? null : parseCurrency(limits.whatsappIaExtraInteractionPrice),
        trialDias: nextTrialDias,
        ...nextIaLimits,
      },
      included_modules: selectedBasicModules
    };

    try {
      const { error } = await supabase
        .from('system_plans')
        .upsert({
          ...payload,
          segment: 'glass'
        }, { onConflict: 'sistema' });

      if (error) throw error;

      let propagatedCount = 0;
      if (propagationMode !== 'none') {
        const response = await holdingAuthFetch('/api/admin/propagate-glass-limits', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            mode: propagationMode,
            plano: planoSistema === '791glass-mini' ? 'mini' : 'padrao',
            loadedLimits,
            nextLimits: {
              usersIncluded: nextUsersIncluded,
              wppDevices: nextWppDevices,
              wppMessages: nextWppMessages,
              mktMessages: Number(limits.mktMessages || 0),
              extraMktMessagePrice: parseCurrency(limits.extraMktMessagePrice),
              extraMessagePrice: parseCurrency(limits.extraMessagePrice),
            },
            iaLimits: nextIaLimits,
            trialDias: nextTrialDias,
          }),
        });

        const payload = await response.json();

        if (!response.ok) {
          throw new Error(payload?.error || 'Falha ao propagar limites para vidracarias.');
        }

        propagatedCount = Number(payload?.updated || 0);
      }

      setLoadedLimits({
        usersIncluded: nextUsersIncluded,
        wppDevices: nextWppDevices,
        wppMessages: nextWppMessages,
      });

      const propagationLabel =
        propagationMode === 'none'
          ? 'somente para novas vidracarias'
          : propagationMode === 'default'
            ? 'vidracarias padrao foram atualizadas'
            : 'todas as vidracarias foram atualizadas';

      const details = propagationMode === 'none'
        ? propagationLabel
        : `${propagationLabel} (${propagatedCount} vidracaria(s) atualizada(s))`;

      alert(`✅ Plano salvo com sucesso! (${details})`);
    } catch (err: any) {
      console.error("Erro ao salvar:", err);
      alert(`❌ Erro ao salvar: ${err.message}`);
    } finally {
      setSaving(false);
    }
  };

  const toggleExpand = (e: React.MouseEvent, id: string) => {
    e.preventDefault();
    setExpandedCards(prev => ({ ...prev, [id]: !prev[id] }));
  };

  const toggleBasicModule = (mod: Module) => {
    setSelectedBasicModules(prev => {
      const isSelected = prev.includes(mod.id);
      let newSelection = [...prev];

      if (isSelected) {
        // Desmarcar
        newSelection = newSelection.filter(id => id !== mod.id);
        // Se for um menu pai, desmarca todos os filhos dele automaticamente
        if (!mod.parent_slug) {
          const childrenIds = modules.filter(m => m.parent_slug === mod.slug).map(c => c.id);
          newSelection = newSelection.filter(id => !childrenIds.includes(id));
        }
      } else {
        // Marcar
        newSelection.push(mod.id);
        // Se for um menu pai, marca todos os filhos dele automaticamente
        if (!mod.parent_slug) {
          const children = modules.filter(m => m.parent_slug === mod.slug);
          children.forEach(c => {
            if (!newSelection.includes(c.id)) newSelection.push(c.id);
          });
        } else {
          // Se for um filho sendo marcado, podemos opcionalmente marcar o pai também para fazer sentido
          const parent = modules.find(m => m.slug === mod.parent_slug);
          if (parent && !newSelection.includes(parent.id)) {
            newSelection.push(parent.id);
          }
        }
      }
      return newSelection;
    });
  };

  useEffect(() => {
    async function fetchPlan() {
      try {
        setLoading(true);
        setErrorMsg('');
        const { data: planData, error: planError } = await supabase
          .from('system_plans')
          .select('*')
          .eq('sistema', planoSistema)
          .maybeSingle();

        if (planError) throw planError;

        // Plano ainda não cadastrado (ex.: Mini novo): formulário limpo para criar.
        setSelectedBasicModules(planData?.included_modules || []);
        setPlanName(planData?.name || '');
        setBasePrice(planData ? formatCurrency(String(Math.round((planData.base_price || 0) * 100))) : '');
        const formattedBundles: Record<string, string> = { financeiro: '', producao: '', comunicacao: '', rh: '', fiscal: '' };
        Object.entries(planData?.bundle_prices || {}).forEach(([k, v]: [string, any]) => {
          formattedBundles[k] = formatCurrency(String(Math.round(Number(v || 0) * 100)));
        });
        setBundlePrices(prev => ({ ...prev, ...formattedBundles }));

        {
          const sl = planData?.system_limits || {};
          const usersIncluded = Number(sl.usersIncluded || 0);
          const wppDevices = Number(sl.wppDevices || 0);
          const wppMessages = Number(sl.wppMessages || 0);

          setLoadedLimits(planData ? { usersIncluded, wppDevices, wppMessages } : null);

          setLimits({
            usersIncluded: String(usersIncluded || ''),
            baseUsersIncluded: sl.baseUsersIncluded == null ? '' : String(sl.baseUsersIncluded),
            extraUserPrice: formatCurrency(String(Math.round(Number(sl.extraUserPrice || 0) * 100))),
            wppDevices: String(wppDevices || ''),
            extraDevicePrice: formatCurrency(String(Math.round(Number(sl.extraDevicePrice || 0) * 100))),
            wppMessages: String(wppMessages || ''),
            extraMessagePrice: formatCurrency(String(Math.round(Number(sl.extraMessagePrice || 0) * 100))),
            consultflexBasicPrice: formatCurrency(String(Math.round(Number(sl.consultflexBasicPrice || 0) * 100))),
            consultflexCompletePrice: formatCurrency(String(Math.round(Number(sl.consultflexCompletePrice || 0) * 100))),
            mktMessages: String(Number(sl.mktMessages || 0) || ''), 
            extraMktMessagePrice: formatCurrency(String(Math.round(Number(sl.extraMktMessagePrice || 0) * 100))),
            iaEstoqueUsos: sl.iaEstoqueUsos == null ? '' : String(sl.iaEstoqueUsos),
            iaEstoquePeriodo: sl.iaEstoquePeriodo || '',
            iaFinanceiroUsos: sl.iaFinanceiroUsos == null ? '' : String(sl.iaFinanceiroUsos),
            iaFinanceiroPeriodo: sl.iaFinanceiroPeriodo || '',
            iaBalanceteUsos: sl.iaBalanceteUsos == null ? '' : String(sl.iaBalanceteUsos),
            iaBalancetePeriodo: sl.iaBalancetePeriodo || '',
            autentiqueDocsIncluded: sl.autentiqueDocsIncluded == null ? '' : String(sl.autentiqueDocsIncluded),
            autentiqueExtraDocPrice: sl.autentiqueExtraDocPrice == null
              ? ''
              : formatCurrency(String(Math.round(Number(sl.autentiqueExtraDocPrice) * 100))),
            baseSignDocsIncluded: sl.baseSignDocsIncluded == null ? '' : String(sl.baseSignDocsIncluded),
            baseSignExtraDocPrice: sl.baseSignExtraDocPrice == null
              ? ''
              : formatCurrency(String(Math.round(Number(sl.baseSignExtraDocPrice) * 100))),
            whatsappIaMonthlyPrice: sl.whatsappIaMonthlyPrice == null
              ? '197,00'
              : formatCurrency(String(Math.round(Number(sl.whatsappIaMonthlyPrice) * 100))),
            whatsappIaIncludedInteractions: sl.whatsappIaIncludedInteractions == null
              ? '500'
              : String(sl.whatsappIaIncludedInteractions),
            whatsappIaExtraInteractionPrice: sl.whatsappIaExtraInteractionPrice == null
              ? '0,35'
              : formatCurrency(String(Math.round(Number(sl.whatsappIaExtraInteractionPrice) * 100))),
            trialDias: sl.trialDias == null ? '' : String(sl.trialDias)
          });
        }

        // Carregar módulos do Glass para o seletor
        const { data: mData } = await supabaseGlass.from('modules').select('*').order('ordem');
        if (mData) setModules(mData);

        // Carregar tenants do Glass para gestão do add-on Atendente IA WhatsApp
        fetch('/api/admin/glass-whatsapp-ia')
          .then((r) => r.ok ? r.json() : null)
          .then((payload) => {
            if (Array.isArray(payload?.tenants)) setIaTenants(payload.tenants);
          })
          .catch(() => {});
      } catch (err: any) {
        console.error('Erro ao carregar dados:', err.message);
        setErrorMsg(`Erro ao carregar: ${err.message}`);
      } finally {
        setLoading(false);
      }
    }

    fetchPlan();
  }, [planoSistema]);

  const renderBundles = () => {
    return (
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
        {BUNDLES.map(bundle => (
          <div key={bundle.id} className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm flex flex-col hover:border-[#3b597b] transition-all">
            <div className="bg-slate-50/50 p-4 border-b border-slate-100 flex items-center justify-between">
              <h3 className="font-bold text-slate-800 text-sm uppercase tracking-wide">{bundle.name}</h3>
              <div className="relative w-32 shrink-0">
                <span className="absolute left-2.5 top-[11px] text-[11px] font-bold text-[#3b597b]">R$</span>
                <input 
                  type="text" 
                  placeholder="0,00" 
                  value={bundlePrices[bundle.id] || ''}
                  onChange={(e) => setBundlePrices(prev => ({ ...prev, [bundle.id]: formatCurrency(e.target.value) }))}
                  className="w-full bg-white border border-slate-300 text-slate-900 text-xs font-black rounded-md pl-8 pr-2 h-[40px] focus:outline-none focus:border-[#3b597b] focus:ring-1 focus:ring-[#3b597b]" 
                />
              </div>
            </div>
            <div className="p-4 bg-white flex flex-wrap gap-2">
              {bundle.items.map(item => (
                <span key={item} className="bg-slate-50 text-slate-500 text-[10px] font-bold px-2.5 py-1 rounded-full border border-slate-100 uppercase tracking-tighter">
                  {item}
                </span>
              ))}
            </div>
          </div>
        ))}
      </div>
    );
  };

  return (
    <div className="mx-auto max-w-[1200px] space-y-6 animate-in fade-in duration-500 pb-12">
      
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-8">
        <div>
          <h1 className="text-2xl font-bold text-slate-800 tracking-tight uppercase flex items-center gap-2">
            <Layers className="text-[#3b597b]" size={24} />
            Configuração de Planos (Glass)
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Defina o preço base e o valor de cada módulo opcional (combos).
          </p>
        </div>
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2 bg-white border border-slate-200 rounded-md px-3 h-[40px] shadow-sm">
            <label className="text-[10px] font-bold uppercase tracking-widest text-slate-500">Plano</label>
            <select
              value={planoSistema}
              onChange={(e) => setPlanoSistema(e.target.value as '791glass' | '791glass-mini')}
              className="bg-transparent text-[12px] font-semibold text-slate-700 focus:outline-none"
            >
              <option value="791glass">791 Prime (vigente)</option>
              <option value="791glass-mini">Mini</option>
            </select>
          </div>
          <div className="hidden md:flex items-center gap-2 bg-white border border-slate-200 rounded-md px-3 h-[40px] shadow-sm">
            <label className="text-[10px] font-bold uppercase tracking-widest text-slate-500">Aplicacao</label>
            <select
              value={propagationMode}
              onChange={(e) => setPropagationMode(e.target.value as 'none' | 'default' | 'all')}
              className="bg-transparent text-[12px] font-semibold text-slate-700 focus:outline-none"
            >
              <option value="none">Somente novas vidracarias</option>
              <option value="default">Atualizar vidracarias padrao</option>
              <option value="all">Atualizar todas as vidracarias</option>
            </select>
          </div>
          <Link href="/" className="px-4 py-2 bg-white border border-slate-200 text-slate-700 rounded-md text-sm font-semibold hover:bg-slate-50 transition-colors flex items-center gap-2 shadow-sm">
            <ArrowLeft size={16} /> Voltar
          </Link>
          <button 
            onClick={handleSave}
            disabled={saving}
            className={`px-5 py-2 text-white rounded-md text-sm font-semibold transition-colors flex items-center gap-2 shadow-sm ${saving ? 'bg-slate-400 cursor-not-allowed' : 'bg-[#3b597b] hover:bg-[#2e4763]'}`}
          >
            {saving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
            {saving ? 'Salvando...' : 'Salvar Configurações'}
          </button>
        </div>
      </div>

      <div className="md:hidden bg-white border border-slate-200 rounded-xl p-3 shadow-sm">
        <label className="block text-[10px] font-bold uppercase tracking-widest text-slate-500 mb-2">Aplicacao ao salvar</label>
        <select
          value={propagationMode}
          onChange={(e) => setPropagationMode(e.target.value as 'none' | 'default' | 'all')}
          className="w-full bg-white border border-slate-300 rounded-md h-[40px] px-3 text-sm font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-[#3b597b]/20 focus:border-[#3b597b]"
        >
          <option value="none">Somente novas vidracarias</option>
          <option value="default">Atualizar vidracarias padrao</option>
          <option value="all">Atualizar todas as vidracarias</option>
        </select>
      </div>

      {errorMsg && (
        <div className="bg-red-50 border border-red-200 text-red-700 p-4 rounded-xl flex items-start gap-3">
          <AlertCircle size={20} className="shrink-0 mt-0.5" />
          <p className="text-sm font-medium">{errorMsg}</p>
        </div>
      )}

      {/* Box 1: Valor do Plano */}
      <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
        <div className="bg-slate-50/50 px-6 py-4 border-b border-slate-200">
          <h2 className="text-sm font-bold text-slate-800 uppercase tracking-wide">
            {isMini ? 'Plano Único (Sistema Completo)' : 'Plano Básico (Orçamentos/Materiais)'}
          </h2>
        </div>
        <div className="p-6">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
            <div>
              <label className="block text-[13px] font-semibold text-slate-700 mb-1.5 uppercase tracking-tight">Nome do plano</label>
              <input
                type="text"
                placeholder={isMini ? 'Mini' : '791 Prime'}
                value={planName}
                onChange={(e) => setPlanName(e.target.value)}
                className="w-full bg-white border border-slate-300 text-slate-900 text-sm font-black rounded-md px-3 h-[44px] focus:outline-none focus:ring-2 focus:ring-[#3b597b]/20 focus:border-[#3b597b] transition-all"
              />
            </div>
            <div>
              <label className="block text-[13px] font-semibold text-slate-700 mb-1.5 uppercase tracking-tight">
                {isMini ? 'Valor mensal do plano único (R$)' : 'Valor mensal do plano base (R$)'}
              </label>
              <div className="relative">
                <span className="absolute left-3 top-2.5 text-slate-400 font-bold text-sm">R$</span>
                <input 
                  type="text" 
                  placeholder="0,00"
                  value={basePrice}
                  onChange={(e) => setBasePrice(formatCurrency(e.target.value))}
                  className="w-full bg-white border border-slate-300 text-slate-900 text-sm font-black rounded-md pl-9 pr-3 h-[44px] focus:outline-none focus:ring-2 focus:ring-[#3b597b]/20 focus:border-[#3b597b] transition-all"
                />
              </div>
            </div>

            {isMini ? (
              <div className="bg-emerald-50/60 p-4 rounded-xl border border-dashed border-emerald-200">
                <label className="block text-[11px] font-bold text-emerald-700 mb-1.5 uppercase tracking-widest">Valor fixo</label>
                <p className="text-[11px] font-semibold text-emerald-700">Todos os módulos inclusos no preço, sem combos adicionais.</p>
              </div>
            ) : (
              <div className="bg-slate-50/80 p-4 rounded-xl border border-dashed border-slate-200">
                <label className="block text-[11px] font-bold text-[#3b597b] mb-1.5 uppercase tracking-widest">Valor de Todos os Combos Somados</label>
                <div className="flex items-baseline gap-2">
                  <span className="text-2xl font-black text-[#3b597b]">
                    {new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(totalFullValue)}
                  </span>
                  <span className="text-[10px] font-bold text-slate-400 uppercase">/ Mês</span>
                </div>
              </div>
            )}
          </div>

          <div className="mt-6 pt-6 border-t border-slate-100">
            <label className="block text-[10px] font-bold text-slate-400 mb-3 uppercase tracking-widest">
              {isMini ? 'Recursos Inclusos no Plano Único (sistema completo):' : 'Recursos Inclusos no Plano Base:'}
            </label>
            <div className="flex flex-wrap gap-2">
              {(isMini
                ? ['ORÇAMENTOS', 'MATERIAIS (VIDROS/ALUMÍNIOS)', 'PESSOAS (CLIENTES/FORNEC.)', 'DASHBOARD', 'CONFIGURAÇÕES',
                  'FINANCEIRO', 'PRODUÇÃO & ENGENHARIA', 'COMUNICAÇÃO (WHATSAPP/CRM)', 'RECURSOS HUMANOS', 'NOTAS FISCAIS']
                : ['ORÇAMENTOS', 'MATERIAIS (VIDROS/ALUMÍNIOS)', 'PESSOAS (CLIENTES/FORNEC.)', 'DASHBOARD', 'CONFIGURAÇÕES']).map(tag => (
                <span key={tag} className="bg-emerald-50 text-emerald-600 text-[9px] font-black px-3 py-1.5 rounded-lg border border-emerald-100 uppercase tracking-tight">
                  {tag}
                </span>
              ))}
            </div>
            {isMini && (
              <p className="mt-3 text-[11px] font-medium text-slate-500">
                Otimização de chapas de vidro (2D) é exclusiva do plano 791 Prime (combo Produção) e não faz parte do Plano Mini.
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Box 2: Combos Opcionais (ocultos no Mini: plano único com tudo incluso) */}
      {!isMini && (
      <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
        <div className="bg-slate-50/50 px-6 py-4 border-b border-slate-200">
          <h2 className="text-sm font-bold text-slate-800 uppercase tracking-wide">Módulos de Expansão (Combos)</h2>
        </div>
        <div className="p-6 bg-slate-50/30">
          {loading ? (
            <div className="flex items-center justify-center py-8 text-slate-400 text-sm">Carregando módulos...</div>
          ) : (
            renderBundles()
          )}
        </div>
      </div>
      )}

      {/* Limitadores e Extras Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="space-y-6">
          {!isMini && (
            /* Box 3.5: Período de trial para novos cadastros */
            <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
              <div className="bg-slate-50/50 px-6 py-4 border-b border-slate-200">
                <h2 className="text-sm font-bold text-slate-800 uppercase tracking-wide">Período de Trial (novos cadastros)</h2>
                <p className="text-[11px] text-slate-500 mt-1">Dias de teste grátis com todos os módulos ao cadastrar uma nova vidraçaria. Vazio = padrão de 30 dias. Com aplicação &quot;Atualizar todas as vidraçarias&quot;, os trials em andamento são recalculados (cadastro + novos dias).</p>
              </div>
              <div className="p-6 flex items-center gap-3">
                <input
                  type="number" min={1} max={365} placeholder="30"
                  value={limits.trialDias}
                  onChange={(e) => setLimits(prev => ({ ...prev, trialDias: e.target.value }))}
                  className="w-28 bg-white border border-slate-300 text-slate-900 text-sm font-bold rounded-md px-3 h-[44px] text-center focus:outline-none focus:ring-2 focus:ring-[#3b597b]/20 focus:border-[#3b597b] transition-all"
                />
                <span className="text-[11px] font-bold uppercase tracking-widest text-slate-400">dia(s) de teste grátis</span>
              </div>
            </div>
          )}
          {/* Box 4: Limite de Usuários */}
          <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
            <div className="bg-slate-50/50 px-6 py-4 border-b border-slate-200">
              <h2 className="text-sm font-bold text-slate-800 uppercase tracking-wide">Limite de Usuários do Sistema</h2>
            </div>
            <div className="p-6 space-y-4">
              <div className="flex flex-col sm:flex-row gap-4">
                <div className="flex-1">
                  <label className="block text-[12px] font-semibold text-slate-700 mb-1.5 uppercase tracking-tight">
                    {isMini ? 'Limite de usuários (Incluso)' : 'Limite com 1+ combos (Incluso)'}
                  </label>
                  <input
                    type="number" 
                    placeholder="Ex: 10"
                    value={limits.usersIncluded}
                    onChange={(e) => setLimits(prev => ({ ...prev, usersIncluded: e.target.value }))}
                    className="w-full bg-white border border-slate-300 text-slate-900 text-sm font-bold rounded-md px-3 h-[44px] focus:outline-none focus:ring-2 focus:ring-[#3b597b]/20 focus:border-[#3b597b] transition-all"
                  />
                </div>
                <div className="flex-1">
                  <label className="block text-[12px] font-semibold text-slate-700 mb-1.5 uppercase tracking-tight">Valor por usuário adicional (R$)</label>
                  <div className="relative">
                    <span className="absolute left-3 top-2.5 text-slate-400 font-bold text-xs">R$</span>
                    <input 
                      type="text" 
                      placeholder="0,00"
                      value={limits.extraUserPrice}
                      onChange={(e) => setLimits(prev => ({ ...prev, extraUserPrice: formatCurrency(e.target.value) }))}
                      className="w-full bg-white border border-slate-300 text-slate-900 text-sm font-bold rounded-md pl-9 pr-3 h-[44px] focus:outline-none focus:ring-2 focus:ring-[#3b597b]/20 focus:border-[#3b597b] transition-all"
                    />
                  </div>
                </div>
              </div>
              {!isMini && (
                <div className="pt-4 border-t border-slate-100">
                  <label className="block text-[12px] font-semibold text-slate-700 mb-1.5 uppercase tracking-tight">
                    Usuários no Plano Base (sem combos)
                  </label>
                  <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                    <input
                      type="number"
                      min={1}
                      placeholder="Ex: 2"
                      value={limits.baseUsersIncluded}
                      onChange={(e) => setLimits(prev => ({ ...prev, baseUsersIncluded: e.target.value }))}
                      className="w-full sm:w-32 bg-white border border-slate-300 text-slate-900 text-sm font-bold rounded-md px-3 h-[44px] focus:outline-none focus:ring-2 focus:ring-[#3b597b]/20 focus:border-[#3b597b] transition-all"
                    />
                    <p className="text-[11px] font-medium text-slate-500">
                      Aplicado quando o cliente contrata apenas o Plano Base (sem combos). Ao selecionar 1 ou mais combos, libera automaticamente o limite completo acima.
                    </p>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Box 4.1: Cobrança ConsultFlex */}
          <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
            <div className="bg-slate-50/50 px-6 py-4 border-b border-slate-200">
              <h2 className="text-sm font-bold text-slate-800 uppercase tracking-wide">Cobrança ConsultFlex</h2>
            </div>
            <div className="p-6 grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-[12px] font-semibold text-slate-700 mb-1.5 uppercase tracking-tight">Consulta Básica (R$)</label>
                <div className="relative">
                  <span className="absolute left-3 top-2.5 text-slate-400 font-bold text-xs">R$</span>
                  <input
                    type="text"
                    placeholder="0,00"
                    value={limits.consultflexBasicPrice}
                    onChange={(e) => setLimits(prev => ({ ...prev, consultflexBasicPrice: formatCurrency(e.target.value) }))}
                    className="w-full bg-white border border-slate-300 text-slate-900 text-sm font-bold rounded-md pl-9 pr-3 h-[44px] focus:outline-none focus:ring-2 focus:ring-[#3b597b]/20 focus:border-[#3b597b] transition-all"
                  />
                </div>
              </div>
              <div>
                <label className="block text-[12px] font-semibold text-slate-700 mb-1.5 uppercase tracking-tight">Consulta Completa (R$)</label>
                <div className="relative">
                  <span className="absolute left-3 top-2.5 text-slate-400 font-bold text-xs">R$</span>
                  <input
                    type="text"
                    placeholder="0,00"
                    value={limits.consultflexCompletePrice}
                    onChange={(e) => setLimits(prev => ({ ...prev, consultflexCompletePrice: formatCurrency(e.target.value) }))}
                    className="w-full bg-white border border-slate-300 text-slate-900 text-sm font-bold rounded-md pl-9 pr-3 h-[44px] focus:outline-none focus:ring-2 focus:ring-[#3b597b]/20 focus:border-[#3b597b] transition-all"
                  />
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Box 4.2: Cotas de uso das IAs */}
        <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
          <div className="bg-slate-50/50 px-6 py-4 border-b border-slate-200">
            <h2 className="text-sm font-bold text-slate-800 uppercase tracking-wide">Cotas de IA (por vidraçaria)</h2>
            <p className="text-[11px] text-slate-500 mt-1">Somente execuções concluídas com sucesso consomem a cota. Vazio = sem limite.</p>
          </div>
          <div className="p-6 space-y-5">
            <div>
              <label className="block text-[12px] font-semibold text-slate-700 mb-1.5 uppercase tracking-tight">IA de Estoque</label>
              <div className="flex items-center gap-3">
                <input
                  type="number" min={0} placeholder="Ex: 1"
                  value={limits.iaEstoqueUsos}
                  onChange={(e) => setLimits(prev => ({ ...prev, iaEstoqueUsos: e.target.value }))}
                  className="w-24 bg-white border border-slate-300 text-slate-900 text-sm font-bold rounded-md px-3 h-[44px] text-center focus:outline-none focus:ring-2 focus:ring-[#3b597b]/20 focus:border-[#3b597b] transition-all"
                />
                <span className="text-[11px] font-bold uppercase tracking-widest text-slate-400 shrink-0">uso(s)</span>
                <select
                  value={limits.iaEstoquePeriodo}
                  onChange={(e) => setLimits(prev => ({ ...prev, iaEstoquePeriodo: e.target.value }))}
                  className="flex-1 bg-white border border-slate-300 text-slate-900 text-sm font-bold rounded-md px-3 h-[44px] focus:outline-none focus:ring-2 focus:ring-[#3b597b]/20 focus:border-[#3b597b] transition-all"
                >
                  <option value="">Sem limite</option>
                  <option value="semana">Por semana (seg-dom)</option>
                  <option value="mes">Por mês (civil)</option>
                </select>
              </div>
            </div>
            <div className="pt-5 border-t border-slate-100">
              <label className="block text-[12px] font-semibold text-slate-700 mb-1.5 uppercase tracking-tight">IA Financeira</label>
              <div className="flex items-center gap-3">
                <input
                  type="number" min={0} placeholder="Ex: 1"
                  value={limits.iaFinanceiroUsos}
                  onChange={(e) => setLimits(prev => ({ ...prev, iaFinanceiroUsos: e.target.value }))}
                  className="w-24 bg-white border border-slate-300 text-slate-900 text-sm font-bold rounded-md px-3 h-[44px] text-center focus:outline-none focus:ring-2 focus:ring-[#3b597b]/20 focus:border-[#3b597b] transition-all"
                />
                <span className="text-[11px] font-bold uppercase tracking-widest text-slate-400 shrink-0">uso(s)</span>
                <select
                  value={limits.iaFinanceiroPeriodo}
                  onChange={(e) => setLimits(prev => ({ ...prev, iaFinanceiroPeriodo: e.target.value }))}
                  className="flex-1 bg-white border border-slate-300 text-slate-900 text-sm font-bold rounded-md px-3 h-[44px] focus:outline-none focus:ring-2 focus:ring-[#3b597b]/20 focus:border-[#3b597b] transition-all"
                >
                  <option value="">Sem limite</option>
                  <option value="semana">Por semana (seg-dom)</option>
                  <option value="mes">Por mês (civil)</option>
                </select>
              </div>
            </div>
            <div className="pt-5 border-t border-slate-100">
              <label className="block text-[12px] font-semibold text-slate-700 mb-1.5 uppercase tracking-tight">IA de Balancete (análise profunda)</label>
              <div className="flex items-center gap-3">
                <input
                  type="number" min={0} placeholder="Ex: 1"
                  value={limits.iaBalanceteUsos}
                  onChange={(e) => setLimits(prev => ({ ...prev, iaBalanceteUsos: e.target.value }))}
                  className="w-24 bg-white border border-slate-300 text-slate-900 text-sm font-bold rounded-md px-3 h-[44px] text-center focus:outline-none focus:ring-2 focus:ring-[#3b597b]/20 focus:border-[#3b597b] transition-all"
                />
                <span className="text-[11px] font-bold uppercase tracking-widest text-slate-400 shrink-0">uso(s)</span>
                <select
                  value={limits.iaBalancetePeriodo}
                  onChange={(e) => setLimits(prev => ({ ...prev, iaBalancetePeriodo: e.target.value }))}
                  className="flex-1 bg-white border border-slate-300 text-slate-900 text-sm font-bold rounded-md px-3 h-[44px] focus:outline-none focus:ring-2 focus:ring-[#3b597b]/20 focus:border-[#3b597b] transition-all"
                >
                  <option value="">Sem limite</option>
                  <option value="semana">Por semana (seg-dom)</option>
                  <option value="mes">Por mês (civil)</option>
                </select>
              </div>
            </div>
          </div>
        </div>

        {/* Box 5: WhatsApp */}
        <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
          <div className="bg-slate-50/50 px-6 py-4 border-b border-slate-200">
            <h2 className="text-sm font-bold text-slate-800 uppercase tracking-wide">Integração WhatsApp</h2>
          </div>
          <div className="p-6">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-4">
              <div>
                <label className="block text-[12px] font-semibold text-slate-700 mb-1.5 uppercase tracking-tight">Aparelhos conectados</label>
                <input 
                  type="number" 
                  placeholder="Ex: 1"
                  value={limits.wppDevices}
                  onChange={(e) => setLimits(prev => ({ ...prev, wppDevices: e.target.value }))}
                  className="w-full bg-white border border-slate-300 text-slate-900 text-sm font-bold rounded-md px-3 h-[44px] focus:outline-none focus:ring-2 focus:ring-[#3b597b]/20 focus:border-[#3b597b] transition-all"
                />
              </div>
              <div>
                <label className="block text-[12px] font-semibold text-slate-700 mb-1.5 uppercase tracking-tight">Valor por aparelho extra (R$)</label>
                <div className="relative">
                  <span className="absolute left-3 top-2.5 text-slate-400 font-bold text-xs">R$</span>
                  <input 
                    type="text" 
                    placeholder="0,00"
                    value={limits.extraDevicePrice}
                    onChange={(e) => setLimits(prev => ({ ...prev, extraDevicePrice: formatCurrency(e.target.value) }))}
                    className="w-full bg-white border border-slate-300 text-slate-900 text-sm font-bold rounded-md pl-9 pr-3 h-[44px] focus:outline-none focus:ring-2 focus:ring-[#3b597b]/20 focus:border-[#3b597b] transition-all"
                  />
                </div>
              </div>

            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 border-t border-slate-100 pt-4">
              <div>
                <label className="block text-[12px] font-semibold text-slate-700 mb-1.5 uppercase tracking-tight">Limite de mensagens</label>
                <input 
                  type="number" 
                  placeholder="Ex: 1000"
                  value={limits.wppMessages}
                  onChange={(e) => setLimits(prev => ({ ...prev, wppMessages: e.target.value }))}
                  className="w-full bg-white border border-slate-300 text-slate-900 text-sm font-bold rounded-md px-3 h-[44px] focus:outline-none focus:ring-2 focus:ring-[#3b597b]/20 focus:border-[#3b597b] transition-all"
                />
              </div>
              <div>
                <label className="block text-[12px] font-semibold text-slate-700 mb-1.5 uppercase tracking-tight">Valor por mensagem extra (R$)</label>
                <div className="relative">
                  <span className="absolute left-3 top-2.5 text-slate-400 font-bold text-xs">R$</span>
                  <input 
                    type="text" 
                    placeholder="0,00"
                    value={limits.extraMessagePrice}
                    onChange={(e) => setLimits(prev => ({ ...prev, extraMessagePrice: formatCurrency(e.target.value) }))}
                    className="w-full bg-white border border-slate-300 text-slate-900 text-sm font-bold rounded-md pl-9 pr-3 h-[44px] focus:outline-none focus:ring-2 focus:ring-[#3b597b]/20 focus:border-[#3b597b] transition-all"
                  />
                </div>
              </div>
            </div>

            {/* Marketing */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 border-t border-purple-200 pt-4 mt-2 bg-purple-50/30 -mx-6 px-6 pb-4 rounded-b-xl">
              <div>
                <label className="block text-[12px] font-semibold text-purple-700 mb-1.5 uppercase tracking-tight">Franquia de Marketing</label>
                <input 
                  type="number" 
                  placeholder="Ex: 200"
                  value={limits.mktMessages}
                  onChange={(e) => setLimits(prev => ({ ...prev, mktMessages: e.target.value }))}
                  className="w-full bg-white border border-purple-300 text-slate-900 text-sm font-bold rounded-md px-3 h-[44px] focus:outline-none focus:ring-2 focus:ring-purple-500/20 focus:border-purple-500 transition-all"
                />
              </div>
              <div>
                <label className="block text-[12px] font-semibold text-purple-700 mb-1.5 uppercase tracking-tight">Valor por msg marketing extra (R$)</label>
                <div className="relative">
                  <span className="absolute left-3 top-2.5 text-purple-400 font-bold text-xs">R$</span>
                  <input 
                    type="text" 
                    placeholder="0,00"
                    value={limits.extraMktMessagePrice}
                    onChange={(e) => setLimits(prev => ({ ...prev, extraMktMessagePrice: formatCurrency(e.target.value) }))}
                    className="w-full bg-white border border-purple-300 text-slate-900 text-sm font-bold rounded-md pl-9 pr-3 h-[44px] focus:outline-none focus:ring-2 focus:ring-purple-500/20 focus:border-purple-500 transition-all"
                  />
                </div>
              </div>
            </div>

          </div>
        </div>
        {/* Box 5.1: Assinaturas digitais (791 Sign) */}
        <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
          <div className="bg-slate-50/50 px-6 py-4 border-b border-slate-200">
            <h2 className="text-sm font-bold text-slate-800 uppercase tracking-wide">Assinaturas digitais (791 Sign)</h2>
            <p className="mt-1 text-[11px] font-medium text-slate-500">
              {isMini
                ? 'Franquia mensal e excedente por documento assinado no 791 Sign. Deixe vazio ou 0 para assinatura ilimitada sem cobrança.'
                : 'Com 1 ou mais combos ativos, usa a franquia do Prime abaixo (vazio = ilimitada). No Plano Base sem combos, usa o limite específico do Plano Base.'}
            </p>
          </div>
          <div className="space-y-5 p-6">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-[12px] font-semibold uppercase tracking-tight text-slate-700">
                  {isMini ? 'Documentos incluídos por mês' : 'Documentos/mês com 1+ combos (vazio = ilimitado)'}
                </label>
                <input
                  type="number"
                  min={0}
                  step={1}
                  placeholder={isMini ? 'Ex.: 10' : 'Vazio = ilimitado'}
                  value={limits.autentiqueDocsIncluded}
                  onChange={(event) => setLimits((prev) => ({ ...prev, autentiqueDocsIncluded: event.target.value }))}
                  className="h-[44px] w-full rounded-md border border-slate-300 bg-white px-3 text-sm font-bold text-slate-900 focus:border-[#3b597b] focus:outline-none focus:ring-2 focus:ring-[#3b597b]/20"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-[12px] font-semibold uppercase tracking-tight text-slate-700">Valor por documento excedente (R$)</label>
                <div className="relative">
                  <span className="absolute left-3 top-3 text-xs font-bold text-slate-400">R$</span>
                  <input
                    type="text"
                    placeholder="0,00"
                    value={limits.autentiqueExtraDocPrice}
                    onChange={(event) => setLimits((prev) => ({ ...prev, autentiqueExtraDocPrice: formatCurrency(event.target.value) }))}
                    className="h-[44px] w-full rounded-md border border-slate-300 bg-white pl-9 pr-3 text-sm font-bold text-slate-900 focus:border-[#3b597b] focus:outline-none focus:ring-2 focus:ring-[#3b597b]/20"
                  />
                </div>
              </div>
            </div>

            {!isMini && (
              <div className="grid gap-4 border-t border-slate-100 pt-5 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-[12px] font-semibold uppercase tracking-tight text-slate-700">
                    Documentos/mês no Plano Base (sem combos)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    placeholder="Ex.: 10"
                    value={limits.baseSignDocsIncluded}
                    onChange={(event) => setLimits((prev) => ({ ...prev, baseSignDocsIncluded: event.target.value }))}
                    className="h-[44px] w-full rounded-md border border-slate-300 bg-white px-3 text-sm font-bold text-slate-900 focus:border-[#3b597b] focus:outline-none focus:ring-2 focus:ring-[#3b597b]/20"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-[12px] font-semibold uppercase tracking-tight text-slate-700">
                    Excedente no Plano Base (R$)
                  </label>
                  <div className="relative">
                    <span className="absolute left-3 top-3 text-xs font-bold text-slate-400">R$</span>
                    <input
                      type="text"
                      placeholder="1,00"
                      value={limits.baseSignExtraDocPrice}
                      onChange={(event) => setLimits((prev) => ({ ...prev, baseSignExtraDocPrice: formatCurrency(event.target.value) }))}
                      className="h-[44px] w-full rounded-md border border-slate-300 bg-white pl-9 pr-3 text-sm font-bold text-slate-900 focus:border-[#3b597b] focus:outline-none focus:ring-2 focus:ring-[#3b597b]/20"
                    />
                  </div>
                </div>
              </div>
            )}

            <p className="text-[11px] font-medium text-slate-500">
              A configuração é aplicada automaticamente aos tenants vinculados a este plano.
            </p>
          </div>
        </div>

        {/* Add-on: Atendente IA no WhatsApp */}
        <div className="rounded-xl border border-emerald-200 bg-white p-6 shadow-sm">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-4">
            <div>
              <h3 className="text-[13px] font-black uppercase tracking-wider text-[#0f172a]">
                🤖 Atendente IA no WhatsApp (Serviço Adicional)
              </h3>
              <p className="mt-1 text-xs font-medium text-slate-500">
                Serviço comercializado separadamente para vidraçarias que possuem o WhatsApp Oficial ativo.
              </p>
            </div>
            <span className="rounded-full bg-emerald-50 px-3 py-1 text-[11px] font-black uppercase tracking-wider text-emerald-700 border border-emerald-200">
              Add-on opcional
            </span>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label className="mb-1.5 block text-[12px] font-semibold uppercase tracking-tight text-slate-700">
                Mensalidade do Add-on (R$)
              </label>
              <div className="relative">
                <span className="absolute left-3 top-3 text-xs font-bold text-slate-400">R$</span>
                <input
                  type="text"
                  placeholder="197,00"
                  value={limits.whatsappIaMonthlyPrice}
                  onChange={(event) => setLimits((prev) => ({ ...prev, whatsappIaMonthlyPrice: formatCurrency(event.target.value) }))}
                  className="h-[44px] w-full rounded-md border border-slate-300 bg-white pl-9 pr-3 text-sm font-bold text-slate-900 focus:border-[#3b597b] focus:outline-none focus:ring-2 focus:ring-[#3b597b]/20"
                />
              </div>
            </div>
            <div>
              <label className="mb-1.5 block text-[12px] font-semibold uppercase tracking-tight text-slate-700">
                Franquia mensal (interações/respostas IA)
              </label>
              <input
                type="number"
                min={0}
                step={50}
                placeholder="500"
                value={limits.whatsappIaIncludedInteractions}
                onChange={(event) => setLimits((prev) => ({ ...prev, whatsappIaIncludedInteractions: event.target.value }))}
                className="h-[44px] w-full rounded-md border border-slate-300 bg-white px-3 text-sm font-bold text-slate-900 focus:border-[#3b597b] focus:outline-none focus:ring-2 focus:ring-[#3b597b]/20"
              />
              <p className="mt-1 text-[11px] text-slate-500">
                1 interação = 1 resposta completa da IA (não conta por janela 24h nem por balão isolado). 500 interações ≈ 100 a 150 clientes qualificados/mês.
              </p>
            </div>
            <div>
              <label className="mb-1.5 block text-[12px] font-semibold uppercase tracking-tight text-slate-700">
                Excedente por atendimento (R$)
              </label>
              <div className="relative">
                <span className="absolute left-3 top-3 text-xs font-bold text-slate-400">R$</span>
                <input
                  type="text"
                  placeholder="0,35"
                  value={limits.whatsappIaExtraInteractionPrice}
                  onChange={(event) => setLimits((prev) => ({ ...prev, whatsappIaExtraInteractionPrice: formatCurrency(event.target.value) }))}
                  className="h-[44px] w-full rounded-md border border-slate-300 bg-white pl-9 pr-3 text-sm font-bold text-slate-900 focus:border-[#3b597b] focus:outline-none focus:ring-2 focus:ring-[#3b597b]/20"
                />
              </div>
            </div>
          </div>

          {iaTenants.length > 0 && (
            <div className="mt-6 border-t border-slate-100 pt-5">
              <div className="mb-3 text-[11px] font-black uppercase tracking-wider text-slate-500">
                Liberação por Vidraçaria (clique para ativar/desativar na hora)
              </div>
              <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                {iaTenants.map((tenant) => (
                  <div key={tenant.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs">
                    <div className="min-w-[180px]">
                      <div className="font-bold text-slate-800">{tenant.nome_fantasia || 'Sem nome'}</div>
                      <div className="text-[11px] text-slate-400">{tenant.cnpj || '—'} · {tenant.status_assinatura || 'trial'}</div>
                    </div>
                    <div className="flex items-center gap-3">
                      <label className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-600">
                        <span>Limite/mês:</span>
                        <input
                          type="number"
                          min={0}
                          step={50}
                          value={tenant.whatsapp_ia_limite_mensal}
                          onChange={(e) => {
                            const val = Math.max(0, Math.trunc(Number(e.target.value) || 0));
                            setIaTenants((prev) => prev.map((t) => t.id === tenant.id ? { ...t, whatsapp_ia_limite_mensal: val } : t));
                          }}
                          className="h-8 w-20 rounded border border-slate-300 px-2 text-xs font-bold text-slate-800"
                        />
                      </label>
                      <button
                        type="button"
                        disabled={savingIaTenantId === tenant.id}
                        onClick={async () => {
                          const nextActive = !tenant.whatsapp_ia_ativo;
                          setSavingIaTenantId(tenant.id);
                          try {
                            const res = await fetch('/api/admin/glass-whatsapp-ia', {
                              method: 'PATCH',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({
                                vidracariaId: tenant.id,
                                whatsapp_ia_ativo: nextActive,
                                whatsapp_ia_limite_mensal: tenant.whatsapp_ia_limite_mensal,
                              }),
                            });
                            if (res.ok) {
                              setIaTenants((prev) => prev.map((t) => t.id === tenant.id ? { ...t, whatsapp_ia_ativo: nextActive } : t));
                            }
                          } finally {
                            setSavingIaTenantId(null);
                          }
                        }}
                        className={`rounded-lg px-3 py-1.5 text-[11px] font-black uppercase tracking-wider transition-colors disabled:opacity-50 ${
                          tenant.whatsapp_ia_ativo
                            ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                            : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                        }`}
                      >
                        {savingIaTenantId === tenant.id
                          ? 'Salvando...'
                          : tenant.whatsapp_ia_ativo
                            ? '✓ Ativo'
                            : 'Ativar'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
   </div>
  );
}