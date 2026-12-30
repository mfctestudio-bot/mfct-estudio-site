import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { TERMO_TEXTO, TERMO_TITULO, TERMO_ITENS, TERMO_VERSAO } from '@/lib/termo'

// Termo de autorização de mensagens pelo link (/termo/<token_avaliacao>).
// Mesmo esquema da anamnese: o link do aluno identifica quem é; só grava o aceite
// (nunca altera plano, agenda ou pagamento).
export const dynamic = 'force-dynamic'

const SUPA_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://tgpestsfhjrdahtzwodk.supabase.co'
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || ''
const TOKEN_OK = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

async function carregar(token: string) {
  if (!SERVICE_KEY) return { erro: 'Sistema não configurado', status: 500 as const }
  if (!TOKEN_OK.test(token)) return { erro: 'Link inválido', status: 404 as const }
  const supabase = createClient(SUPA_URL, SERVICE_KEY)
  const { data: aluno } = await supabase.from('alunos').select('id, nome').eq('token_avaliacao', token).maybeSingle()
  if (!aluno) return { erro: 'Link inválido', status: 404 as const }
  const { data: aceite } = await supabase.from('termos_aceites').select('aceito_em').eq('aluno_id', aluno.id).eq('versao', TERMO_VERSAO).maybeSingle()
  return { supabase, aluno: aluno as { id: string; nome: string }, aceite }
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const r = await carregar(token)
  if ('erro' in r) return NextResponse.json({ error: r.erro }, { status: r.status })
  return NextResponse.json({
    nome: (r.aluno.nome || '').split(' ')[0],
    titulo: TERMO_TITULO,
    itens: TERMO_ITENS,
    aceito: !!r.aceite,
  })
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const r = await carregar(token)
  if ('erro' in r) return NextResponse.json({ error: r.erro }, { status: r.status })
  if (r.aceite) return NextResponse.json({ ok: true, jaAceito: true })

  const ip = (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || null
  const ua = (req.headers.get('user-agent') || '').slice(0, 300) || null
  const { error } = await r.supabase.from('termos_aceites').insert({
    aluno_id: r.aluno.id, versao: TERMO_VERSAO, texto: TERMO_TEXTO, ip, user_agent: ua,
  })
  // 23505 = já existia (duplo toque): tudo certo.
  if (error && error.code !== '23505') return NextResponse.json({ error: 'Não consegui salvar' }, { status: 500 })
  return NextResponse.json({ ok: true })
}
