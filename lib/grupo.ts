import { SupabaseClient } from '@supabase/supabase-js'

// Postagem de aniversário no grupo do WhatsApp (30/12/2026, pedido do Matheus).
// Grupo: "MFCT Estúdio". A Elen posta a foto do cadastro do aniversariante, marcando ele,
// com a mensagem de parabéns. Quem não tem foto entra só com o nome escrito.
//
// O identificador interno do grupo (o "jid") é descoberto uma vez pelo nome e fica guardado
// em configuracoes.grupo_aniversarios_jid, pra não procurar toda vez.

const EVO_URL = process.env.EVO_URL || ''
const EVO_KEY = process.env.EVO_KEY || ''
const EVO_INSTANCE = process.env.EVO_INSTANCE || 'Cyberfit Nutrition'
const NOME_GRUPO_PADRAO = 'MFCT Estúdio'
const CHAVE_JID = 'grupo_aniversarios_jid'
const CHAVE_NOME = 'grupo_aniversarios_nome'

const semAcento = (t: string) =>
  String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim()

async function evo(caminho: string, init?: RequestInit) {
  return fetch(`${EVO_URL}${caminho}`, {
    ...init,
    headers: { apikey: EVO_KEY, 'Content-Type': 'application/json', ...(init?.headers || {}) },
    signal: AbortSignal.timeout(20000),
  })
}

/** Acha o grupo pelo nome e guarda o jid. Devolve null se não achar. */
export async function jidDoGrupo(sb: SupabaseClient): Promise<string | null> {
  if (!EVO_URL || !EVO_KEY) return null

  const { data: salvo } = await sb.from('configuracoes').select('valor').eq('chave', CHAVE_JID).maybeSingle()
  if (salvo?.valor) return salvo.valor

  const { data: nomeCfg } = await sb.from('configuracoes').select('valor').eq('chave', CHAVE_NOME).maybeSingle()
  const alvo = semAcento(nomeCfg?.valor || NOME_GRUPO_PADRAO)

  try {
    const r = await evo(`/group/fetchAllGroups/${encodeURIComponent(EVO_INSTANCE)}?getParticipants=false`)
    if (!r.ok) return null
    const corpo = (await r.json().catch(() => null)) as unknown
    const lista = Array.isArray(corpo) ? corpo : Array.isArray((corpo as { groups?: unknown })?.groups) ? (corpo as { groups: unknown[] }).groups : []
    const achado = (lista as { id?: string; subject?: string }[]).find(g => semAcento(g?.subject || '') === alvo)
    if (!achado?.id) return null
    await sb.from('configuracoes').upsert({ chave: CHAVE_JID, valor: achado.id, atualizado_em: new Date().toISOString() }, { onConflict: 'chave' })
    return achado.id
  } catch {
    return null
  }
}

export type Aniversariante = { nome: string; telefone: string | null; foto_url: string | null }

/**
 * Posta o parabéns no grupo. Com foto, manda a foto marcando o aluno; sem foto, só o texto.
 * Devolve o que aconteceu, pra quem chamou avisar o Matheus.
 */
export async function postarAniversarioNoGrupo(sb: SupabaseClient, aluno: Aniversariante): Promise<{ ok: boolean; motivo?: string; comFoto?: boolean }> {
  const jid = await jidDoGrupo(sb)
  if (!jid) return { ok: false, motivo: 'não achei o grupo pelo nome' }

  const primeiro = (aluno.nome || '').split(' ')[0]
  const texto = `Hoje é aniversário do nosso querido aluno ${aluno.nome} 🎂🎉\n\nVamos dar os parabéns pra ${primeiro}!`
  // A marcação só funciona se o aluno estiver no grupo; se não estiver, o nome fica escrito do mesmo jeito.
  const mencionado = aluno.telefone ? [`${aluno.telefone}@s.whatsapp.net`] : []
  const temFoto = !!(aluno.foto_url && String(aluno.foto_url).trim())

  try {
    const r = temFoto
      ? await evo(`/message/sendMedia/${encodeURIComponent(EVO_INSTANCE)}`, {
          method: 'POST',
          body: JSON.stringify({ number: jid, mediatype: 'image', media: aluno.foto_url, caption: texto, mentioned: mencionado }),
        })
      : await evo(`/message/sendText/${encodeURIComponent(EVO_INSTANCE)}`, {
          method: 'POST',
          body: JSON.stringify({ number: jid, text: texto, mentioned: mencionado }),
        })
    if (!r.ok) return { ok: false, motivo: `o WhatsApp recusou (${r.status})`, comFoto: temFoto }
    return { ok: true, comFoto: temFoto }
  } catch {
    return { ok: false, motivo: 'erro ao falar com o WhatsApp', comFoto: temFoto }
  }
}
