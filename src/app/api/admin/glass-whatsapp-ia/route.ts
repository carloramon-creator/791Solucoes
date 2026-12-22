import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

function getGlassAdmin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_GLASS_URL;
  const key = process.env.SUPABASE_GLASS_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error('Configuração do Supabase Glass ausente na Holding.');
  }
  return createClient(url, key, { auth: { persistSession: false } });
}

export async function GET() {
  try {
    const glass = getGlassAdmin();
    const { data, error } = await glass
      .from('vidracarias')
      .select('id, nome_fantasia, cnpj, status_assinatura, whatsapp_ia_ativo, whatsapp_ia_limite_mensal')
      .order('nome_fantasia', { ascending: true });

    if (error) throw error;
    return NextResponse.json({ tenants: data || [] });
  } catch (err: any) {
    console.error('[admin/glass-whatsapp-ia GET]', err);
    return NextResponse.json({ error: err?.message || 'Erro ao listar vidraçarias.' }, { status: 500 });
  }
}

export async function PATCH(req: Request) {
  try {
    const body = await req.json();
    const vidracariaId = String(body?.vidracariaId || '').trim();
    if (!vidracariaId) {
      return NextResponse.json({ error: 'vidracariaId obrigatório.' }, { status: 400 });
    }

    const ativo = Boolean(body?.whatsapp_ia_ativo);
    const limiteRaw = Number(body?.whatsapp_ia_limite_mensal);
    const limite = Number.isFinite(limiteRaw) && limiteRaw >= 0 ? Math.trunc(limiteRaw) : 500;

    const glass = getGlassAdmin();
    const { data, error } = await glass
      .from('vidracarias')
      .update({
        whatsapp_ia_ativo: ativo,
        whatsapp_ia_limite_mensal: limite,
      })
      .eq('id', vidracariaId)
      .select('id, nome_fantasia, cnpj, status_assinatura, whatsapp_ia_ativo, whatsapp_ia_limite_mensal')
      .single();

    if (error) throw error;
    return NextResponse.json({ ok: true, tenant: data });
  } catch (err: any) {
    console.error('[admin/glass-whatsapp-ia PATCH]', err);
    return NextResponse.json({ error: err?.message || 'Erro ao atualizar Atendente IA da vidraçaria.' }, { status: 500 });
  }
}
