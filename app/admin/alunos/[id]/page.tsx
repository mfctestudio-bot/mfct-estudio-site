'use client'
import { useEffect, useState } from 'react'
import { useRouter, useParams } from 'next/navigation'
import Link from 'next/link'
import { supabase } from '@/lib/supabaseAdmin'
import { Aluno, Plano } from '@/lib/supabase'
import { waLink } from '@/lib/whatsapp'
import { normalizarTelefone } from '@/lib/phone'
import { periodoAtualHoje, periodoFuturoHoje } from '@/lib/periodos'
import { hojeSP } from '@/lib/hoje'

// A gestão de plano (ativar, renovar, pausar, cancelar, trocar, histórico de
// mensalidades) mora só em /admin/mensalidades/[id] — aqui é só o resumo.

const STATUS_OPTIONS = [
  { value: 'lead', label: 'Lead (novo)' },
  { value: 'experimental_oferecida', label: 'Experimental oferecida' },
  { value: 'experimental_agendada', label: 'Experimental agendada' },
  { value: 'experimental_realizada', label: 'Experimental realizada' },
  { value: 'faltou_experimental', label: 'Faltou experimental' },
  { value: 'em_negociacao', label: 'Em negociação' },
  { value: 'perdido', label: 'Perdido' },
  { value: 'ativo', label: 'Ativo' },
  { value: 'pausado', label: 'Pausado' },
  { value: 'vencido', label: 'Vencido' },
  { value: 'cancelado', label: 'Cancelado' },
]

