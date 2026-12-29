import { AsaasClient } from './asaas-service';
import { registerOverageBlockRule } from '@/lib/overage-block';
import { InterAPIV2 } from './inter-service';
import { createClient } from '@supabase/supabase-js';
import type { SupabaseClient } from '@supabase/supabase-js';
import ipmProvider from '@/lib/nfse/providers/ipm';
import { montarSnapshotDanfse } from '@/services/nfse/danfse-snapshot';
import { emitirNacionalProducao, usaNacional } from '@/services/nfse/emissao-nacional';
import { dataHoraNacional } from '@/services/nfse/data-hora';
import { glassAccessChargesForMonth } from '@/lib/glass-access-charges';

// Configurações globais
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;

// Chaves do Glass para atualização remota
const glassUrl = process.env.NEXT_PUBLIC_SUPABASE_GLASS_URL!;
const glassServiceKey = process.env.SUPABASE_GLASS_SERVICE_ROLE_KEY!;

function getLocalIsoTimestamp() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString();
}

function addCycleToDate(baseDate: Date, cycle: string) {
  const nextDate = new Date(baseDate);

  if (cycle === 'annual') {
    nextDate.setFullYear(nextDate.getFullYear() + 1);
    return nextDate;
  }

  if (cycle === 'semiannual') {
    nextDate.setMonth(nextDate.getMonth() + 6);
    return nextDate;
  }

  nextDate.setMonth(nextDate.getMonth() + 1);
  return nextDate;
}

function resolveNextExpiration(currentExpiration: string | null | undefined, cycle: string) {
  const today = new Date();
  const parsedExpiration = currentExpiration ? new Date(`${currentExpiration}T00:00:00`) : null;

  const baseDate = parsedExpiration && parsedExpiration > today ? parsedExpiration : today;
  return addCycleToDate(baseDate, cycle);
}

function normalizeBillingCycle(externalCycle: unknown, tenantCycle: unknown): 'monthly' | 'semiannual' | 'annual' {
  const ext = String(externalCycle || '').toLowerCase();
  if (ext === 'monthly' || ext === 'semiannual' || ext === 'annual') return ext;
  const tenant = String(tenantCycle || '').toLowerCase();
  if (tenant === 'monthly' || tenant === 'semiannual' || tenant === 'annual') return tenant;
  return 'monthly';
}

