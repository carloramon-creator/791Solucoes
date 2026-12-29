import { NextResponse } from 'next/server';
import { authenticateHoldingAdmin } from '@/lib/holding-admin-auth';
import { hasExplicitHoldingPermission } from '@/lib/holding-route-permissions';
import { getUserProfileIds } from '@/lib/holding-permissions';
import { supabaseServer } from '@/lib/supabase-server';

const json = (body: object, status = 200) => NextResponse.json(body, {
  status,
  headers: { 'Cache-Control': 'private, no-store' },
});

export async function GET(req: Request) {
  const auth = await authenticateHoldingAdmin(req);
  if (!auth.ok) return json({ error: auth.error }, auth.status);

  try {
    const profileIds = await getUserProfileIds(auth.user.email);
    const hasCustomProfiles = profileIds.length > 0;
    const allowed = !hasCustomProfiles
      || await hasExplicitHoldingPermission(auth.user.email, ['menu.notas_fiscais']);

    if (!allowed) {
      return json({ error: 'Sem permissão para receber alertas de falha de NFS-e.' }, 403);
    }

    const sinceIso = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString();
    const { data, error } = await supabaseServer
      .from('system_invoices')
      .select('id, invoice_number, client_name, value, error_message, created_at, metadata')
      .eq('status', 'rejected')
      .gte('created_at', sinceIso)
      .order('created_at', { ascending: false })
      .limit(20);

    if (error) {
      console.error('[NFSE FAILURE NOTIFICATIONS] Erro ao consultar system_invoices:', error.message);
      return json({ error: 'Não foi possível verificar falhas de NFS-e.' }, 503);
    }

    const failures = (data || []).map((row: any) => {
      const meta = row?.metadata && typeof row.metadata === 'object' ? row.metadata : {};
      return {
        id: String(row.id),
        invoice_number: String(row.invoice_number || ''),
        client_name: String(row.client_name || 'Cliente'),
        value: Number(row.value || 0),
        error_message: String(row.error_message || 'Falha na emissão da NFS-e.'),
        created_at: String(row.created_at),
        vidracaria_id: meta.vidracaria_id || meta.tenant_id || null,
        asaas_payment_id: meta.asaas_payment_id || null,
      };
    });

    return json({
      userEmail: auth.user.email,
      failures,
      checkedAt: new Date().toISOString(),
    });
  } catch (error) {
    console.error('[NFSE FAILURE NOTIFICATIONS] Falha inesperada:', error instanceof Error ? error.name : 'unknown');
    return json({ error: 'Não foi possível verificar falhas de NFS-e.' }, 503);
  }
}
