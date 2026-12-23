import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { requireAdmin } from '@/lib/api-auth'

const SUPA_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://tgpestsfhjrdahtzwodk.supabase.co'
const SUPA_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || ''

// Correcao (23/09/2026): as variaveis EVOLUTION_URL/EVOLUTION_API_KEY nunca existiram no
// Vercel (so EVO_URL/EVO_KEY, usadas em lib/planos.ts) -- entao isso sempre caia no fallback
// pro Cloudfy antigo (ribbitingshoebill), abandonado, e a mensagem de aula cancelada vinha
// falhando silenciosamente desde a migracao. Agora usa as mesmas EVO_URL/EVO_KEY.
const EVOLUTION_URL = process.env.EVO_URL || ''
const EVOLUTION_INSTANCE = encodeURIComponent(process.env.EVO_INSTANCE || 'Cyberfit Nutrition')
const EVOLUTION_API_KEY = process.env.EVO_KEY || ''

export async function POST(req: NextRequest) {
  const authError = requireAdmin(req)
  if (authError) return authError

  const { data, horario_id, mensagem } = await req.json()

  if (!data || !horario_id) {
    return NextResponse.json({ error: 'data e horario_id são obrigatórios' }, { status: 400 })
  }

  const supabase = createClient(SUPA_URL, SUPA_SERVICE_KEY)

  // Buscar agendamentos confirmados desse dia/horário, com dados do aluno e o horário
  const { data: agendamentos, error } = await supabase
    .from('agendamentos')
    .select('id, alunos(nome, telefone), horarios(horario)')
    .eq('data', data)
    .eq('horario_id', horario_id)
    .eq('status', 'confirmado')

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  const lista = agendamentos || []

  // Marcar como cancelado
  if (lista.length > 0) {
    await supabase
      .from('agendamentos')
      .update({ status: 'cancelado', cancelado_por: 'estudio' })
      .eq('data', data)
      .eq('horario_id', horario_id)
      .eq('status', 'confirmado')

    // Cancela o evento correspondente no Google Calendar de cada aluno afetado
    for (const ag of lista) {
      try {
        await fetch('https://wetgoose-n8n.cloudfy.live/webhook/mfct-sync-calendar', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ acao: 'cancelar', agendamento_id: ag.id }),
        })
      } catch {}
    }
  }

  // Fecha esse dia+horário específico pra ninguém mais conseguir marcar nele (a Elen também respeita isso)
  await supabase
    .from('horario_cancelamentos_pontuais')
    .upsert({ horario_id, data, motivo: mensagem || 'Cancelado pelo estúdio' }, { onConflict: 'horario_id,data' })

  // Data formatada em pt-BR, indicando "hoje" quando for o caso (fuso São Paulo)
  const hojeSP = new Date().toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' }).slice(0, 10)
  const hojeISO = new Date(hojeSP).toISOString().slice(0, 10)
  const dataLabel = data === hojeISO ? 'hoje' : `dia ${new Date(data + 'T12:00:00').toLocaleDateString('pt-BR')}`

  const resultados: { telefone: string; ok: boolean; erro: string | null }[] = []

  for (const ag of lista) {
    const aluno = Array.isArray(ag.alunos) ? ag.alunos[0] : ag.alunos
    const horarioObj = Array.isArray(ag.horarios) ? ag.horarios[0] : ag.horarios
    const horarioTexto = horarioObj?.horario ? horarioObj.horario.slice(0, 5) : ''
    const telefone = aluno?.telefone
    if (!telefone) continue

    // Avisa a Eleniria que a próxima mensagem "fromMe" pra esse número é automática,
    // pra não pausar o bot por engano quando o aluno responder
    await supabase.from('mensagens_automaticas').insert({ telefone, origem: 'cancelar-aula' })

    const textoBase = mensagem ||
      `Passando pra avisar que a aula de ${dataLabel}${horarioTexto ? ` às ${horarioTexto}` : ''} foi cancelada. Desculpa o transtorno! Podemos remarcar pra outro horário ou outro dia — me responde aqui que já ajeito com você 🙏`

    try {
      const resp = await fetch(`${EVOLUTION_URL}/message/sendText/${EVOLUTION_INSTANCE}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: EVOLUTION_API_KEY,
        },
        body: JSON.stringify({
          number: telefone,
          text: `Oi ${aluno?.nome?.split(' ')[0] || ''}! ${textoBase}`,
        }),
      })
      let erro: string | null = null
      if (!resp.ok) {
        const corpo = await resp.text().catch(() => '')
        erro = `Evolution API respondeu ${resp.status}: ${corpo.slice(0, 300)}`
      }
      resultados.push({ telefone, ok: resp.ok, erro })
    } catch (e) {
      resultados.push({ telefone, ok: false, erro: e instanceof Error ? e.message : 'Falha desconhecida ao enviar WhatsApp' })
    }
  }

  return NextResponse.json({ ok: true, canceladas: lista.length, avisos: resultados })
}
