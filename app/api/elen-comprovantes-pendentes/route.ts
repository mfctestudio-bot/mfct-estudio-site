import { NextRequest, NextResponse } from 'next/server'
import { normalizarTelefone } from '@/lib/phone'
import { clienteAdmin, numeroDono } from '@/lib/dono'

// Comprovantes aguardando autorização (30/12/2026). Serve só pra Elen saber se há MAIS DE UM
// comprovante na fila antes de aceitar um "pode liberar a fulana" do Matheus. Com mais de um na
// fila ela não confirma nada sozinha, pra não aprovar o pagamento da pessoa errada.
// Só responde pro número do dono, e só se ele tiver falado com a Elen nos últimos 30 minutos.
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const sb = clienteAdmin()
  if (!sb) return NextResponse.json({ error: 'Supabase não configurado' }, { status: 500 })

  const tel = normalizarTelefone(String(req.nextUrl.searchParams.get('telefone') || ''))
  const dono = await numeroDono(sb)
  if (!tel || !dono || tel !== dono) return NextResponse.json({ error: 'não autorizado' }, { status: 403 })

  const desde = new Date(Date.now() - 30 * 60 * 1000).toISOString()
  const { data: conversa } = await sb
    .from('bot_historico_conversas')
    .select('id')
    .eq('phone', tel)
    .gte('created_at', desde)
    .limit(1)
  if (!conversa || !conversa.length) return NextResponse.json({ error: 'sem conversa recente' }, { status: 403 })

  const { data: pend } = await sb
    .from('comprovante_pendente_autorizacao')
    .select('id, aluno_nome, telefone_aluno, tipo, created_at')
    .eq('status', 'aguardando')
    .order('created_at', { ascending: false })
    .limit(10)

  const lista = pend || []
  return NextResponse.json({
    pendentes: lista.length,
    mais_recente: lista.length ? { nome: lista[0].aluno_nome || lista[0].telefone_aluno, tipo: lista[0].tipo } : null,
    nomes: lista.map(p => p.aluno_nome || p.telefone_aluno),
  })
}
