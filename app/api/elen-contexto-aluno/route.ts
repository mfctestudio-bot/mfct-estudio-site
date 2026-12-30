import { NextRequest, NextResponse } from 'next/server'
import { normalizarTelefone } from '@/lib/phone'
import { hojeSP } from '@/lib/hoje'
import { clienteAdmin, numeroDono } from '@/lib/dono'
import { ofertasFitness, buscarOfertaFitness } from '@/lib/ofertas'

// Contexto de progresso do aluno pra Elen (30/12/2026, pedido do Matheus).
// Devolve o que a Elen precisa pra conversar sobre evolução: estilo de conversa que o aluno
// escolheu, as últimas anotações que o Matheus ditou pra ela, há quanto tempo foi a última
// avaliação e se tem produto pra oferecer. Não devolve laudo, medida nem nada de saúde em
// detalhe -- só o que serve pra puxar conversa.
//
// Sem login, igual às outras rotas da Elen: só responde se o telefone for de um aluno
// cadastrado E essa pessoa tiver falado com a Elen nos últimos 30 minutos (ou for o Matheus).
export const dynamic = 'force-dynamic'

const DIAS_ENTRE_OFERTAS = 45
const DIAS_PRA_CHECAR_PROGRESSO = 60

export async function GET(req: NextRequest) {
  const sb = clienteAdmin()
  if (!sb) return NextResponse.json({ error: 'Supabase não configurado' }, { status: 500 })

  const tel = normalizarTelefone(String(req.nextUrl.searchParams.get('telefone') || ''))
  if (!tel) return NextResponse.json({ error: 'telefone obrigatório' }, { status: 400 })

  const { data: aluno } = await sb
    .from('alunos')
    .select('id, nome, status_plano, estilo_conversa, estilo_conversa_em, ultima_oferta_produto_em, foto_url, foto_pedida_em')
    .eq('telefone', tel)
    .maybeSingle()
  if (!aluno) return NextResponse.json({ encontrado: false })

  const dono = await numeroDono(sb)
  if (tel !== dono) {
    const desde = new Date(Date.now() - 30 * 60 * 1000).toISOString()
    const { data: conversa } = await sb
      .from('bot_historico_conversas')
      .select('id')
      .eq('phone', tel)
      .gte('created_at', desde)
      .limit(1)
    if (!conversa || !conversa.length) return NextResponse.json({ error: 'sem conversa recente' }, { status: 403 })
  }

  const { data: obs } = await sb
    .from('observacoes_alunos')
    .select('texto, criado_em')
    .eq('aluno_id', aluno.id)
    .order('criado_em', { ascending: false })
    .limit(5)

  const { data: avals } = await sb
    .from('avaliacoes')
    .select('data, objetivo')
    .eq('aluno_id', aluno.id)
    .eq('status', 'realizada')
    .order('data', { ascending: false })
    .limit(1)
  const ultimaAvaliacao = avals && avals.length ? avals[0] : null
  const diasDesdeAvaliacao = ultimaAvaliacao
    ? Math.floor((new Date(hojeSP() + 'T12:00:00').getTime() - new Date(ultimaAvaliacao.data + 'T12:00:00').getTime()) / 86400000)
    : null

  const ultimaObsEm = obs && obs.length ? new Date(obs[0].criado_em).getTime() : 0
  const diasDesdeAnotacao = ultimaObsEm ? Math.floor((Date.now() - ultimaObsEm) / 86400000) : null
  const deveChecarProgresso =
    aluno.status_plano === 'ativo' &&
    (obs || []).length > 0 &&
    (diasDesdeAnotacao === null || diasDesdeAnotacao >= DIAS_PRA_CHECAR_PROGRESSO)

  // Produto pra oferecer: só se tiver produto ativo cadastrado, o aluno estiver ativo e fizer
  // mais de 45 dias desde a última oferta. Tabela vazia = a Elen não oferece nada.
  let produtos: { nome: string; descricao: string | null; preco: string | null; link: string | null }[] = []
  // O aluno perguntou por algum item ("tem creatina?", "whey"), ou o CyberNutri pôs um suplemento
  // na dieta dele: a Elen procura esse item no catálogo e responde com o que está valendo.
  // Isso não respeita a trava de 45 dias -- é resposta a uma pergunta, não oferta espontânea.
  const busca = String(req.nextUrl.searchParams.get('busca') || '').slice(0, 300)
  const encontrados = busca ? await buscarOfertaFitness(busca, 2) : []
  const ultimaOferta = aluno.ultima_oferta_produto_em ? new Date(aluno.ultima_oferta_produto_em).getTime() : 0
  const podeOferecer =
    aluno.status_plano === 'ativo' && (!ultimaOferta || Date.now() - ultimaOferta > DIAS_ENTRE_OFERTAS * 86400000)
  if (podeOferecer) {
    // Primeiro a lista manual (o que o Matheus cadastrou no painel), depois as ofertas de
    // fitness que estão valendo agora no catálogo do Super Promo. No máximo 3 no total.
    const { data: prods } = await sb
      .from('produtos_oferta')
      .select('nome, descricao, preco, link')
      .eq('ativo', true)
      .limit(3)
    produtos = prods || []
    if (produtos.length < 3) {
      const doCatalogo = await ofertasFitness(3 - produtos.length)
      produtos = produtos.concat(doCatalogo)
    }
  }

  return NextResponse.json({
    encontrado: true,
    nome: aluno.nome,
    estilo_conversa: aluno.estilo_conversa || 'carinhoso',
    estilo_escolhido: !!aluno.estilo_conversa_em,
    observacoes: (obs || []).map(o => ({ texto: o.texto, data: String(o.criado_em).slice(0, 10) })),
    objetivo: ultimaAvaliacao?.objetivo || null,
    dias_desde_avaliacao: diasDesdeAvaliacao,
    deve_checar_progresso: deveChecarProgresso,
    tem_foto: !!(aluno.foto_url && String(aluno.foto_url).trim()),
    foto_ja_pedida: !!aluno.foto_pedida_em,
    produtos,
    procurados: encontrados,
  })
}
