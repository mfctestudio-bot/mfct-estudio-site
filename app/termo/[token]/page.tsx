'use client'
import { use, useEffect, useState } from 'react'

// Termo de autorização de mensagens (30/12/2026): a aluna lê e toca em "Li e aceito".
export default function TermoPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params)
  const [estado, setEstado] = useState<'carregando' | 'erro' | 'form' | 'pronto'>('carregando')
  const [nome, setNome] = useState('')
  const [titulo, setTitulo] = useState('')
  const [itens, setItens] = useState<string[]>([])
  const [enviando, setEnviando] = useState(false)
  const [aviso, setAviso] = useState('')

  useEffect(() => {
    fetch(`/api/termo/${token}`).then(async res => {
      const j = await res.json().catch(() => null)
      if (!res.ok || !j) { setEstado('erro'); return }
      setNome(j.nome || ''); setTitulo(j.titulo || ''); setItens(j.itens || [])
      setEstado(j.aceito ? 'pronto' : 'form')
    }).catch(() => setEstado('erro'))
  }, [token])

  async function aceitar() {
    setEnviando(true); setAviso('')
    const res = await fetch(`/api/termo/${token}`, { method: 'POST' })
    setEnviando(false)
    if (!res.ok) { setAviso('Não consegui salvar. Tenta de novo, por favor.'); return }
    setEstado('pronto'); window.scrollTo({ top: 0 })
  }

  const pagina: React.CSSProperties = { minHeight: '100vh', background: 'var(--bg)', color: 'var(--text)', padding: '24px 16px 64px' }
  const caixa: React.CSSProperties = { maxWidth: 620, margin: '0 auto' }

  if (estado === 'carregando') return <div style={pagina}><div style={caixa}>Carregando...</div></div>
  if (estado === 'erro') return (
    <div style={pagina}><div style={caixa}>
      <h1 style={{ fontSize: 22 }}>Link inválido</h1>
      <p style={{ color: 'var(--text2)' }}>Não encontrei esse termo. Pede o link de novo pra Elen no WhatsApp do estúdio.</p>
    </div></div>
  )
  if (estado === 'pronto') return (
    <div style={pagina}><div style={caixa}>
      <h1 style={{ fontSize: 24, marginBottom: 8 }}>Prontinho{nome ? `, ${nome}` : ''}! ✅</h1>
      <p style={{ color: 'var(--text2)', lineHeight: 1.5 }}>Seu aceite foi registrado. Obrigado! Pode voltar para o WhatsApp.</p>
    </div></div>
  )
  return (
    <div style={pagina}><div style={caixa}>
      <p style={{ fontSize: 12, letterSpacing: '0.12em', color: 'var(--text3)', margin: 0 }}>MFCT ESTÚDIO</p>
      <h1 style={{ fontSize: 26, margin: '6px 0 8px' }}>{titulo}</h1>
      <p style={{ color: 'var(--text2)', lineHeight: 1.5, marginBottom: 20 }}>{nome ? `Oi, ${nome}! ` : ''}Leia com calma e, se estiver de acordo, toque em “Li e aceito”.</p>
      <section style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 10, padding: '18px 16px', marginBottom: 20 }}>
        <ol style={{ margin: 0, paddingLeft: 20, lineHeight: 1.55, fontSize: 15 }}>
          {itens.map((t, i) => <li key={i} style={{ marginBottom: 12 }}>{t}</li>)}
        </ol>
      </section>
      {aviso && <p style={{ color: 'var(--danger)', marginBottom: 12 }}>{aviso}</p>}
      <button className="btn btn-primary" disabled={enviando} onClick={aceitar} style={{ width: '100%', padding: '14px 18px', fontSize: 16 }}>
        {enviando ? 'Salvando...' : 'Li e aceito'}
      </button>
    </div></div>
  )
}
