import { NextRequest, NextResponse } from 'next/server'
import { isAdminSession } from '@/lib/api-auth'
import { hojeSP } from '@/lib/hoje'
import { clienteAdmin, avisarDono } from '@/lib/dono'
import { postarAniversarioNoGrupo } from '@/lib/grupo'

// Rotina diária da Elen (30/12/2026, pedido do Matheus). Roda uma vez por dia pelo cron da Vercel.
// Faz duas coisas, as duas só avisam o Matheus ou deixam mensagem PAUSADA -- nunca manda nada
// pra aluno por conta própria:
//
// 1) Datas comemorativas (tabela datas_comemorativas): uma semana antes de cada data, avisa o
//    Matheus no WhatsApp. Se a data tiver texto pronto, já deixa uma mensagem por aluno ativo
//    com status 'pausada', espaçadas de 4 a 9 minutos, pro Matheus conferir e clicar em
//    "Liberar envio" no painel. Nada sai sem ele liberar.
// 2) Aniversário de aluno: avisa o Matheus de quem faz aniversário hoje. O "parabéns" pro aluno
//    continua sendo mandado pela rotina que já existe no n8n (MFCT - Parabéns Aniversariantes).
//    A Elen também posta no grupo do estúdio: a foto do cadastro, marcando o aluno, com os
//    parabéns. Quem não tem foto entra só com o nome escrito.
export const dynamic = 'force-dynamic'

function autorizado(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET
  const auth = req.headers.get('authorization')
  if (secret && auth === `Bearer ${secret}`) return true
  return isAdminSession(req)
}

const DIA_SEMANA = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado']
const primeiroNome = (n: string) => (n || '').trim().split(/\s+/)[0] || 'tudo bem'
const dataBR = (iso: string) => {
  const [a, m, d] = iso.split('-')
  return `${d}/${m}/${a}`
}
const diaDaSemana = (iso: string) => DIA_SEMANA[new Date(iso + 'T12:00:00').getDay()]

