import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { requireAdmin } from '@/lib/api-auth'

const SUPA_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://tgpestsfhjrdahtzwodk.supabase.co'
const SUPA_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || ''

// Correcao (23/09/2026): apontava pro Cloudfy antigo (ribbitingshoebill), abandonado --
// essa mensagem vinha falhando silenciosamente desde a migracao. Agora usa as mesmas
// variaveis de ambiente (EVO_URL/EVO_KEY) ja configuradas certinho no Vercel.
const EVO_URL = process.env.EVO_URL || ''
const EVO_KEY = process.env.EVO_KEY || ''

export async function POST(req: NextRequest) {
  const authError = requireAdmin(req)
  if (authError) return authError

  const { agendamento_id } = await req.json()
  if (!agendamento_id) return NextResponse.json({ error: 'agendamento_id required' }, { status: 400 })

  const supabase = createClient(SUPA_URL, SUPA_SERVICE_KEY)

  const { data: agendamento } = await supabase
    .from('agendamentos')
    .select('id, data, alunos(nome, telefone), horarios(horario)')
    .eq('id', agendamento_id)
    .single()

  if (!agendamento) return NextResponse.json({ error: 'não encontrado' }, { status: 404 })

  await supabase.from('agendamentos').update({ status: 'cancelado', cancelado_por: 'estudio' }).eq('id', agendamento_id)

  // Cancela o evento no Google Calendar
  try {
    await fetch('https://wetgoose-n8n.cloudfy.live/webhook/mfct-sync-calendar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ acao: 'cancelar', agendamento_id }),
    })
  } catch {}

  // Avisa o aluno
  type AlunoInfo = { nome: string; telefone: string }
  type HorarioInfo = { horario: string }
  const aluno = (Array.isArray(agendamento.alunos) ? agendamento.alunos[0] : agendamento.alunos) as AlunoInfo | null
  const horarioObj = (Array.isArray(agendamento.horarios) ? agendamento.horarios[0] : agendamento.horarios) as HorarioInfo | null

  let whatsappEnviado = false
  let whatsappErro: string | null = null

  if (aluno?.telefone) {
    const dataFmt = new Date(agendamento.data + 'T12:00:00').toLocaleDateString('pt-BR')
    const horaFmt = horarioObj?.horario?.slice(0, 5) || ''
    const msg = `Oi ${aluno.nome?.split(' ')[0] || ''}! Aqui é a Elen 🙏\n\nSua aula de ${dataFmt} às ${horaFmt} foi cancelada pelo Matheus. Se quiser remarcar pra outro dia, é só me chamar!`

    await supabase.from('mensagens_automaticas').insert({ telefone: aluno.telefone, origem: 'cancelar-agendamento-individual' })

    try {
      const resp = await fetch(`${EVO_URL}/message/sendText/${encodeURIComponent(process.env.EVO_INSTANCE || 'Cyberfit Nutrition')}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: EVO_KEY },
        body: JSON.stringify({ number: aluno.telefone, text: msg }),
      })
      whatsappEnviado = resp.ok
      if (!resp.ok) {
        const corpo = await resp.text().catch(() => '')
        whatsappErro = `Evolution API respondeu ${resp.status}: ${corpo.slice(0, 300)}`
      }
    } catch (e) {
      whatsappErro = e instanceof Error ? e.message : 'Falha desconhecida ao enviar WhatsApp'
    }
  } else {
    whatsappErro = 'Aluno sem telefone cadastrado'
  }

  return NextResponse.json({ ok: true, whatsappEnviado, whatsappErro })
}
