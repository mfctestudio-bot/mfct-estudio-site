import { NextRequest, NextResponse } from 'next/server'
import { normalizarTelefone } from '@/lib/phone'
import { clienteAdmin } from '@/lib/dono'

// Foto de perfil pedida pela Elen (30/12/2026, pedido do Matheus).
//
// Quando a Elen pede a foto no cadastro, o aluno fica marcado com aguardando_imagem='foto'.
// Aí a PRÓXIMA imagem que ele mandar é a foto do perfil, e não comprovante de pagamento --
// era isso que confundia antes, porque toda imagem virava comprovante.
//
// Esta rota faz o trabalho pesado (baixar do WhatsApp e guardar), pra isso não precisar de
// chave nenhuma dentro do n8n. Se o aluno não estiver esperando mandar foto, ela não faz nada
// e devolve tratado:false -- aí o fluxo segue pro caminho normal do comprovante.
export const dynamic = 'force-dynamic'

const EVO_URL = process.env.EVO_URL || ''
const EVO_KEY = process.env.EVO_KEY || ''
const EVO_INSTANCE = process.env.EVO_INSTANCE || 'Cyberfit Nutrition'
const VALIDADE_HORAS = 24

export async function POST(req: NextRequest) {
  const sb = clienteAdmin()
  if (!sb) return NextResponse.json({ error: 'Supabase não configurado' }, { status: 500 })

  const b = (await req.json().catch(() => null)) as { telefone?: string; messageId?: string } | null
  const tel = normalizarTelefone(String(b?.telefone || ''))
  const messageId = String(b?.messageId || '').trim()
  if (!tel || !messageId) return NextResponse.json({ error: 'telefone e messageId obrigatórios' }, { status: 400 })

  const { data: aluno } = await sb
    .from('alunos')
    .select('id, nome, aguardando_imagem, aguardando_imagem_em')
    .eq('telefone', tel)
    .maybeSingle()
  if (!aluno) return NextResponse.json({ tratado: false })

  // Só trata como foto se a Elen tiver pedido, e o pedido for recente.
  const pedidoEm = aluno.aguardando_imagem_em ? new Date(aluno.aguardando_imagem_em).getTime() : 0
  const recente = pedidoEm && Date.now() - pedidoEm < VALIDADE_HORAS * 3600 * 1000
  if (aluno.aguardando_imagem !== 'foto' || !recente) return NextResponse.json({ tratado: false })

  if (!EVO_URL || !EVO_KEY) return NextResponse.json({ tratado: false, erro: 'WhatsApp não configurado' })

  try {
    const r = await fetch(`${EVO_URL}/chat/getBase64FromMediaMessage/${encodeURIComponent(EVO_INSTANCE)}`, {
      method: 'POST',
      headers: { apikey: EVO_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: { key: { id: messageId } }, convertToMp4: false }),
      signal: AbortSignal.timeout(20000),
    })
    const j = (await r.json().catch(() => null)) as { base64?: string; mimetype?: string; data?: { base64?: string } } | null
    const base64 = j?.base64 || j?.data?.base64
    if (!base64) return NextResponse.json({ tratado: false, erro: 'não consegui baixar a imagem' })

    const mimetype = j?.mimetype && String(j.mimetype).startsWith('image/') ? String(j.mimetype) : 'image/jpeg'
    const ext = mimetype.includes('png') ? 'png' : mimetype.includes('webp') ? 'webp' : 'jpg'
    const caminho = `perfis/${aluno.id}-${Date.now()}.${ext}`
    const bytes = Buffer.from(base64, 'base64')
    if (!bytes.length || bytes.length > 8 * 1024 * 1024) return NextResponse.json({ tratado: false, erro: 'imagem fora do tamanho' })

    const up = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/aluno-fotos/${caminho}`, {
      method: 'PUT',
      headers: {
        apikey: process.env.SUPABASE_SERVICE_ROLE_KEY || '',
        Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY || ''}`,
        'Content-Type': mimetype,
      },
      body: new Uint8Array(bytes),
    })
    if (!up.ok) return NextResponse.json({ tratado: false, erro: 'não consegui guardar a imagem' })

    const fotoUrl = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/aluno-fotos/${caminho}`
    await sb
      .from('alunos')
      .update({ foto_url: fotoUrl, aguardando_imagem: null, aguardando_imagem_em: null })
      .eq('id', aluno.id)
    await sb.from('notificacoes').insert({
      tipo: 'foto_perfil',
      aluno_id: aluno.id,
      aluno_nome: aluno.nome,
      mensagem: `${aluno.nome} mandou a foto de perfil pela Elen.`,
    })

    const primeiro = (aluno.nome || '').split(' ')[0]
    const aviso = `Recebi sua foto, obrigada${primeiro ? `, ${primeiro}` : ''}! Já guardei no seu cadastro 📸`
    try {
      await fetch(`${EVO_URL}/message/sendText/${encodeURIComponent(EVO_INSTANCE)}`, {
        method: 'POST',
        headers: { apikey: EVO_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ number: tel, text: aviso }),
      })
      await sb.from('bot_historico_conversas').insert({ phone: tel, role: 'assistant', message: aviso })
    } catch {}

    return NextResponse.json({ tratado: true, aluno: aluno.nome })
  } catch {
    return NextResponse.json({ tratado: false, erro: 'erro ao processar a imagem' })
  }
}