export class PaymentProcessor {
  /**
   * Processa um pagamento confirmado (via Webhook)
   * Identifica se é do Glass ou Barber e atualiza o acesso.
   */
  static async handlePaymentConfirmed(payload: {
    externalReference: string; // "glass|tenant_id" ou "barber|tenant_id"
    value: number;
    paymentMethod: string;
    bankId: string;
    metadata?: any;
  }) {
    const parts = payload.externalReference.split('|');
    const [saasType, tenantId, , couponId] = parts;
    const asaasPaymentId = String(payload?.metadata?.id || payload?.metadata?.payment?.id || '').trim() || null;
    
    console.log(`[PAYMENT PROCESSOR] Pagamento confirmado para ${saasType}: ${tenantId}${couponId ? ` (cupom: ${couponId})` : ''}`);

    const holdingSupabase = createClient(supabaseUrl, supabaseServiceKey);

    // Idempotência: o Asaas reenvia o mesmo pagamento (PAYMENT_CONFIRMED + PAYMENT_RECEIVED + retries).
    // Se já existe lançamento para este pagamento, não registra de novo nem reavança o vencimento do tenant.
    if (asaasPaymentId) {
      const { data: alreadyProcessed, error: dedupeError } = await holdingSupabase
        .from('system_finance_records')
        .select('id')
        .filter('metadata->>source', 'eq', 'asaas_webhook')
        .filter('metadata->>id', 'eq', asaasPaymentId)
        .limit(1)
        .maybeSingle();

      if (dedupeError) {
        console.error('[PAYMENT PROCESSOR] Falha ao verificar duplicidade do pagamento:', dedupeError.message);
      } else if (alreadyProcessed?.id) {
        console.log(`[PAYMENT PROCESSOR] Pagamento ${asaasPaymentId} já processado (registro ${alreadyProcessed.id}); evento duplicado ignorado.`);
        return;
      }
    }

    // 1. Registrar na Holding (system_finance_records)
    let tenantName = tenantId;
    try {
      if (saasType === 'glass' && glassServiceKey) {
        const glassLookup = createClient(glassUrl, glassServiceKey);
        const { data: tenantRow } = await glassLookup
          .from('vidracarias')
          .select('nome_fantasia, nome')
          .eq('id', tenantId)
          .maybeSingle();

        tenantName = String(tenantRow?.nome_fantasia || tenantRow?.nome || tenantId);
      }

      const { data: revenueCategories } = await holdingSupabase
        .from('system_finance_categories')
        .select('*')
        .eq('type', 'revenue');

      const normalized = (value: unknown) => String(value || '').toLowerCase();
      const markedSubCategory = (revenueCategories || []).find((cat: any) => cat.parent_id && cat.use_webhook);
      const markedRootCategory = (revenueCategories || []).find((cat: any) => !cat.parent_id && cat.use_webhook);

      const rootCategory =
        (markedSubCategory && (revenueCategories || []).find((cat: any) => cat.id === markedSubCategory.parent_id)) ||
        markedRootCategory ||
        (revenueCategories || []).find((cat: any) => !cat.parent_id && /software|saas|assinatura/.test(normalized(cat.name)));

      const subCategory =
        markedSubCategory?.parent_id === rootCategory?.id
          ? markedSubCategory
          : (revenueCategories || []).find((cat: any) => cat.parent_id === rootCategory?.id && cat.use_webhook) ||
            (revenueCategories || []).find((cat: any) => cat.parent_id === rootCategory?.id && /assinatura|mensalidade|saas/.test(normalized(cat.name)));

      const { data: asaasAccount } = await holdingSupabase
        .from('system_bank_accounts')
        .select('id, name, bank_name')
        .or('name.ilike.%asaas%,bank_name.ilike.%asaas%')
        .limit(1)
        .maybeSingle();

      const categoryLabel = subCategory?.name || rootCategory?.name || 'SaaS Revenue';

      const metadata = {
        ...(payload.metadata && typeof payload.metadata === 'object' ? payload.metadata : {}),
        tenant_id: tenantId,
        tenant_name: tenantName,
        category_parent_id: rootCategory?.id || null,
        category_parent: rootCategory?.name || null,
        category_subcategory_id: subCategory?.id || null,
        category_subcategory: subCategory?.name || null,
        source: 'asaas_webhook',
        external_reference: payload.externalReference,
      };

      const { error: insertError } = await holdingSupabase.from('system_finance_records').insert({
        business_unit: saasType,
        type: 'revenue',
        value: payload.value,
        description: `Assinatura SaaS ${saasType} - ${tenantName}`,
        payment_method: payload.paymentMethod,
        bank_id: payload.bankId,
        bank_account_id: asaasAccount?.id || null,
        category: categoryLabel,
        metadata,
      });

      if (insertError) {
        // 23505 = unique_violation (índice único de pagamentos do webhook): outro evento
        // simultâneo já registrou este pagamento; abortar para não duplicar o processamento.
        if (insertError.code === '23505') {
          console.log(`[PAYMENT PROCESSOR] Pagamento ${asaasPaymentId || payload.externalReference} já registrado por evento concorrente; ignorado.`);
          return;
        }
        throw insertError;
      }
    } catch (financeErr: any) {
      // Não deve impedir a ativação da assinatura por causa de falha no registro financeiro
      console.error('[PAYMENT PROCESSOR] Erro ao registrar system_finance_records:', financeErr.message);
    }

    // 2. Atualizar o SaaS correspondente
    if (saasType === 'glass') {
      if (!glassServiceKey) {
        const fallbackCycle = normalizeBillingCycle(parts[2], null);
        console.error('[PAYMENT PROCESSOR] Erro: SUPABASE_GLASS_SERVICE_ROLE_KEY não configurada!');
        await persistInvoiceFailure({
          holdingSupabase,
          tenantId,
          clientName: tenantName,
          valor: payload.value,
          ciclo: fallbackCycle,
          asaasPaymentId,
          message: 'SUPABASE_GLASS_SERVICE_ROLE_KEY não configurada no ambiente de execução.',
          step: 'env_glass_service_key',
        });
        return;
      }
      
      const glassSupabase = createClient(glassUrl, glassServiceKey);
      
      const { data: currentTenant, error: currentTenantError } = await glassSupabase
        .from('vidracarias')
        .select('id, vencimento_assinatura, ciclo_pagamento, dados_extras')
        .eq('id', tenantId)
        .single();

      if (currentTenantError) {
        console.warn('[PAYMENT PROCESSOR] Não foi possível ler o vencimento atual da vidraçaria:', currentTenantError.message);
      }

      const cycle = normalizeBillingCycle(parts[2], currentTenant?.ciclo_pagamento);
      const safePaymentId = asaasPaymentId && /^pay_[A-Za-z0-9_]+$/.test(asaasPaymentId) ? asaasPaymentId : null;
      const existingExtras = (currentTenant?.dados_extras && typeof currentTenant.dados_extras === 'object')
        ? (currentTenant.dados_extras as Record<string, unknown>)
        : {};
      const alreadyStampedPayment = Boolean(safePaymentId && existingExtras.ultimo_asaas_payment_id === safePaymentId);

      let error: any = null;

      if (alreadyStampedPayment) {
        console.log(`[PAYMENT PROCESSOR] Pagamento ${safePaymentId} já avançou o vencimento da vidraçaria ${tenantId}; apenas garantindo status ativo/confirmado.`);
        const ensureResult = await glassSupabase
          .from('vidracarias')
          .update({
            ativa: true,
            status_assinatura: 'ativa',
            assinatura_confirmada: true,
            updated_at: new Date().toISOString()
          })
          .eq('id', tenantId);
        error = ensureResult.error;
      } else {
        const nextExpiration = resolveNextExpiration(currentTenant?.vencimento_assinatura, cycle);
        const mergedExtras = safePaymentId
          ? { ...existingExtras, ultimo_asaas_payment_id: safePaymentId }
          : existingExtras;

        console.log(`[PAYMENT PROCESSOR] Ativando vidracaria ${tenantId} (Ciclo: ${cycle}) até ${nextExpiration.toISOString()}`);

        const updatePayload = {
          ativa: true,
          status_assinatura: 'ativa',
          assinatura_confirmada: true,
          vencimento_assinatura: nextExpiration.toISOString().split('T')[0],
          ultimo_pagamento_em: new Date().toISOString(),
          dados_extras: mergedExtras,
          updated_at: new Date().toISOString()
        };

        let updateQuery = glassSupabase
          .from('vidracarias')
          .update(updatePayload)
          .eq('id', tenantId);

        if (safePaymentId) {
          updateQuery = updateQuery.or(`dados_extras.is.null,dados_extras->>ultimo_asaas_payment_id.is.null,dados_extras->>ultimo_asaas_payment_id.neq.${safePaymentId}`);
        }

        const { data: updatedRows, error: initialError } = await updateQuery.select('id');
        error = initialError;

        if (!error && safePaymentId && (!updatedRows || updatedRows.length === 0)) {
          console.log(`[PAYMENT PROCESSOR] Pagamento ${safePaymentId} já carimbado por evento concorrente; garantindo apenas status ativo/confirmado.`);
          const ensureResult = await glassSupabase
            .from('vidracarias')
            .update({
              ativa: true,
              status_assinatura: 'ativa',
              assinatura_confirmada: true,
              updated_at: new Date().toISOString()
            })
            .eq('id', tenantId);
          error = ensureResult.error;
        }

        if (error?.message?.includes("Could not find the 'vencimento_assinatura' column")) {
          console.warn('[PAYMENT PROCESSOR] Coluna vencimento_assinatura ausente no Glass. Repetindo ativação sem esse campo.');

          ({ error } = await glassSupabase
            .from('vidracarias')
            .update({
              ativa: true,
              status_assinatura: 'ativa',
              assinatura_confirmada: true,
              ultimo_pagamento_em: new Date().toISOString(),
              dados_extras: mergedExtras,
              updated_at: new Date().toISOString()
            })
            .eq('id', tenantId));
        }
      }

      if (error) {
        console.error(`[PAYMENT PROCESSOR] Erro ao atualizar vidracaria no Glass:`, error);
        await persistInvoiceFailure({
          holdingSupabase,
          tenantId,
          clientName: tenantName,
          valor: payload.value,
          ciclo: cycle,
          asaasPaymentId,
          message: `Falha ao atualizar vidraçaria no Glass: ${error.message}`,
          step: 'activate_tenant',
        });
      } else {
        console.log(`[PAYMENT PROCESSOR] Vidracaria ${tenantId} no Glass ativada com sucesso!`);

        // Registrar uso do cupom (se havia cupom aplicado)
        if (couponId) {
          try {
            const { data: couponRow } = await holdingSupabase
              .from('coupons')
              .select('used_count')
              .eq('id', couponId)
              .single();

            if (couponRow) {
              await holdingSupabase
                .from('coupons')
                .update({ used_count: couponRow.used_count + 1 })
                .eq('id', couponId);

              await holdingSupabase.from('coupon_uses').insert({
                coupon_id: couponId,
                vidracaria_id: tenantId,
                used_at: new Date().toISOString(),
                value: payload.value,
              });

              console.log(`[PAYMENT PROCESSOR] Uso do cupom ${couponId} registrado para vidraçaria ${tenantId}`);
            }
          } catch (couponErr: any) {
            // Não bloqueia o fluxo — apenas loga
            console.error(`[PAYMENT PROCESSOR] Erro ao registrar uso do cupom:`, couponErr.message);
          }
        }

      }

        if (!error) {
          try {
            await scheduleMonthlyOverageChargeForTenant({
              holdingSupabase,
              glassSupabase,
              tenantId,
            });
          } catch (overageErr: any) {
            console.error(`[PAYMENT PROCESSOR] Erro ao lançar excedente automático para ${tenantId}:`, overageErr.message);
          }
        }

      // Emitir NF-e automaticamente após confirmar o pagamento
      try {
        if (!asaasPaymentId) {
          throw new Error('Pagamento confirmado sem ID do Asaas; emissão fiscal bloqueada para evitar duplicidade.');
        }

        await emitirNFeSaas({
          holdingSupabase,
          glassSupabase,
          vidracariaId: tenantId,
          valor: payload.value,
          ciclo: cycle,
          asaasPaymentId,
        });
      } catch (nfErr: any) {
        await persistInvoiceFailure({
          holdingSupabase,
          tenantId,
          clientName: tenantName,
          valor: payload.value,
          ciclo: cycle,
          asaasPaymentId,
          message: nfErr?.message || 'Falha desconhecida ao emitir NF-e',
          step: 'emitirNFeSaas',
        });
        console.error(`[PAYMENT PROCESSOR] Erro ao emitir NF-e para ${tenantId}:`, nfErr.message);
      }
    } 
    
    // CASO 3: Patrocinadores (Holding)
    else if (saasType === 'sponsor') {
      console.log(`[PAYMENT PROCESSOR] Ativando Patrocinador: ${tenantId}`);
      
      const { data: sponsor, error: fError } = await holdingSupabase
        .from('patrocinadores')
        .select('*')
        .eq('id', tenantId)
        .single();

      if (fError || !sponsor) {
        console.error(`[PAYMENT PROCESSOR] Patrocinador ${tenantId} não encontrado!`);
        return;
      }

      // Cálculo de validade baseado no ciclo
      const cycle = sponsor.ciclo || 'MONTHLY';
      let daysToAdd = 31;
      
      if (cycle === 'QUARTERLY') daysToAdd = 92;
      else if (cycle === 'SEMI_ANNUAL') daysToAdd = 183;
      else if (cycle === 'YEARLY') daysToAdd = 366;

      const currentExp = sponsor.data_expiracao ? new Date(sponsor.data_expiracao) : new Date();
      // Se já estiver expirado, começa de hoje. Se não, soma à data atual.
      const baseDate = currentExp > new Date() ? currentExp : new Date();
      
      const nextExpiration = new Date(baseDate);
      nextExpiration.setDate(nextExpiration.getDate() + daysToAdd);

      console.log(`[PAYMENT PROCESSOR] Patrocinador ${sponsor.nome} ativado até ${nextExpiration.toISOString()} (Ciclo: ${cycle})`);

      const { error: uError } = await holdingSupabase
        .from('patrocinadores')
        .update({
          status: 'ativo',
          data_expiracao: nextExpiration.toISOString().split('T')[0],
          updated_at: new Date().toISOString()
        })
        .eq('id', tenantId);

      if (uError) {
        console.error(`[PAYMENT PROCESSOR] Erro ao atualizar Patrocinador:`, uError.message);
      }
    }
    
    // TODO: Adicionar lógica para o Barber se necessário (embora já esteja integrado lá)
  }

