import { NextRequest, NextResponse } from 'next/server'
import { normalizarTelefone } from '@/lib/phone'
import { clienteAdmin, avisarDono } from '@/lib/dono'

// Comprovante em PDF (30/12/2026, pedido do Matheus).
//
// Antes, se o aluno mandava o comprovante em PDF em vez de foto, a Elen não via nada: ela só
// enxergava imagem. Agora ela não precisa LER o PDF -- só repassar pro Matheus conferir, igual
// já faz com a foto do comprovante.
//
// Esta rota baixa o arquivo do WhatsApp, guarda, põe na mesma fila de autorização que a foto
// usa (comprovante_pendente_autorizacao) e manda o link pro Matheus. Quem confirma continua
// sendo ele, com o "pode liberar" de sempre. Nada é liberado sozinho.
export const dynamic = 'force-dynamic'

const EVO_URL = process.env.EVO_URL || ''
const EVO_KEY = process.env.EVO_KEY || ''
const EVO_INSTANCE = process.env.EVO_INSTANCE || 'Cyberfit Nutrition'
const MAX_BYTES = 20 * 1024 * 1024

export async function POST(req: NextRequest) {
  const sb = clienteAdmin()
  if (!sb) return NextResponse.json({ error: 'Supabase não configurado' }, { status: 500 })
  if (!EVO_URL || !EVO_KEY) return NextResponse.json({ tratado: false, erro: 'WhatsApp não configurado' })

  const b = (await req.json().catch(() => null)) as { telefone?: string; messageId?: string; nomeArquivo?: string } | null
  const tel = normalizarTelefone(String(b?.telefone || ''))
  const messageId = String(b?.messageId || '').trim()
  if (!tel || !messageId) return NextResponse.json({ error: 'telefone e messageId obrigatórios' }, { status: 400 })

  const nomeArquivo = String(b?.nomeArquivo || '').slice(0, 120)
  const { data: aluno } = await sb.from('alunos').select('id, nome').eq('telefone', tel).maybeSingle()

  // Não duplica: se já veio um documento desse mesmo aluno na última hora e ainda está na fila,
  // não cria outro pedido de autorização.
  if (aluno) {
    const umaHora = new Date(Date.now() - 3600 * 1000).toISOString()
    const { data: jaNaFila } = await sb
      .from('comprovante_pendente_autorizacao')
      .select('id')
      .eq('aluno_id', aluno.id)
      .eq('status', 'aguardando')
      .gte('created_at', umaHora)
      .limit(1)
    if (jaNaFila && jaNaFila.length) return NextResponse.json({ tratado: true, jaNaFila: true })
  }

  try {
    const r = await fetch(`${EVO_URL}/chat/getBase64FromMediaMessage/${encodeURIComponent(EVO_INSTANCE)}`, {
      method: 'POST',
      headers: { apikey: EVO_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: { key: { id: messageId } }, convertToMp4: false }),
      signal: AbortSignal.timeout(25000),
    })
    const j = (await r.json().catch(() => null)) as { base64?: string; mimetype?: string; data?: { base64?: string } } | null
    const base64 = j?.base64 || j?.data?.base64
    if (!base64) return NextResponse.json({ tratado: false, erro: 'não consegui baixar o arquivo' })

    const bytes = Buffer.from(base64, 'base64')
    if (!bytes.length || bytes.length > MAX_BYTES) return NextResponse.json({ tratado: false, erro: 'arquivo fora do tamanho' })

    const mimetype = String(j?.mimetype || 'application/pdf')
    const ext = mimetype.includes('pdf') ? 'pdf' : (nomeArquivo.split('.').pop() || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 5) || 'bin'
    const caminho = `comprovantes/${aluno ? aluno.id : 'desconhecido'}-${Date.now()}.${ext}`

    const up = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/aluno-fotos/${caminho}`, {
      method: 'PUT',
      headers: {
        apikey: process.env.SUPABASE_SERVICE_ROLE_KEY || '',
        Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY || ''}`,
        'Content-Type': mimetype,
      },
      body: new Uint8Array(bytes),
    })
    if (!up.ok) return NextResponse.json({ tratado: false, erro: 'não consegui guardar o arquivo' })
    const url = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/aluno-fotos/${caminho}`

    await sb.from('comprovante_pendente_autorizacao').insert({
      aluno_id: aluno ? aluno.id : null,
      aluno_nome: aluno ? aluno.nome : null,
      telefone_aluno: tel,
      foto_url: url,
      status: 'aguardando',
      tipo: 'mensalidade',
    })

    const quem = aluno?.nome || tel
    await avisarDono(
      sb,
      `📄 ${quem} mandou um comprovante em PDF${nomeArquivo ? ` (${nomeArquivo})` : ''}.\n\nAbre aqui: ${url}\n\nPosso confirmar o pagamento e liberar? Responde "sim" ou "não".`,
    )
    await sb.from('notificacoes').insert({
      tipo: 'comprovante_recebido',
      aluno_id: aluno ? aluno.id : null,
      aluno_nome: aluno ? aluno.nome : null,
      mensagem: `${quem} mandou comprovante em PDF, aguardando autorização.`,
    })

    const aviso = 'Recebi seu comprovante! Vou confirmar com o responsável do estúdio e te aviso assim que liberar. 🙏'
    try {
      await fetch(`${EVO_URL}/message/sendText/${encodeURIComponent(EVO_INSTANCE)}`, {
        method: 'POST',
        headers: { apikey: EVO_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ number: tel, text: aviso }),
      })
      await sb.from('bot_historico_conversas').insert({ phone: tel, role: 'assistant', message: aviso })
    } catch {}

    return NextResponse.json({ tratado: true, aluno: aluno?.nome || null })
  } catch {
    return NextResponse.json({ tratado: false, erro: 'erro ao processar o arquivo' })
  }
}
