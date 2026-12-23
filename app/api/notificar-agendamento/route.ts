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

  const { telefone, nome, tipo, data, horario } = await req.json()
  if (!telefone || !tipo) return NextResponse.json({ error: 'telefone e tipo obrigatórios' }, { status: 400 })

  const supabase = createClient(SUPA_URL, SUPA_SERVICE_KEY)
  const primeiroNome = (nome || '').split(' ')[0] || ''
  const dataFmt = data ? new Date(data + 'T12:00:00').toLocaleDateString('pt-BR') : ''
  const horaFmt = horario || ''

  let msg = ''
  if (tipo === 'movido') {
    msg = `Oi ${primeiroNome}! Aqui é a Elen 🙏\n\nO Matheus mudou o horário da sua aula — agora ela fica marcada pra ${dataFmt} às ${horaFmt}. Qualquer dúvida é só chamar!`
  } else if (tipo === 'criado') {
    msg = `Oi ${primeiroNome}! Aqui é a Elen 🙏\n\nO Matheus marcou uma aula pra você: ${dataFmt} às ${horaFmt}. Te esperamos lá! 💪`
  } else {
    return NextResponse.json({ error: 'tipo inválido' }, { status: 400 })
  }

  await supabase.from('mensagens_automaticas').insert({ telefone, origem: `notificar-agendamento-${tipo}` })

  let whatsappEnviado = false
  let whatsappErro: string | null = null
  try {
    const resp = await fetch(`${EVO_URL}/message/sendText/${encodeURIComponent(process.env.EVO_INSTANCE || 'Cyberfit Nutrition')}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: EVO_KEY },
      body: JSON.stringify({ number: telefone, text: msg }),
    })
    whatsappEnviado = resp.ok
    if (!resp.ok) {
      const corpo = await resp.text().catch(() => '')
      whatsappErro = `Evolution API respondeu ${resp.status}: ${corpo.slice(0, 300)}`
    }
  } catch (e) {
    whatsappErro = e instanceof Error ? e.message : 'Falha desconhecida ao enviar WhatsApp'
  }

  // Registra no histórico da Elen pra ela ficar sabendo do aviso -- se o aluno
  // responder algo em seguida, ela precisa ter visto essa mensagem antes.
  if (whatsappEnviado) {
    await supabase.from('bot_historico_conversas').insert({ phone: telefone, message: msg, role: 'assistant' })
  }

  return NextResponse.json({ ok: true, whatsappEnviado, whatsappErro })
}