export default function AlunoPage() {
  const params = useParams()
  const router = useRouter()
  const id = params.id as string

  const [aluno, setAluno] = useState<Aluno | null>(null)
  const [planos, setPlanos] = useState<Plano[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [toast, setToast] = useState('')
  const [verificado, setVerificado] = useState(false)
  const [observacoes, setObservacoes] = useState<{ texto: string; criado_em: string }[]>([])
  const [novaObs, setNovaObs] = useState('')
  const [salvandoObs, setSalvandoObs] = useState(false)
  const [msgTexto, setMsgTexto] = useState('')
  const [periodoAtual, setPeriodoAtual] = useState<{ data_inicio: string; data_fim: string; status: string } | null>(null)
  const [periodoFuturo, setPeriodoFuturo] = useState<{ data_inicio: string; data_fim: string; status: string } | null>(null)

  useEffect(() => {
    async function load() {
      const [{ data: alunoData }, { data: planosData }, { data: periodosData }] = await Promise.all([
        supabase.from('alunos').select('*').eq('id', id).single(),
        supabase.from('planos').select('*').order('valor'),
        supabase.from('planos_periodos').select('data_inicio, data_fim, status').eq('aluno_id', id).order('data_fim', { ascending: false }),
      ])
      setAluno(alunoData)
      // Selo "Verificado": aceitou o termo de autorização de mensagens.
      const { data: aceite } = await supabase.from('termos_aceites').select('aceito_em').eq('aluno_id', id).limit(1)
      setVerificado(!!(aceite && aceite.length))
      // Relatório de progresso: anotações que o Matheus ditou pra Elen ou escreveu aqui.
      const { data: obs } = await supabase.from('observacoes_alunos').select('texto, criado_em').eq('aluno_id', id).order('criado_em', { ascending: false }).limit(20)
      setObservacoes(obs || [])
      setPlanos(planosData || [])
      setPeriodoAtual(periodoAtualHoje(periodosData || []) || (periodosData || []).find(p => p.data_fim < hojeSP()) || null)
      setPeriodoFuturo(periodoFuturoHoje(periodosData || []))
      setLoading(false)
    }
    load()
  }, [id])

  async function salvarObservacao() {
    const texto = novaObs.trim()
    if (!texto) return
    setSalvandoObs(true)
    const { error } = await supabase.from('observacoes_alunos').insert({ aluno_id: id, texto, origem: 'matheus' })
    setSalvandoObs(false)
    if (error) { setToast('Não consegui salvar a anotação'); return }
    setNovaObs('')
    const { data: obs } = await supabase.from('observacoes_alunos').select('texto, criado_em').eq('aluno_id', id).order('criado_em', { ascending: false }).limit(20)
    setObservacoes(obs || [])
    setToast('Anotação salva')
  }

  function update<K extends keyof Aluno>(field: K, value: Aluno[K]) {
    setAluno(prev => prev ? { ...prev, [field]: value } : prev)
  }

  async function salvar() {
    if (!aluno) return
    const telNormalizado = normalizarTelefone(aluno.telefone || '')

    if (telNormalizado.length >= 12) {
      const { data: duplicata } = await supabase
        .from('alunos').select('id, nome').eq('telefone', telNormalizado).neq('id', id).limit(1)
      if (duplicata && duplicata.length > 0) {
        const seguir = confirm(`Já existe outro aluno com esse telefone: ${duplicata[0].nome}.\n\nTem certeza que quer salvar mesmo assim? (pode ser duplicidade — considere unificar os cadastros em vez disso)`)
        if (!seguir) return
      }
    }

    setSaving(true)
    const resposta = await fetch('/api/admin-alunos', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id,
        nome: aluno.nome,
        cpf: aluno.cpf,
        telefone: telNormalizado || null,
        dataNascimento: aluno.data_nascimento,
        observacoes: aluno.observacoes,
      }),
    })
    setSaving(false)
    if (resposta.ok) {
      setToast('Alterações salvas')
      setTimeout(() => setToast(''), 2500)
    } else {
      // Correcao (23/09/2026): quando o PATCH falhava (ex.: erro de banco, campo
      // invalido), a tela nao avisava nada -- so parava de "Salvando..." e ficava
      // do jeito que estava, sem erro nem confirmacao. Parecia que tinha travado
      // ou que simplesmente nao tinha ido. Agora mostra o erro de verdade.
      const erro = await resposta.json().catch(() => null)
      alert(erro?.error || 'Não foi possível salvar as alterações. Tente de novo.')
    }
  }

  async function excluir() {
    if (!confirm('Excluir este aluno? Essa ação não pode ser desfeita.')) return
    // Antes não conferia o erro: se o banco recusasse (ex.: aluno com pagamentos/aulas ligados),
    // a tela voltava pra lista como se tivesse apagado. (22/10/2026)
    const { error } = await supabase.from('alunos').delete().eq('id', id)
    if (error) { alert('Não consegui excluir: ' + error.message + '\n\nSe o aluno tem histórico, prefira cancelar o plano em vez de excluir.'); return }
    router.push('/admin/alunos')
  }

  if (loading) return <p className="vazio">Carregando...</p>
  if (!aluno) return <p style={{ color: 'var(--text2)' }}>Aluno não encontrado.</p>

  return (
    <div>
      <Link href="/admin/alunos" className="page-back">← Matrículas</Link>
      <div style={{ display: 'flex', alignItems: 'center', gap: 16, margin: '8px 0 20px' }}>
        <div style={{ position: 'relative', flexShrink: 0 }}>
          {aluno.foto_url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={aluno.foto_url} alt={aluno.nome} style={{ width: 80, height: 80, borderRadius: 10, objectFit: 'cover', border: '2px solid var(--border)' }} />
          ) : (
            <div style={{
              width: 80, height: 80, borderRadius: 10, background: 'var(--card)', border: '2px solid var(--border)',
              display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 28, fontWeight: 700, color: 'var(--text2)',
            }}>
              {aluno.nome.charAt(0).toUpperCase()}
            </div>
          )}
          <label style={{
            position: 'absolute', bottom: 0, right: 0, background: 'var(--accent)', border: 'none',
            borderRadius: 10, width: 26, height: 26, display: 'flex', alignItems: 'center', justifyContent: 'center',
            cursor: 'pointer', fontSize: 13,
          }} title="Trocar foto">
            📷
            <input type="file" accept="image/*" style={{ display: 'none' }} onChange={async e => {
              const file = e.target.files?.[0]
              if (!file) return
              const ext = file.name.split('.').pop()
              const path = `${aluno.id}-${Date.now()}.${ext}`
              const { error } = await supabase.storage.from('aluno-fotos').upload(path, file, { upsert: true })
              if (!error) {
                const publicUrl = `https://tgpestsfhjrdahtzwodk.supabase.co/storage/v1/object/public/aluno-fotos/${path}`
                await supabase.from('alunos').update({ foto_url: publicUrl }).eq('id', aluno.id)
                update('foto_url', publicUrl)
                setToast('Foto atualizada!')
                setTimeout(() => setToast(''), 2500)
              }
            }} />
          </label>
        </div>
        <div>
          <h1 className="page-title">{aluno.nome}</h1>
          {verificado && <div style={{ fontSize: 12, color: '#3fb950', marginTop: 4 }}>✔ Verificado · aceitou o termo de mensagens</div>}
          <div style={{ fontSize: 13, color: 'var(--text2)', marginTop: 4 }}>{aluno.telefone}</div>
        </div>
      </div>

      <Secao titulo="Dados pessoais" grade>
        <Campo label="Nome">
          <input className="campo" value={aluno.nome} onChange={e => update('nome', e.target.value)} />
        </Campo>
        <Campo label="CPF">
          <input className="campo" value={aluno.cpf || ''} onChange={e => update('cpf', e.target.value)} />
        </Campo>
        <Campo label="Telefone">
          <input className="campo" value={aluno.telefone || ''} onChange={e => update('telefone', e.target.value)} placeholder="(21) 9XXXX-XXXX" />
        </Campo>
        <Campo label="Data de nascimento">
          <input className="campo" type="date" value={aluno.data_nascimento || ''} onChange={e => update('data_nascimento', e.target.value)} />
        </Campo>
      </Secao>

      <Secao titulo="Outras informações">
        <Campo label="Observações">
          <textarea className="campo" value={aluno.observacoes || ''} onChange={e => update('observacoes', e.target.value)} style={{ minHeight: 70, resize: 'vertical' }} />
        </Campo>
      </Secao>

      {aluno.telefone && (
        <Secao titulo="Mensagem via Eleniria (WhatsApp)">
          <Campo label="Mensagem">
            <textarea className="campo"
              value={msgTexto}
              onChange={e => setMsgTexto(e.target.value)}
              placeholder={`Olá ${aluno.nome.split(' ')[0]}, ...`}
              style={{ minHeight: 70, resize: 'vertical' }}
            />
          </Campo>
          <a
            href={waLink(msgTexto || `Olá ${aluno.nome.split(' ')[0]}!`).replace(/5521979582450/, (aluno.telefone || '').replace(/\D/g, ''))}
            target="_blank" rel="noopener noreferrer"
            style={{ ...btnStyle, display: 'inline-block', textAlign: 'center', textDecoration: 'none', background: 'var(--whatsapp)', color: '#fff' }}
          >
            Enviar no WhatsApp
          </a>
        </Secao>
      )}

      <div style={{ marginBottom: 16 }}>
        <button onClick={() => router.push(`/admin/contratos/${id}`)} className="btn btn-ghost btn-sm">📄 Gerar contrato + termo</button>
        <button onClick={() => router.push(`/admin/anamneses/${id}`)} className="btn btn-ghost btn-sm">📋 Anamnese</button>
      </div>

      <div style={{ marginBottom: 20 }}>
        <div style={{ fontSize: 11, color: 'var(--accent)', fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', marginBottom: 10 }}>Relatório de progresso</div>
        <div className="card" style={{ padding: 16 }}>
          <div style={{ fontSize: 12, color: 'var(--text2)', marginBottom: 10 }}>
            O que você conta pra Elen sobre esse aluno fica aqui, com data. Ela usa esse histórico pra puxar conversa sobre evolução.
          </div>
          <textarea
            className="campo"
            rows={2}
            placeholder="Ex.: voltou a treinar 3x por semana, reclamou de sono ruim"
            value={novaObs}
            onChange={e => setNovaObs(e.target.value)}
            style={{ resize: 'vertical', marginBottom: 8 }}
          />
          <button onClick={salvarObservacao} disabled={salvandoObs || !novaObs.trim()} className="btn btn-ghost btn-sm">
            {salvandoObs ? 'Salvando...' : 'Anotar'}
          </button>
          {observacoes.length > 0 && (
            <div style={{ marginTop: 14, borderTop: '1px solid var(--border)', paddingTop: 12 }}>
              {observacoes.map((o, i) => (
                <div key={i} style={{ marginBottom: 10 }}>
                  <div style={{ fontSize: 11, color: 'var(--text3)' }}>
                    {new Date(o.criado_em).toLocaleDateString('pt-BR')}
                  </div>
                  <div style={{ fontSize: 14, lineHeight: 1.4 }}>{o.texto}</div>
                </div>
              ))}
            </div>
          )}
          {observacoes.length === 0 && (
            <div style={{ marginTop: 12, fontSize: 13, color: 'var(--text3)' }}>Nenhuma anotação ainda.</div>
          )}
        </div>
      </div>

      <div style={{ marginBottom: 20 }}>
        <div style={{ fontSize: 11, color: 'var(--accent)', fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', marginBottom: 10 }}>Plano atual</div>
        <div
          onClick={() => router.push(`/admin/mensalidades/${id}`)}
          className="card card-hover"
          style={{ padding: '16px', cursor: 'pointer' }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
            <div>
              <div style={{ fontWeight: 700, fontSize: 15 }}>
                {planos.find(p => p.id === aluno.plano_id)?.nome || 'Sem plano definido'}
              </div>
              <div style={{ fontSize: 12, color: 'var(--text2)', marginTop: 4 }}>
                {periodoAtual
                  ? `${periodoAtual.status === 'vencido' ? 'Venceu' : 'Vale'} de ${new Date(periodoAtual.data_inicio + 'T00:00:00').toLocaleDateString('pt-BR')} até ${new Date(periodoAtual.data_fim + 'T00:00:00').toLocaleDateString('pt-BR')}`
                  : 'Nenhum período registrado ainda'}
                {periodoFuturo && ` · Renovado até ${new Date(periodoFuturo.data_fim + 'T00:00:00').toLocaleDateString('pt-BR')}`}
              </div>
            </div>
            <span style={{
              fontSize: 11, fontWeight: 700, padding: '4px 10px', borderRadius: 4,
              color: aluno.status_plano === 'ativo' ? '#3fb950' : aluno.status_plano === 'pausado' ? '#5b9bd5' : 'var(--danger)',
              background: aluno.status_plano === 'ativo' ? '#3fb95015' : aluno.status_plano === 'pausado' ? '#5b9bd515' : 'var(--danger)15',
            }}>
              {STATUS_OPTIONS.find(s => s.value === aluno.status_plano)?.label || aluno.status_plano}
            </span>
          </div>

          <div style={{ marginTop: 14, fontSize: 12, color: '#5b9bd5' }}>
            Ativar, renovar, pausar, cancelar e ver histórico de mensalidades →
          </div>
        </div>
      </div>

      <div style={{ display: 'flex', gap: 10, marginTop: 8 }}>
        <button onClick={salvar} disabled={saving} className="btn btn-primary">
          {saving ? 'Salvando...' : 'Salvar alterações'}
        </button>
        <button onClick={excluir} className="btn btn-neutral">
          Excluir aluno
        </button>
      </div>

      {toast && (
        <div style={{
          position: 'fixed', bottom: 24, left: '50%', transform: 'translateX(-50%)',
          background: 'var(--card)', border: '1px solid #3fb950', borderRadius: 6,
          padding: '10px 20px', fontSize: 13, color: '#3fb950',
        }}>
          {toast}
        </div>
      )}

    </div>
  )
}

function Secao({ titulo, children, grade }: { titulo: string; children: React.ReactNode; grade?: boolean }) {
  return (
    <div className="card bloco" style={{ marginBottom: 16 }}>
      <div className="secao-titulo">{titulo}</div>
      {grade ? <div className="form-grade">{children}</div> : children}
    </div>
  )
}

function Campo({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{ marginBottom: 12 }}>
      <label className="rotulo">{label}</label>
      {children}
    </div>
  )
}


const btnStyle: React.CSSProperties = {
  border: 'none', borderRadius: 6, padding: '11px 18px', fontSize: 13, fontWeight: 700,
  cursor: 'pointer', fontFamily: 'inherit',
}
