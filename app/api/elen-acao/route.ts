import { NextRequest, NextResponse } from 'next/server'
import { normalizarTelefone } from '@/lib/phone'
import { clienteAdmin, numeroDono } from '@/lib/dono'

// Ações novas da Elen (30/12/2026, pedido do Matheus):
//
// - "anotar": o Matheus dita uma observação sobre um aluno ("anota da Larissa: voltou a treinar
//   3x por semana") e ela fica no histórico daquele aluno (tabela observacoes_alunos), com data.
//   É o relatório de progresso: depois a Elen usa isso pra puxar conversa sobre evolução.
//   SÓ o número do dono (configuracoes.numero_dono) pode anotar.
//
// - "estilo": o aluno escolhe como quer ser tratado -- 'carinhoso' (padrão) ou 'firme' (durão,
//   cobrando desculpa e preguiça). Só o próprio aluno muda o dele, pelo próprio telefone.
//
// Nenhuma das duas mexe em plano, agenda, pagamento ou dado de saúde.
export const dynamic = 'force-dynamic'

const ESTILOS = ['carinhoso', 'firme']

export async function POST(req: NextRequest) {
  const sb = clienteAdmin()
  if (!sb) return NextResponse.json({ error: 'Supabase não configurado' }, { status: 500 })

  const b = (await req.json().catch(() => null)) as {
    acao?: string
    telefone?: string
    nome_aluno?: string
    texto?: string
    estilo?: string
  } | null
  const acao = String(b?.acao || '')
  const tel = normalizarTelefone(String(b?.telefone || ''))
  if (!tel) return NextResponse.json({ error: 'telefone obrigatório' }, { status: 400 })

  // Mesma trava das outras rotas da Elen: só age se essa pessoa falou com ela agora há pouco.
  const desde = new Date(Date.now() - 30 * 60 * 1000).toISOString()
  const { data: conversa } = await sb
    .from('bot_historico_conversas')
    .select('id')
    .eq('phone', tel)
    .gte('created_at', desde)
    .limit(1)
  if (!conversa || !conversa.length) return NextResponse.json({ error: 'sem conversa recente' }, { status: 403 })

  if (acao === 'anotar') {
    const dono = await numeroDono(sb)
    if (!dono || tel !== dono) return NextResponse.json({ error: 'só o dono pode anotar' }, { status: 403 })
    const nomeBusca = String(b?.nome_aluno || '').trim()
    const texto = String(b?.texto || '').trim().slice(0, 2000)
    if (!nomeBusca) return NextResponse.json({ error: 'nome_aluno obrigatório' }, { status: 400 })
    if (!texto) return NextResponse.json({ error: 'texto obrigatório' }, { status: 400 })

    const { data: achados } = await sb
      .from('alunos')
      .select('id, nome')
      .ilike('nome', `%${nomeBusca}%`)
      .limit(5)
    if (!achados || !achados.length) return NextResponse.json({ error: `não achei aluno com o nome "${nomeBusca}"` }, { status: 404 })
    if (achados.length > 1) {
      return NextResponse.json({ error: `mais de um parecido: ${achados.map(a => a.nome).join(', ')}` }, { status: 409 })
    }
    const alvo = achados[0]
    const { error } = await sb.from('observacoes_alunos').insert({ aluno_id: alvo.id, texto, origem: 'matheus' })
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    await sb.from('notificacoes').insert({
      tipo: 'observacao_aluno',
      aluno_id: alvo.id,
      aluno_nome: alvo.nome,
      mensagem: `Anotação no histórico de ${alvo.nome}: ${texto.slice(0, 120)}`,
    })
    return NextResponse.json({ ok: true, aluno: alvo.nome })
  }

  if (acao === 'estilo') {
    const estilo = String(b?.estilo || '')
    if (!ESTILOS.includes(estilo)) return NextResponse.json({ error: 'estilo inválido' }, { status: 400 })
    const { data: aluno } = await sb.from('alunos').select('id, nome').eq('telefone', tel).maybeSingle()
    if (!aluno) return NextResponse.json({ error: 'aluno não encontrado' }, { status: 404 })
    const { error } = await sb
      .from('alunos')
      .update({ estilo_conversa: estilo, estilo_conversa_em: new Date().toISOString() })
      .eq('id', aluno.id)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    await sb.from('notificacoes').insert({
      tipo: 'estilo_conversa',
      aluno_id: aluno.id,
      aluno_nome: aluno.nome,
      mensagem: `${aluno.nome} escolheu o estilo de conversa "${estilo}" com a Elen.`,
    })
    return NextResponse.json({ ok: true, estilo })
  }

  return NextResponse.json({ error: 'ação desconhecida' }, { status: 400 })
}
