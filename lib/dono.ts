import { createClient, SupabaseClient } from '@supabase/supabase-js'

// Número do dono do estúdio (30/12/2026). Fica na tabela `configuracoes` (chave 'numero_dono'),
// nunca neste repositório, que é público. É pra onde a Elen manda os avisos internos:
// erro de rotina, comprovante, aniversário de aluno, lembrete de data comemorativa.
export async function numeroDono(sb: SupabaseClient): Promise<string | null> {
  const { data } = await sb.from('configuracoes').select('valor').eq('chave', 'numero_dono').maybeSingle()
  const v = (data?.valor || '').replace(/\D/g, '')
  return v.length >= 10 ? v : null
}

const EVO_URL = process.env.EVO_URL || ''
const EVO_KEY = process.env.EVO_KEY || ''
const EVO_INSTANCE = process.env.EVO_INSTANCE || 'Cyberfit Nutrition'

/** Manda um WhatsApp na hora (uso interno: avisos pro dono). Devolve true se saiu. */
export async function avisarDono(sb: SupabaseClient, texto: string): Promise<boolean> {
  if (!EVO_URL || !EVO_KEY) return false
  const numero = await numeroDono(sb)
  if (!numero) return false
  try {
    const r = await fetch(`${EVO_URL}/message/sendText/${encodeURIComponent(EVO_INSTANCE)}`, {
      method: 'POST',
      headers: { apikey: EVO_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ number: numero, text: texto }),
    })
    return r.ok
  } catch {
    return false
  }
}

export function clienteAdmin(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return null
  return createClient(url, key)
}
