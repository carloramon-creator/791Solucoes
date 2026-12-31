import { NextResponse } from 'next/server';
import AsaasClient from '@/services/asaas-service';
import { createClient } from '@supabase/supabase-js';
import { authenticateHoldingAdmin } from '@/lib/holding-admin-auth';
import { sendHoldingPushNotification } from '@/lib/holding-web-push';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

type CheckoutItem = {
  name: string;
  quantity: number;
  value: number;
};

function toNumber(value: unknown, fallback = 0) {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

function normalizeItems(rawItems: any[], fallbackValue: number, fallbackDescription: string): CheckoutItem[] {
  const normalized = (Array.isArray(rawItems) ? rawItems : [])
    .map((item) => {
      const quantity = Math.max(1, Math.trunc(toNumber(item?.quantity, 1)));
      const value = toNumber(item?.value, toNumber(item?.amount, 0));
      const name = String(item?.name || '').trim();
      if (!name || value <= 0) return null;

      return { name, quantity, value };
    })
    .filter(Boolean) as CheckoutItem[];

  if (normalized.length > 0) return normalized;

  return [
    {
      name: fallbackDescription,
      quantity: 1,
      value: fallbackValue,
    },
  ];
}

/**
 * ROTA DE ASSINATURA PREMIUM (VIDRAÇARIAS)
 */
export async function POST(req: Request) {
  const auth = await authenticateHoldingAdmin(req);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  try {
    const { 
      tenantId,
      customerName,
      customerEmail,
      customerCpfCnpj,
      customerPhone,
      customerPostalCode,
      customerAddress,
      customerAddressNumber,
      customerProvince,
      planValue,
      planDescription,
      cycle, 
      items,
      externalReference,
      couponId
    } = await req.json();

    const cycleKey = cycle === 'YEARLY' ? 'annual' : cycle === 'SEMIANNUALLY' ? 'semiannual' : 'monthly';
    const rawCouponId = String(couponId || (typeof externalReference === 'string' ? externalReference.split('|')[3] || '' : '')).trim();
    const safeCouponId = /^[a-zA-Z0-9_-]{1,64}$/.test(rawCouponId) ? rawCouponId : '';
    const finalExternalRef = safeCouponId
      ? `glass|${tenantId}|${cycleKey}|${safeCouponId}`
      : `glass|${tenantId}|${cycleKey}`;

    const basePlanValue = toNumber(planValue, 0);
    const safeDescription = planDescription || `Assinatura SaaS 791glass - ${customerName}`;
    const normalizedItems = normalizeItems(items, basePlanValue, safeDescription);
    const itemsTotal = normalizedItems.reduce((sum, item) => sum + item.value * item.quantity, 0);
    const effectiveTotal = itemsTotal > 0 ? itemsTotal : basePlanValue;
    const detailedDescription = `${safeDescription} | ${normalizedItems
      .map((item) => `${item.name} x${item.quantity}`)
      .join(' | ')}`;

    console.log('[ASAAS API] Iniciando assinatura para:', customerEmail);

    // 1. Conectar ao Supabase com Service Role Key (Backend)
    const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
    const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
    
    if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
       throw new Error('Configuração de conexão (Supabase URL/Key) ausente no servidor.');
    }

    const supabaseAdmin = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY);

    // 2. Buscar Config do Asaas na Holding
    const { data: configData, error: configError } = await supabaseAdmin
      .from('system_settings')
      .select('value')
      .eq('id', 'finance_api')
      .single();

    if (configError || !configData?.value) {
      throw new Error('Configuração do Asaas (finance_api) não encontrada no banco.');
    }

    const config = configData.value as any;
    const environment = config.asaasEnv || 'sandbox';
    const apiKey = config.asaasApiKey;
    
    const asaas = new AsaasClient({
      apiKey: apiKey,
      environment: environment as any
    });

    // 3. Buscar ou Criar Cliente no Asaas
    const effectiveEmail = customerEmail.includes('@791.com.br') ? 'teste@791solucoes.com.br' : customerEmail;
    let customer = await asaas.getCustomerByEmail(effectiveEmail);
    
    let cleanPhone = (customerPhone || '11987654321').replace(/\D/g, '');
    if (cleanPhone.length < 10) cleanPhone = '11987654321';
    
    const cleanCep = (customerPostalCode || '01001000').replace(/\D/g, '');

    if (!customer) {
      customer = await asaas.createCustomer({
        name: customerName,
        email: effectiveEmail,
        cpfCnpj: customerCpfCnpj.replace(/\D/g, ''),
        phone: cleanPhone,
        mobilePhone: cleanPhone,
        postalCode: cleanCep,
        address: customerAddress || 'Rua Genérica',
        addressNumber: customerAddressNumber || 'S/N',
        province: customerProvince || 'Centro',
        notificationDisabled: false
      });
    }

    // 4. Criar a Assinatura ou Link de Checkout
    try {
      const existingSubs = await asaas.listSubscriptions({ customer: customer.id, status: 'ACTIVE', limit: 100 });
      const tenantPrefix = `glass|${tenantId}`;
      const paidStatuses = new Set(['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH']);

      for (const sub of existingSubs || []) {
        const subRef = String(sub?.externalReference || '');
        if (subRef !== tenantPrefix && !subRef.startsWith(`${tenantPrefix}|`)) continue;
        try {
          const payments = await asaas.getSubscriptionPreviousPayments(sub.id);
          const hasPaid = (payments?.data || []).some((p: any) => paidStatuses.has(String(p?.status || '')));
          if (!hasPaid) {
            await asaas.cancelSubscription(sub.id);
          }
        } catch (subErr) {
          console.warn('[ASAAS API] Falha ao revisar/cancelar assinatura pendente:', sub?.id, subErr);
        }
      }
    } catch (cleanupErr) {
      console.warn('[ASAAS API] Falha ao listar assinaturas ativas para limpeza:', cleanupErr);
    }

    let invoiceUrl = '';
    let resultId = '';

    if (cycle === 'MONTHLY' || !cycle) {
      // Assinatura Recorrente
      const result = await asaas.createSubscription({
        customer: customer.id,
        billingType: 'UNDEFINED',
        value: effectiveTotal,
        cycle: 'MONTHLY',
        nextDueDate: new Date(Date.now() + 86400000).toISOString().split('T')[0],
        description: detailedDescription,
        externalReference: finalExternalRef
      });

      resultId = result.id;
      invoiceUrl = result.invoiceUrl;

      if (!invoiceUrl && result.id) {
        // Fallback: buscar link no primeiro pagamento
        const paymentsResponse = await asaas.getSubscriptionPreviousPayments(result.id);
        invoiceUrl = paymentsResponse.data?.[0]?.invoiceUrl;
      }
    } else {
      // Link de Checkout Premium (Semestral/Anual)
      const totalValue = effectiveTotal;
      const installmentCount = cycle === 'YEARLY' ? 12 : 6;
      
      const checkoutPayload: any = {
          name: `791glass - Plano ${cycle === 'YEARLY' ? 'Anual' : 'Semestral'}`,
          description: detailedDescription,
          billingTypes: ['CREDIT_CARD'], 
          chargeTypes: ['DETACHED', 'INSTALLMENT'], 
          installment: {
              maxInstallmentCount: installmentCount
          },
          endDate: new Date(Date.now() + 86400000 * 3).toISOString().split('T')[0], 
          value: totalValue,
          dueDateDays: 3, 
          externalReference: finalExternalRef,
          customer: customer.id,
          callback: {
              successUrl: 'https://www.791glass.com/dashboard',
              cancelUrl: 'https://www.791glass.com/admin/assinaturas',
              autoRedirect: false
          }
      };

          checkoutPayload.items = normalizedItems.map((item) => ({
            name: item.name,
            value: item.value,
            quantity: item.quantity
          }));

      const checkout = await asaas.createCheckout(checkoutPayload);
      resultId = checkout.id;
      invoiceUrl = checkout.url || checkout.paymentUrl || checkout.invoiceUrl || checkout.link || ''; 
    }

    const cycleLabel = cycle === 'YEARLY' ? 'Anual' : cycle === 'SEMIANNUALLY' ? 'Semestral' : 'Mensal';
    const formattedTotal = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(effectiveTotal);
    await sendHoldingPushNotification(
      {
        category: 'subscription',
        title: 'Nova assinatura · 791 Glass',
        body: `${customerName || customerEmail} · Plano ${cycleLabel} (${formattedTotal})`,
        url: '/assinaturas',
        tag: `sub-${resultId || tenantId}`,
      },
      { dedupeKey: `sub:${resultId || tenantId}`, dedupeTtlMs: 10 * 60 * 1000 }
    ).catch(() => undefined);

    return NextResponse.json({ 
      success: true, 
      id: resultId,
      invoiceUrl: invoiceUrl
    });

  } catch (err: any) {
    console.error('[ASAAS API ERROR]:', err.message);
    return NextResponse.json({ 
      success: false, 
      error: `Asaas rejeitou: ${err.message}`
    }, { status: 500 });
  }
}