  /**
   * Gera uma cobrança via Asaas (Cartão)
   */
  static async createAsaasSubscription(customerData: any, planData: any) {
    // Lógica para criar assinatura recorrente no Asaas
    // ...
  }

  /**
   * Gera um Pix via Banco Inter
   */
  static async createInterPix(customerData: any, amount: number) {
    // Lógica para criar Pix/Boleto no Inter
    // ...
  }
}

function getPreviousMonthWindow(now = new Date()) {
  const currentStart = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
  const previousStart = new Date(currentStart);
  previousStart.setMonth(previousStart.getMonth() - 1);

  const refMonth = `${previousStart.getFullYear()}-${String(previousStart.getMonth() + 1).padStart(2, '0')}`;
  return {
    refMonth,
    startIso: previousStart.toISOString(),
    endIso: currentStart.toISOString(),
  };
}

function roundMoney(value: number) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

/** Janela do mês de referência no fuso de Brasília (UTC-3), a mesma usada pelo 791glass. */
function getBrtWindowFromRefMonth(refMonth: string) {
  const [year, month] = refMonth.split('-').map(Number);
  const next = month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, '0')}`;
  return {
    inicio: `${refMonth}-01T00:00:00-03:00`,
    fim: `${next}-01T00:00:00-03:00`,
  };
}

function getOverageDueDateFromRefMonth(refMonth: string) {
  const [yearStr, monthStr] = refMonth.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);

  if (!Number.isFinite(year) || !Number.isFinite(month)) {
    const fallback = new Date();
    fallback.setDate(10);
    fallback.setHours(0, 0, 0, 0);
    return fallback;
  }

  // refMonth referencia o mes de consumo; vencimento fixo no dia 10 do mes seguinte.
  const dueDate = new Date(year, month, 10, 0, 0, 0, 0);
  return dueDate;
}

function normalizeText(value: unknown) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function isMissingColumnError(error: unknown) {
  const candidate = error as { message?: string; details?: string };
  const msg = normalizeText(candidate?.message || candidate?.details || '');
  return msg.includes('column') && msg.includes('does not exist');
}

function toFiniteNumber(value: unknown) {
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function hasAnyField(row: Record<string, any>, keys: string[]) {
  return keys.some((key) => key in row && row[key] != null && String(row[key]).trim() !== '');
}

type ConsultflexExecutionStatus = 'success' | 'failed' | 'unknown';

function classifyConsultflexExecutionStatus(row: Record<string, any>): ConsultflexExecutionStatus {
  const status = normalizeText(row.status_consulta);
  if (!status) return 'unknown';
  if (status.includes('erro')) return 'failed';
  if (status.includes('atencao') || status.includes('atenção') || status.includes('sucesso') || status.includes('ok')) return 'success';
  return 'unknown';
}

function classifyConsultflexType(row: Record<string, any>): 'basic' | 'complete' | 'unknown' {
  const type = normalizeText(row.tipo_consulta);
  if (!type) return 'unknown';
  if (type.includes('basico') || type.includes('básico') || type.includes('basic')) return 'basic';
  if (type.includes('completo') || type.includes('complete') || type.includes('full')) return 'complete';
  return 'unknown';
}

function splitInChunks<T>(arr: T[], size: number): T[][] {
  if (size <= 0) return [arr];
  const chunks: T[][] = [];
  for (let i = 0; i < arr.length; i += size) {
    chunks.push(arr.slice(i, i + size));
  }
  return chunks;
}

function firstNonEmptyString(...values: unknown[]) {
  for (const value of values) {
    const text = String(value || '').trim();
    if (text) return text;
  }
  return '';
}

function getConsultflexAttemptKey(row: Record<string, any>) {
  const explicitKey = firstNonEmptyString(
    row.consulta_id,
    row.consult_id,
    row.request_id,
    row.requisicao_id,
    row.protocolo,
    row.protocolo_consulta,
    row.transaction_id,
    row.external_reference,
    row.reference,
    row.id_consulta,
  );

  if (explicitKey) return explicitKey;

  const createdAt = String(row.created_at || '');
  const createdAtSec = createdAt ? createdAt.slice(0, 19) : '';
  const product = firstNonEmptyString(row.produto, row.produto_consulta, row.tipo_consulta, row.consulta_tipo, row.tipo);
  const document = firstNonEmptyString(row.cpf, row.cnpj, row.documento, row.document);
  const budget = firstNonEmptyString(row.orcamento_id);
  return `${createdAtSec}|${product}|${document}|${budget}`;
}

async function getConsultflexUsageForTenant(params: {
  glassSupabase: SupabaseClient<any, 'public', any, any, any>;
  tenantId: string;
  startIso: string;
  endIso: string;
}) {
  const { glassSupabase, tenantId, startIso, endIso } = params;

  const statusEvidenceKeys = [
    'success',
    'sucesso',
    'ok',
    'status',
    'resultado',
    'result',
    'retorno',
    'http_status',
    'status_code',
    'statuscode',
    'response_status',
    'error',
    'erro',
    'error_message',
    'erro_mensagem',
    'mensagem_erro',
  ];

  const summarizeRows = (rows: any[]) => {
    let basic = 0;
    let complete = 0;
    let failed = 0;
    let unknown = 0;
    let statusSignalDetected = false;

    const groupedByAttempt = new Map<string, Record<string, any>[]>();
    for (const row of rows || []) {
      const normalizedRow = row as Record<string, any>;
      const key = getConsultflexAttemptKey(normalizedRow);
      if (!groupedByAttempt.has(key)) groupedByAttempt.set(key, []);
      groupedByAttempt.get(key)?.push(normalizedRow);
    }

    groupedByAttempt.forEach((attemptRows) => {
      if (attemptRows.some((item) => hasAnyField(item, statusEvidenceKeys))) {
        statusSignalDetected = true;
      }

      let execStatus: ConsultflexExecutionStatus = 'unknown';
      for (const item of attemptRows) {
        const status = classifyConsultflexExecutionStatus(item);
        if (status === 'failed') {
          execStatus = 'failed';
          break;
        }
        if (status === 'success') execStatus = 'success';
      }

      if (execStatus === 'failed') {
        failed += 1;
        return;
      }

      let tier: 'basic' | 'complete' | 'unknown' = 'unknown';
      for (const item of attemptRows) {
        const itemTier = classifyConsultflexType(item);
        if (itemTier !== 'unknown') {
          tier = itemTier;
          break;
        }
      }

      if (tier === 'basic') basic += 1;
      else if (tier === 'complete') complete += 1;
      else unknown += 1;
    });

    return {
      basic,
      complete,
      failed,
      unknown,
      statusSignalDetected,
    };
  };

  const { data: orcamentosRows, error: orcamentosErr } = await glassSupabase
    .from('orcamentos')
    .select('id')
    .eq('vidracaria_id', tenantId);

  if (orcamentosErr) {
    throw new Error(orcamentosErr.message);
  }

  const orcamentoIds = (orcamentosRows || []).map((row: any) => String(row?.id || '')).filter(Boolean);

  if (orcamentoIds.length === 0) {
    return {
      source: 'by_orcamento',
      basic: 0,
      complete: 0,
      failed: 0,
      unknown: 0,
      blocked: false,
      blockReason: null,
    };
  }

  let basic = 0;
  let complete = 0;
  let failed = 0;
  let unknown = 0;

  const idChunks = splitInChunks(orcamentoIds, 500);
  for (const ids of idChunks) {
    const { data: creditRows, error: creditsErr } = await glassSupabase
      .from('orcamento_credito_consultas')
      .select('*')
      .in('orcamento_id', ids)
      .gte('created_at', startIso)
      .lt('created_at', endIso);

    if (creditsErr) {
      throw new Error(creditsErr.message);
    }

    const summary = summarizeRows((creditRows || []) as any[]);
    basic += summary.basic;
    complete += summary.complete;
    failed += summary.failed;
    unknown += summary.unknown;
  }

  return {
    source: 'by_orcamento',
    basic,
    complete,
    failed,
    unknown,
    blocked: false,
    blockReason: null,
  };
}

export async function scheduleMonthlyOverageChargeForTenant({
  holdingSupabase,
  glassSupabase,
  tenantId,
  force = false,
  previewOnly = false,
  now = new Date(),
}: {
  holdingSupabase: SupabaseClient<any, 'public', any, any, any>;
  glassSupabase: SupabaseClient<any, 'public', any, any, any>;
  tenantId: string;
  force?: boolean;
  previewOnly?: boolean;
  now?: Date;
}) {
  if (!force && now.getDate() !== 1) {
    return { created: false, reason: 'outside_generation_day' as const };
  }

  const { refMonth, startIso, endIso } = getPreviousMonthWindow(now);
  const dueDate = getOverageDueDateFromRefMonth(refMonth);

  const { data: existingOverage, error: existingOverageError } = await holdingSupabase
    .from('system_finance_records')
    .select('id, value, metadata')
    .eq('metadata->>tenant_id', tenantId)
    .eq('metadata->>kind', 'overage')
    .eq('metadata->>ref_month', refMonth)
    .maybeSingle();

  if (existingOverageError) throw new Error(existingOverageError.message);

  if (existingOverage?.id && !previewOnly) {
    return { created: false, reason: 'already_exists' as const };
  }

  if (existingOverage?.id && previewOnly) {
    const existingMeta = (existingOverage as any)?.metadata || {};
    const existingValues = existingMeta?.values || {};
    const existingConsultflex = existingMeta?.consultflex || {};
    const existingAutentique = existingMeta?.autentique || {};
    const existingExtras = existingMeta?.extras || {};

    return {
      created: false,
      reason: 'preview_existing' as const,
      details: {
        refMonth: String(existingMeta?.ref_month || refMonth),
        dueDate: String(existingMeta?.due_date || dueDate.toISOString().split('T')[0]),
        consultflex: {
          source: String(existingConsultflex?.source || 'existing_record'),
          basic: Number(existingConsultflex?.basic || 0),
          complete: Number(existingConsultflex?.complete || 0),
          failed: Number(existingConsultflex?.failed || 0),
          unknown: Number(existingConsultflex?.unknown || 0),
          amountSource: String(existingConsultflex?.amount_source || 'existing_record'),
          amountCalculated: Number(existingConsultflex?.amount_calculated || 0),
          amountApi: existingConsultflex?.amount_api == null ? null : Number(existingConsultflex?.amount_api || 0),
          amountFinal: Number(existingValues?.consultflexTotal || existingValues?.consultflex_total || 0),
        },
        autentique: {
          uso: Number(existingAutentique?.uso || 0),
          franquia: Number(existingAutentique?.franquia || 0),
          excedentes: Number(existingAutentique?.excedentes || 0),
          preco: Number(existingAutentique?.preco || 0),
          valor: Number(existingAutentique?.valor || 0),
        },
        extras: {
          users: Number(existingExtras?.users || 0),
          whatsappUsers: Number(existingExtras?.whatsappUsers || existingExtras?.whatsapp_users || 0),
          messages: Number(existingExtras?.messages || 0),
          marketingMessages: Number(existingExtras?.marketingMessages || 0),
        },
        values: {
          users: Number(existingValues?.users || 0),
          whatsappUsers: Number(existingValues?.whatsappUsers || existingValues?.whatsapp_users || 0),
          accessAddons: Number(existingValues?.accessAddons || 0),
          messages: Number(existingValues?.messages || 0),
          marketingMessages: Number(existingValues?.marketingMessages || 0),
          autentique: Number(existingValues?.autentique || 0),
          consultflexBasic: Number(existingValues?.consultflexBasic || existingValues?.consultflex_basic || 0),
          consultflexComplete: Number(existingValues?.consultflexComplete || existingValues?.consultflex_complete || 0),
          consultflexTotal: Number(existingValues?.consultflexTotal || existingValues?.consultflex_total || 0),
          total: Number(existingValues?.total || (existingOverage as any)?.value || 0),
        },
        existingRecordId: existingOverage.id,
      },
    };
  }

  const [
    { data: tenant, error: tenantErr },
    { data: planConfig, error: planErr },
    { data: accessOrders, error: accessOrdersErr },
    { data: whatsappUsoRows, error: messagesErr },
    { count: autentiqueCount, error: autentiqueErr },
  ] = await Promise.all([
    glassSupabase
      .from('vidracarias')
      .select('id, nome, email, cnpj, plano_codigo, modulos_ativos, limite_usuarios, limite_usuarios_whats, limite_mensagens_whatsapp, limite_mensagens_marketing, valor_msg_whatsapp_excedente, valor_msg_marketing_excedente')
      .eq('id', tenantId)
      .single(),
    holdingSupabase
      .from('system_plans')
      .select('system_limits')
      .eq('sistema', '791glass')
      .single(),
    glassSupabase
      .from('glass_access_orders')
      .select('id,vidracaria_id,kind,quantity,unit_cents,cycle,status,billing_from,billing_until')
      .eq('vidracaria_id', tenantId)
      .eq('status', 'confirmed')
      .in('cycle', ['semiannual', 'annual']),
    (() => {
      // Ledger do glass: SAC (utilidade + mensagens normais) e Marketing, sem as falhas da Meta.
      const janela = getBrtWindowFromRefMonth(refMonth);
      return glassSupabase.rpc('whatsapp_uso_mensal', {
        p_vidracaria: tenantId,
        p_inicio: janela.inicio,
        p_fim: janela.fim,
      });
    })(),
    (() => {
      const janela = getBrtWindowFromRefMonth(refMonth);
      return glassSupabase
        .from('orcamento_assinaturas_autentique')
        .select('id', { count: 'exact', head: true })
        .eq('vidracaria_id', tenantId)
        .not('autentique_document_id', 'is', null)
        .gte('enviado_em', janela.inicio)
        .lt('enviado_em', janela.fim);
    })(),
  ]);

  const firstError = tenantErr || planErr || accessOrdersErr || messagesErr || autentiqueErr;
  if (firstError) {
    throw new Error(firstError.message);
  }

  const planLimits = ((planConfig as any)?.system_limits || {}) as Record<string, unknown>;
  let autentiqueLimits = planLimits;
  if (tenant?.plano_codigo === 'mini' && Number(autentiqueCount || 0) > 0) {
    const { data: miniPlan, error: miniPlanError } = await holdingSupabase
      .from('system_plans')
      .select('system_limits')
      .eq('sistema', '791glass-mini')
      .single();
    if (miniPlanError) throw new Error(miniPlanError.message);
    autentiqueLimits = (miniPlan?.system_limits || {}) as Record<string, unknown>;
  }
  if (!Number.isSafeInteger(autentiqueCount) || Number(autentiqueCount) < 0) {
    throw new Error('Não foi possível apurar o consumo Autentique da vidraçaria.');
  }
  const autentiqueUso = Number(autentiqueCount);
  const optionalComboSlugs = new Set([
    'financeiro', 'contas-pagar', 'contas-receber', 'fluxo-caixa', 'agendamentos', 'bancos', 'lancamentos',
    'contas-correntes', 'balancete', 'comissoes-a-pagar', 'conciliacao', 'dre', 'plano-contas',
    'producao', 'ordens-servico', 'relatorios', 'etapas-producao', 'estoque',
    'comunicacao', 'chat', 'crm',
    'rh',
    'fiscal', 'notas-fiscais', 'notas-fiscais-configuracoes', 'nf-lista', 'aliquotas',
  ]);
  const tenantModulos = Array.isArray((tenant as any)?.modulos_ativos) ? (tenant as any).modulos_ativos.map(String) : [];
  const isPrimeBaseOnly = tenant?.plano_codigo !== 'mini' && !tenantModulos.some((slug: string) => optionalComboSlugs.has(slug));
  const useBaseSignLimit = isPrimeBaseOnly && autentiqueLimits.baseSignDocsIncluded != null && autentiqueLimits.baseSignDocsIncluded !== '';
  const rawFranquia = useBaseSignLimit ? autentiqueLimits.baseSignDocsIncluded : autentiqueLimits.autentiqueDocsIncluded;
  const rawPreco = useBaseSignLimit ? autentiqueLimits.baseSignExtraDocPrice : autentiqueLimits.autentiqueExtraDocPrice;
  const franquia = rawFranquia === null || rawFranquia === undefined || rawFranquia === '' ? null : Number(rawFranquia);
  const preco = rawPreco === null || rawPreco === undefined || rawPreco === '' ? null : Number(rawPreco);
  const autentiqueConfigurado = franquia !== null && Number.isSafeInteger(franquia) && franquia >= 0
    && preco !== null && Number.isFinite(preco) && preco >= 0;
  if (autentiqueUso > 0 && !autentiqueConfigurado) {
    throw new Error('Franquia ou preço Autentique não configurado para o plano da vidraçaria.');
  }
  const autentique = {
    uso: autentiqueUso,
    franquia: autentiqueConfigurado ? franquia : null,
    preco: autentiqueConfigurado ? preco : null,
    excedentes: autentiqueConfigurado ? Math.max(0, autentiqueUso - franquia) : 0,
    valor: 0,
  };
  autentique.valor = roundMoney(autentique.excedentes * (preco ?? 0));
  const firstNumber = (...values: unknown[]) => {
    for (const value of values) {
      if (value === null || value === undefined || value === '') continue;
      const n = Number(value);
      if (Number.isFinite(n) && n >= 0) return n;
    }
    return 0;
  };
  type WhatsappUsoRow = { sac?: number | null; marketing?: number | null };
  const whatsappUso = (Array.isArray(whatsappUsoRows) ? whatsappUsoRows[0] : whatsappUsoRows) as WhatsappUsoRow | null;
  const sacSent = Number(whatsappUso?.sac || 0);
  const marketingSent = Number(whatsappUso?.marketing || 0);

  const limits = {
    users: Number(tenant?.limite_usuarios || 0),
    whatsappUsers: Number(tenant?.limite_usuarios_whats || 0),
    messages: firstNumber(tenant?.limite_mensagens_whatsapp, planLimits.wppMessages, 1000),
    marketingMessages: firstNumber(tenant?.limite_mensagens_marketing, planLimits.mktMessages, 0),
  };

  const consultflexUsage = await getConsultflexUsageForTenant({
    glassSupabase,
    tenantId,
    startIso,
    endIso,
  });

  if (consultflexUsage.blocked) {
    return {
      created: false,
      reason: consultflexUsage.blockReason,
      details: {
        source: consultflexUsage.source,
        unknown: consultflexUsage.unknown,
      },
    } as const;
  }

  const prices = {
    extraUserPrice: Number((planConfig as any)?.system_limits?.extraUserPrice || 0),
    extraDevicePrice: Number((planConfig as any)?.system_limits?.extraDevicePrice || 0),
    extraMessagePrice: firstNumber(tenant?.valor_msg_whatsapp_excedente, planLimits.extraMessagePrice, planLimits.wppMessagesPrice),
    extraMktMessagePrice: firstNumber(tenant?.valor_msg_marketing_excedente, planLimits.extraMktMessagePrice),
    consultflexBasicPrice: Number((planConfig as any)?.system_limits?.consultflexBasicPrice || (planConfig as any)?.system_limits?.consultBasicPrice || 0),
    consultflexCompletePrice: Number((planConfig as any)?.system_limits?.consultflexCompletePrice || (planConfig as any)?.system_limits?.consultCompletePrice || 0),
  };

  const extras = {
    // A capacidade simultanea e contratada na assinatura; cadastros nao geram excedente.
    users: 0,
    whatsappUsers: 0,
    messages: Math.max(0, sacSent - limits.messages),
    marketingMessages: Math.max(0, marketingSent - limits.marketingMessages),
  };

  const values = {
    users: 0,
    whatsappUsers: 0,
    messages: roundMoney(extras.messages * prices.extraMessagePrice),
    marketingMessages: roundMoney(extras.marketingMessages * prices.extraMktMessagePrice),
    consultflexBasic: consultflexUsage.basic * prices.consultflexBasicPrice,
    consultflexComplete: consultflexUsage.complete * prices.consultflexCompletePrice,
  };

  const { data: financeApiData } = await holdingSupabase
    .from('system_settings')
    .select('value')
    .eq('id', 'finance_api')
    .single();

  const financeApiConfig = (financeApiData?.value || {}) as any;

  const consultflexCalculatedTotal = values.consultflexBasic + values.consultflexComplete;
  const consultflexTotal = consultflexCalculatedTotal;
  const accessCharges = glassAccessChargesForMonth(accessOrders || [], refMonth);
  const totalOverage = roundMoney(values.messages + values.marketingMessages + consultflexTotal + accessCharges.total + autentique.valor);

  const closingDetails = {
    refMonth,
    dueDate: dueDate.toISOString().split('T')[0],
    consultflex: {
      source: consultflexUsage.source,
      basic: consultflexUsage.basic,
      complete: consultflexUsage.complete,
      failed: consultflexUsage.failed,
      unknown: consultflexUsage.unknown,
      amountSource: 'holding_system_plan',
      amountCalculated: consultflexCalculatedTotal,
      amountApi: null,
      amountFinal: consultflexTotal,
    },
    autentique,
    extras: {
      users: extras.users,
      whatsappUsers: extras.whatsappUsers,
      messages: extras.messages,
      marketingMessages: extras.marketingMessages,
    },
    values: {
      users: values.users,
      whatsappUsers: values.whatsappUsers,
      messages: values.messages,
      marketingMessages: values.marketingMessages,
      autentique: autentique.valor,
      consultflexBasic: values.consultflexBasic,
      consultflexComplete: values.consultflexComplete,
      consultflexTotal,
      accessAddons: accessCharges.total,
      total: totalOverage,
    },
  };

  if (totalOverage <= 0) {
    return { created: false, reason: 'no_overage' as const, details: closingDetails };
  }

  if (previewOnly) {
    return {
      created: false,
      reason: 'preview' as const,
      details: {
        ...closingDetails,
        existingRecordId: existingOverage?.id || null,
      },
    };
  }

  const itemLabels: string[] = [];
  const amount = (value: number) => `R$ ${value.toFixed(2).replace('.', ',')}`;
  const unitPrice = (value: number) => `R$ ${new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 6 }).format(value)}`;
  if (accessCharges.total > 0) itemLabels.push(`Acessos adicionais: ${amount(accessCharges.total)}`);
  if (extras.messages > 0) itemLabels.push(`WhatsApp SAC: ${extras.messages} x ${unitPrice(prices.extraMessagePrice)} = ${amount(values.messages)}`);
  if (extras.marketingMessages > 0) itemLabels.push(`WhatsApp Marketing: ${extras.marketingMessages} x ${unitPrice(prices.extraMktMessagePrice)} = ${amount(values.marketingMessages)}`);
  if (consultflexUsage.basic > 0) itemLabels.push(`ConsultFlex Básica: ${consultflexUsage.basic} x ${unitPrice(prices.consultflexBasicPrice)} = ${amount(values.consultflexBasic)}`);
  if (consultflexUsage.complete > 0) itemLabels.push(`ConsultFlex Completa: ${consultflexUsage.complete} x ${unitPrice(prices.consultflexCompletePrice)} = ${amount(values.consultflexComplete)}`);
  if (autentique.excedentes > 0) itemLabels.push(`Autentique: ${autentique.uso} documentos, ${autentique.franquia} inclusos, ${autentique.excedentes} excedentes x ${unitPrice(autentique.preco ?? 0)} = ${amount(autentique.valor)}`);

  const detailedDescription = `Excedente 791glass ${refMonth} - ${itemLabels.join(' + ')}`;
  const compactLabels = [
    accessCharges.total > 0 ? `Acessos ${amount(accessCharges.total)}` : '',
    extras.messages > 0 ? `SAC ${extras.messages}: ${amount(values.messages)}` : '',
    extras.marketingMessages > 0 ? `Marketing ${extras.marketingMessages}: ${amount(values.marketingMessages)}` : '',
    consultflexUsage.basic > 0 ? `CF básica ${consultflexUsage.basic}: ${amount(values.consultflexBasic)}` : '',
    consultflexUsage.complete > 0 ? `CF completa ${consultflexUsage.complete}: ${amount(values.consultflexComplete)}` : '',
    autentique.excedentes > 0 ? `Autentique ${autentique.excedentes}: ${amount(autentique.valor)}` : '',
  ].filter(Boolean);
  const description = detailedDescription.length <= 500
    ? detailedDescription
    : `Excedente 791glass ${refMonth} - ${compactLabels.join(' + ')}`;
  if (description.length > 500) throw new Error('Detalhamento da cobrança excede o limite do Asaas.');

  const baseMetadata = {
    tenant_id: tenantId,
    kind: 'overage',
    ref_month: refMonth,
    period_start: startIso,
    period_end: endIso,
    limits,
    extras,
    autentique,
    consultflex: {
      source: consultflexUsage.source,
      basic: consultflexUsage.basic,
      complete: consultflexUsage.complete,
      failed: consultflexUsage.failed,
      unknown: consultflexUsage.unknown,
      amount_source: 'holding_system_plan',
      amount_calculated: consultflexCalculatedTotal,
      amount_api: null,
      api_payload: null,
    },
    prices,
    access_orders: accessCharges.items,
    values: {
      ...values,
      autentique: autentique.valor,
      consultflexTotal,
      accessAddons: accessCharges.total,
      total: totalOverage,
    },
    due_date: dueDate.toISOString().split('T')[0],
  };

  const { data: overageRecord, error: overageInsertErr } = await holdingSupabase
    .from('system_finance_records')
    .insert({
      business_unit: 'glass',
      type: 'revenue',
      status: 'pending',
      value: totalOverage,
      description,
      payment_method: 'Asaas',
      bank_id: 'Asaas',
      category: 'SaaS Overage',
      metadata: baseMetadata,
    })
    .select('id')
    .single();

  if (overageInsertErr || !overageRecord?.id) {
    throw new Error(overageInsertErr?.message || 'Falha ao criar lançamento de excedente');
  }

  const tenantDocument = String(tenant?.cnpj || '').replace(/\D/g, '');
  const tenantEmail = String(tenant?.email || '').trim();

  const asaasApiKey = financeApiConfig.asaasApiKey;
  const asaasEnv = financeApiConfig.asaasEnv || 'sandbox';

  if (!asaasApiKey || !tenantDocument) {
    await holdingSupabase
      .from('system_finance_records')
      .update({
        metadata: {
          ...baseMetadata,
          charge_status: 'manual_required',
          charge_reason: !asaasApiKey ? 'asaas_not_configured' : 'missing_tenant_document',
        },
      })
      .eq('id', overageRecord.id);
    return { created: true, reason: 'manual_required' as const, recordId: overageRecord.id, details: closingDetails };
  }

  const asaas = new AsaasClient({ apiKey: asaasApiKey, environment: asaasEnv });

  const effectiveEmail = tenantEmail && tenantEmail.includes('@')
    ? tenantEmail
    : `financeiro+${tenantId}@791solucoes.com.br`;

  let customer = await asaas.getCustomerByEmail(effectiveEmail);
  if (!customer) {
    customer = await asaas.createCustomer({
      name: tenant?.nome || `Cliente ${tenantId}`,
      email: effectiveEmail,
      cpfCnpj: tenantDocument,
      notificationDisabled: false,
    });
  }

  let chargeStatus: 'created' | 'charge_error' = 'created';
  try {
    const payment = await asaas.createPayment({
      customer: customer.id,
      billingType: 'BOLETO',
      value: Number(totalOverage.toFixed(2)),
      dueDate: dueDate.toISOString().split('T')[0],
      description,
      externalReference: `finance_record|${overageRecord.id}`,
    });

    await holdingSupabase
      .from('system_finance_records')
      .update({
        metadata: {
          ...baseMetadata,
          charge_status: 'created',
          asaas_payment_id: payment?.id || null,
          invoice_url: payment?.invoiceUrl || null,
        },
      })
      .eq('id', overageRecord.id);

    // Sem boleto não há o que cobrar; só cobrança emitida pode bloquear WhatsApp/ConsultFlex no vencimento.
    try {
      await registerOverageBlockRule({ glassSupabase, recordId: overageRecord.id, metadata: baseMetadata, value: totalOverage });
    } catch (ruleErr) {
      console.error('[OVERAGE] Falha ao registrar regra de bloqueio:', ruleErr instanceof Error ? ruleErr.message : ruleErr);
    }
  } catch (chargeErr: any) {
    chargeStatus = 'charge_error';
    await holdingSupabase
      .from('system_finance_records')
      .update({
        metadata: {
          ...baseMetadata,
          charge_status: 'charge_error',
          charge_error: chargeErr?.message || 'Falha ao gerar cobrança no Asaas',
        },
      })
      .eq('id', overageRecord.id);
  }

  return {
    created: true,
    reason: 'created' as const,
    recordId: overageRecord.id,
    details: {
      ...closingDetails,
      chargeStatus,
    },
  };
}

async function persistInvoiceFailure({
  holdingSupabase,
  tenantId,
  clientName,
  valor,
  ciclo,
  asaasPaymentId,
  message,
  step,
}: {
  holdingSupabase: SupabaseClient<any, 'public', any, any, any>;
  tenantId: string;
  clientName?: string;
  valor: number;
  ciclo: string;
  asaasPaymentId?: string | null;
  message: string;
  step: string;
}) {
  try {
    const { error } = await holdingSupabase.from('system_invoices').insert({
      invoice_number: `HOLD-ERR-${Date.now()}`,
      status: 'rejected',
      client_name: clientName || tenantId,
      client_document: null,
      value: valor,
      access_link: null,
      error_message: message,
      metadata: {
        vidracaria_id: tenantId,
        mes_ref: dataHoraNacional().slice(0, 7),
        ciclo,
        asaas_payment_id: asaasPaymentId,
        origem: 'webhook_asaas',
        step,
      },
    });

    if (error) {
      console.error('[PAYMENT PROCESSOR] Erro ao salvar falha de NF-e em system_invoices:', error.message);
    }
  } catch (persistErr: any) {
    console.error('[PAYMENT PROCESSOR] Erro ao salvar falha de NF-e em system_invoices:', persistErr.message);
  }
}

async function reserveNfsePayment({
  holdingSupabase,
  asaasPaymentId,
  tenantId,
  value,
  cycle,
}: {
  holdingSupabase: SupabaseClient;
  asaasPaymentId: string;
  tenantId: string;
  value: number;
  cycle: string;
}): Promise<boolean> {
  const { error: reserveError } = await holdingSupabase
    .from('nfse_payment_emissions')
    .insert({
      asaas_payment_id: asaasPaymentId,
      tenant_id: tenantId,
      value,
      cycle,
      state: 'processing',
    });

  if (!reserveError) return true;
  if (reserveError.code !== '23505') {
    throw new Error(`Não foi possível reservar a emissão fiscal: ${reserveError.message}`);
  }

  const { data: existing, error: lookupError } = await holdingSupabase
    .from('nfse_payment_emissions')
    .select('state')
    .eq('asaas_payment_id', asaasPaymentId)
    .maybeSingle();

  if (lookupError) {
    throw new Error(`Não foi possível consultar a reserva fiscal existente: ${lookupError.message}`);
  }
  if (!existing) {
    throw new Error('A reserva fiscal já existe, mas não foi possível localizá-la; emissão bloqueada por segurança.');
  }

  console.warn(
    `[NF-e SAAS] Pagamento ${asaasPaymentId} já possui emissão/reserva (${existing.state}); repetição bloqueada.`
  );
  return false;
}

export async function emitirNFeExcedentePago({
  holdingSupabase,
  glassSupabase,
  financeRecordId,
  metadata,
  valor,
  asaasPaymentId,
}: {
  holdingSupabase: SupabaseClient<any, 'public', any, any, any>;
  glassSupabase: SupabaseClient<any, 'public', any, any, any>;
  financeRecordId: string;
  metadata: Record<string, any>;
  valor: number;
  asaasPaymentId: string;
}) {
  const tenantId = String(metadata?.tenant_id || '').trim();
  if (!tenantId) throw new Error('Excedente sem vidraçaria vinculada para emissão fiscal.');

  const basic = Number(metadata?.consultflex?.basic || 0);
  const complete = Number(metadata?.consultflex?.complete || 0);
  const refMonth = String(metadata?.ref_month || new Date().toISOString().slice(0, 7));
  const discriminacao = `${basic} Consultas básicas; ${complete} Consultas completas`;

  await emitirNFeSaas({
    holdingSupabase,
    glassSupabase,
    vidracariaId: tenantId,
    valor,
    ciclo: 'overage',
    asaasPaymentId,
    mesRef: refMonth,
    discriminacao,
    invoiceMetadata: {
      kind: 'overage',
      finance_record_id: financeRecordId,
      period_start: metadata?.period_start || null,
      period_end: metadata?.period_end || null,
      consultflex: { basic, complete },
    },
  });
}

/**
 * Emite NF-e para assinatura SaaS 791glass após pagamento confirmado.
 * Busca dados da vidraçaria no Glass, configurações do prestador na Holding,
 * emite pelo canal da competência e salva em system_invoices.
 */
export async function emitirNFeSaas({
  holdingSupabase,
  glassSupabase,
  vidracariaId,
  valor,
  ciclo,
  asaasPaymentId,
  mesRef: mesRefParam,
  discriminacao,
  invoiceMetadata,
}: {
  holdingSupabase: SupabaseClient<any, 'public', any, any, any>;
  glassSupabase: SupabaseClient<any, 'public', any, any, any>;
  vidracariaId: string;
  valor: number;
  ciclo: string;
  asaasPaymentId: string;
  mesRef?: string;
  discriminacao?: string;
  invoiceMetadata?: Record<string, any>;
}) {
  const paymentId = String(asaasPaymentId || '').trim();
  if (!paymentId) {
    throw new Error('ID do pagamento Asaas obrigatório para emitir NFS-e com proteção contra duplicidade.');
  }

  const mesRef = mesRefParam || dataHoraNacional().slice(0, 7);

  // Busca dados da vidraçaria (Tomador)
  const { data: vidracaria, error: vErr } = await glassSupabase
    .from('vidracarias')
    .select('nome, cnpj, email, endereco, endereco_completo, complemento, numero, bairro, cep, cidade, estado, inscricao_municipal')
    .eq('id', vidracariaId)
    .single();

  if (vErr || !vidracaria) throw new Error('Vidraçaria não encontrada no Glass: ' + vErr?.message);

  const docTomador = vidracaria.cnpj;
  if (!docTomador) {
    throw new Error('Vidraçaria sem CNPJ/CPF para emissão de NF-e.');
  }

  const logradouroTomador = vidracaria.endereco || vidracaria.endereco_completo;
  if (!logradouroTomador) {
    throw new Error('Vidraçaria sem endereço/logradouro para emissão de NF-e.');
  }

  // Busca configurações NFS-e da Holding (Prestador)
  const { data: configData, error: cErr } = await holdingSupabase
    .from('system_settings')
    .select('value')
    .eq('id', 'nfse_config')
    .single();

  if (cErr || !configData?.value) throw new Error('Configurações NFS-e não encontradas na Holding.');
  const config = configData.value as any;

  const mesAno = /^\d{4}-\d{2}$/.test(mesRef)
    ? `${mesRef.slice(5, 7)}/${mesRef.slice(0, 4)}`
    : new Date().toLocaleDateString('pt-BR', { month: '2-digit', year: 'numeric' });
  const dpsData = {
    numero: `HOLD-${Date.now()}`,
    serie: '1',
    dataEmissao: getLocalIsoTimestamp(),
    prestador: {
      cnpj: config.prestador_cnpj,
      razaoSocial: config.razao_social,
      inscricaoMunicipal: config.inscricao_municipal,
      endereco: {
        logradouro: config.logradouro,
        numero: config.numero,
        bairro: config.bairro,
        cep: config.cep,
        cidade: config.cidade,
        uf: config.estado,
      },
    },
    tomador: {
      cnpj: docTomador,
      razaoSocial: vidracaria.nome,
      email: vidracaria.email,
      inscricaoMunicipal: vidracaria.inscricao_municipal,
      endereco: {
        logradouro: logradouroTomador,
        numero: vidracaria.numero,
        bairro: vidracaria.bairro,
        cep: vidracaria.cep,
        cidade: vidracaria.cidade,
        uf: vidracaria.estado,
      },
    },
    servico: {
      valorServicos: valor,
      codigoItemListaServico: config.tax_code || '01.01.01',
      discriminacao: discriminacao || `Assinatura 791glass - Ciclo ${ciclo} - Ref. ${mesAno}`,
      aliquota: 0,
    },
  };

  const competencia = `${mesRef}-01`;
  if (usaNacional(competencia) && ciclo === 'overage') {
    throw new Error('Excedentes ConsultFlex exigem classificação fiscal própria antes da emissão nacional. Não serão enviados como licenciamento nem pela IPM.');
  }
  if (!config.auto_emit) throw new Error('Emissão automática desativada em Configurações NFS-e.');
  if (usaNacional(competencia)) {
    await emitirNacionalProducao({
      supabase: holdingSupabase, config, dados: dpsData, tenant: { ...vidracaria, id: vidracariaId },
      competencia, operacao: `asaas_${paymentId}`, previsualizar: true,
    });
  }
  const reserved = await reserveNfsePayment({
    holdingSupabase,
    asaasPaymentId: paymentId,
    tenantId: vidracariaId,
    value: valor,
    cycle: ciclo,
  });
  if (!reserved) return;

  let result: Awaited<ReturnType<typeof ipmProvider.emit>>;
  let metadataNacional: Record<string, unknown> = {};
  try {
    if (usaNacional(competencia)) {
      const emissao = await emitirNacionalProducao({
        supabase: holdingSupabase, config, dados: dpsData, tenant: { ...vidracaria, id: vidracariaId },
        competencia, operacao: `asaas_${paymentId}`,
      });
      if (!emissao.result) throw new Error('Emissão nacional retornou apenas prévia.');
      result = emissao.result;
      metadataNacional = emissao.metadata;
    } else {
      result = await ipmProvider.emit(
      dpsData as any,
      config.pfxBase64,
      config.passphrase,
      {
        username: config.ipm_username,
        password: config.ipm_password,
        municipal_code: config.municipal_code,
        isTest: config.environment === 'homologacao',
      }
      );
    }
  } catch (emissionError) {
    const message = emissionError instanceof Error ? emissionError.message : String(emissionError);
    const { error: updateError } = await holdingSupabase
      .from('nfse_payment_emissions')
      .update({
        state: 'uncertain',
        provider_message: message,
        updated_at: new Date().toISOString(),
      })
      .eq('asaas_payment_id', paymentId);

    if (updateError) {
      console.error(
        `[NF-e SAAS] Falha ao marcar pagamento ${paymentId} como incerto; a reserva permanece bloqueada:`,
        updateError.message
      );
    }
    throw emissionError;
  }

  const { error: reservationUpdateError } = await holdingSupabase
    .from('nfse_payment_emissions')
    .update({
      state: result.success ? result.status : 'rejected',
      provider_status: result.status,
      provider_message: result.message,
      invoice_number: result.invoiceId || null,
      access_link: result.accessLink || null,
      provider_response: result.xml ? { xml: result.xml } : null,
      updated_at: new Date().toISOString(),
    })
    .eq('asaas_payment_id', paymentId);

  if (reservationUpdateError) {
    console.error(
      `[NF-e SAAS] Resultado do provedor recebido, mas não foi possível atualizar a reserva ${paymentId}:`,
      reservationUpdateError.message
    );
  }

  const { error: invoiceError } = await holdingSupabase.from('system_invoices').insert({
    invoice_number: result.invoiceId || dpsData.numero,
    status: result.status,
    client_name: vidracaria.nome,
    client_document: docTomador,
    value: valor,
    access_link: result.accessLink,
    error_message: result.success ? null : result.message,
    metadata: {
      vidracaria_id: vidracariaId,
      mes_ref: mesRef,
      ciclo,
      asaas_payment_id: paymentId,
      xml: result.xml,
      danfse: montarSnapshotDanfse({ dpsData, config, retornoXml: result.xml, accessLink: result.accessLink }),
      origem: 'webhook_asaas',
      ...(invoiceMetadata || {}),
      ...metadataNacional,
    },
  });

  if (invoiceError) {
    console.error(
      `[NF-e SAAS] Resultado do provedor ${result.status} para pagamento ${paymentId}, mas falhou o histórico system_invoices:`,
      invoiceError.message
    );
  }

  if (reservationUpdateError && invoiceError) {
    throw new Error(
      `O provedor retornou ${result.status}, mas não foi possível persistir o resultado nem no controle de idempotência nem no histórico. A reserva original continua bloqueando reenvio.`
    );
  }

  if (result.status === 'authorized') {
    console.log(`[NFS-e SAAS] Nota autorizada para ${vidracaria.nome} (${vidracariaId})`);
  } else if (result.status === 'pending') {
    console.warn(
      `[NFS-e SAAS] Pagamento ${paymentId} ficou pendente de confirmação da prefeitura; novo envio automático está bloqueado.`
    );
  } else {
    console.error(`[NFS-e SAAS] Prefeitura retornou status ${result.status} para ${vidracariaId}:`, result.message);
  }
}