export async function GET(req: NextRequest) {
  if (!autorizado(req)) return NextResponse.json({ error: 'nao autorizado' }, { status: 401 })
  const sb = clienteAdmin()
  if (!sb) return NextResponse.json({ error: 'Supabase não configurado' }, { status: 500 })

  const hoje = hojeSP()
  const resultado = { datasAvisadas: [] as string[], mensagensCriadas: 0, aniversariantes: [] as string[], postadosNoGrupo: [] as string[] }

  // ---------- 1) Datas comemorativas: aviso uma semana antes ----------
  const daquiUmaSemana = new Date(hoje + 'T12:00:00')
  daquiUmaSemana.setDate(daquiUmaSemana.getDate() + 7)
  const alvo = daquiUmaSemana.toISOString().slice(0, 10)

  const { data: datas } = await sb
    .from('datas_comemorativas')
    .select('id, data, nome, ideia_mensagem, so_lembrete, texto_mensagem, lembrete_em, mensagens_criadas_em')
    .eq('data', alvo)
    .is('lembrete_em', null)

  for (const d of datas || []) {
    let criadas = 0

    // Mensagem pronta? Deixa uma por aluno ativo, PAUSADA, pro Matheus liberar.
    if (d.texto_mensagem && !d.so_lembrete && !d.mensagens_criadas_em) {
      const { data: alunos } = await sb
        .from('alunos')
        .select('id, nome, telefone')
        .eq('status_plano', 'ativo')
        .not('telefone', 'is', null)
      const lista = (alunos || []).filter(a => a.telefone)
      // Espaçamento de 4 a 9 minutos a partir das 10h do dia, pra não levar bloqueio no WhatsApp.
      let minutos = 0
      const linhas = lista.map(a => {
        const quando = new Date(`${d.data}T10:00:00-03:00`)
        quando.setMinutes(quando.getMinutes() + minutos)
        minutos += 4 + Math.floor(Math.random() * 6)
        return {
          aluno_id: a.id,
          nome: a.nome,
          telefone: a.telefone,
          mensagem: String(d.texto_mensagem).replace(/\{nome\}/g, primeiroNome(a.nome)),
          enviar_em: quando.toISOString(),
          status: 'pausada',
        }
      })
      if (linhas.length) {
        const { error } = await sb.from('mensagens_agendadas').insert(linhas)
        if (!error) {
          criadas = linhas.length
          resultado.mensagensCriadas += criadas
          await sb.from('datas_comemorativas').update({ mensagens_criadas_em: new Date().toISOString() }).eq('id', d.id)
        }
      }
    }

    const texto =
      `📅 Daqui a uma semana, ${dataBR(d.data)} (${diaDaSemana(d.data)}): ${d.nome}.\n\n` +
      (d.ideia_mensagem ? `Ideia: ${d.ideia_mensagem}\n\n` : '') +
      (criadas
        ? `Já deixei ${criadas} mensagem${criadas > 1 ? 's' : ''} pronta${criadas > 1 ? 's' : ''} e PAUSADA${criadas > 1 ? 'S' : ''} no painel, em Mensagens agendadas. Confere o texto e a lista de quem vai receber, e clica em "Liberar envio" quando quiser. Enquanto você não liberar, não sai nada.`
        : d.so_lembrete
          ? 'Não criei nenhuma mensagem pra aluno nessa data. Se quiser mandar alguma coisa, é só me falar.'
          : 'As mensagens dessa data já tinham sido criadas antes.')

    await avisarDono(sb, texto)
    await sb.from('datas_comemorativas').update({ lembrete_em: new Date().toISOString() }).eq('id', d.id)
    await sb.from('notificacoes').insert({ tipo: 'data_comemorativa', mensagem: `Daqui a uma semana: ${d.nome} (${dataBR(d.data)}).` })
    resultado.datasAvisadas.push(d.nome)
  }

  // ---------- 2) Aniversário de aluno: avisa o Matheus ----------
  const [, mesHoje, diaHoje] = hoje.split('-')
  const { data: comNascimento } = await sb
    .from('alunos')
    .select('id, nome, telefone, data_nascimento, status_plano, foto_url')
    .not('data_nascimento', 'is', null)
  const aniversariantes = (comNascimento || []).filter(a => {
    const p = String(a.data_nascimento).split('-')
    return p.length === 3 && p[1] === mesHoje && p[2] === diaHoje
  })
  if (aniversariantes.length) {
    const linhas = aniversariantes
      .map(a => `• ${a.nome}${a.status_plano === 'ativo' ? '' : ` (${a.status_plano})`}`)
      .join('\n')
    await avisarDono(
      sb,
      `🎂 Aniversário hoje:\n${linhas}\n\nA Elen já mandou o parabéns e postou no grupo do estúdio (quem não tem foto no cadastro entra só com o nome).`,
    )
    for (const a of aniversariantes) {
      await sb.from('notificacoes').insert({ tipo: 'aniversario', aluno_id: a.id, aluno_nome: a.nome, mensagem: `Hoje é aniversário de ${a.nome}.` })
      resultado.aniversariantes.push(a.nome)
      // Posta no grupo do estúdio. Só pra aluno ativo -- quem já saiu não vira post no grupo.
      if (a.status_plano === 'ativo') {
        const post = await postarAniversarioNoGrupo(sb, { nome: a.nome, telefone: a.telefone, foto_url: a.foto_url })
        if (post.ok) {
          resultado.postadosNoGrupo.push(a.nome)
        } else {
          await avisarDono(sb, `Não consegui postar o aniversário de ${a.nome} no grupo: ${post.motivo}. Posta você lá, por favor.`)
          await sb.from('notificacoes').insert({ tipo: 'aniversario', aluno_id: a.id, aluno_nome: a.nome, mensagem: `Falhou a postagem no grupo do aniversário de ${a.nome}: ${post.motivo}` })
        }
      }
    }
  }

  return NextResponse.json({ ok: true, hoje, ...resultado })
}
