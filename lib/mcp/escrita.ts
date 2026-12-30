import { createClient, SupabaseClient } from '@supabase/supabase-js'
import { ativarPlano, confirmarPagamentoPendente, continuarPlano, criarMensalidadePendente, liberarAgendaDoAluno } from '@/lib/planos'
import { normalizarTelefone } from '@/lib/phone'
import { hojeSP } from '@/lib/hoje'

// Ferramentas de ESCRITA do MCP do estúdio (Fases 2 e 3, veja docs/MCP.md).
// Só aparecem e só funcionam com a senha MCP_TOKEN_ESCRITA.
// Regras do Matheus que valem aqui:
//  - Nada é apagado e nada é estornado pelo MCP (isso fica no painel, com ele).
//  - Nada é enviado pro aluno pelo MCP. Toda mensagem nasce PAUSADA e só sai quando ele
//    clica em "Liberar envio" no painel, uma por vez, com minutos de intervalo.
//  - Tudo que o MCP muda vira uma notificação no sininho do painel.

export type Args = Record<string, unknown>
export type Ferramenta = {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  run: (a: Args) => Promise<unknown>
}

const SUPA_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || ''
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || ''
// Mesmo webhook que o painel usa ao cancelar uma aula (sincroniza o Google Agenda).
const WEBHOOK_AGENDA = 'https://wetgoose-n8n.cloudfy.live/webhook/mfct-sync-calendar'

function db(): SupabaseClient {
  return createClient(SUPA_URL, SERVICE_KEY, { auth: { persistSession: false } })
}

function texto(v: unknown, campo: string, obrigatorio = true): string {
  const s = typeof v === 'string' ? v.trim() : ''
  if (obrigatorio && !s) throw new Error(`${campo} é obrigatório`)
  return s
}

function numero(v: unknown, campo: string): number {
  const n = Number(v)
  if (!Number.isFinite(n) || n < 0) throw new Error(`${campo} precisa ser um número válido`)
  return n
}

function dataIso(v: unknown, campo: string): string {
  const s = texto(v, campo)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new Error(`${campo} precisa estar no formato AAAA-MM-DD`)
  return s
}

function primeiroNome(nome: string | null | undefined) {
  return nome ? nome.split(' ')[0] : ''
}

async function aluno(c: SupabaseClient, id: string) {
  const { data, error } = await c.from('alunos').select('id, nome, telefone, status_plano').eq('id', id).single()
  if (error || !data) throw new Error('aluno não encontrado')
  return data as { id: string; nome: string; telefone: string | null; status_plano: string }
}

// Registro no sininho do painel.
async function registrar(c: SupabaseClient, mensagem: string, alunoId?: string | null, alunoNome?: string | null) {
  await c.from('notificacoes').insert({ tipo: 'mcp', aluno_id: alunoId || null, aluno_nome: alunoNome || null, mensagem: `MCP: ${mensagem}` })
}

// Deixa uma mensagem PAUSADA na fila do painel. Só sai quando o Matheus liberar.
async function mensagemPausada(c: SupabaseClient, a: { id: string; nome: string; telefone: string | null }, msg: string, enviarEm?: string) {
  if (!a.telefone) return null
  const { data, error } = await c
    .from('mensagens_agendadas')
    .insert({ aluno_id: a.id, nome: a.nome, telefone: a.telefone, mensagem: msg, enviar_em: enviarEm || new Date().toISOString(), status: 'pausada' })
    .select('id')
    .single()
  if (error) throw new Error(error.message)
  return data?.id as string
}

const STATUS_CADASTRO = ['lead', 'experimental_oferecida', 'experimental_agendada', 'experimental_realizada', 'em_negociacao', 'experimental']

export const FERRAMENTAS_ESCRITA: Ferramenta[] = [
  // ---------- Mensagens ----------
  {
    name: 'agendar_mensagem',
    description:
      'Cria uma mensagem de WhatsApp pra um aluno na fila do painel. Ela nasce PAUSADA: só sai quando o Matheus clicar em "Liberar envio" no painel (uma por vez, com minutos de intervalo). Use {nome} pra o primeiro nome do aluno.',
    inputSchema: {
      type: 'object',
      required: ['aluno_id', 'mensagem'],
      properties: {
        aluno_id: { type: 'string' },
        mensagem: { type: 'string' },
        enviar_em: { type: 'string', description: 'data e hora desejadas (ISO). O painel reorganiza o horário ao liberar.' },
      },
    },
    run: async (a) => {
      const c = db()
      const al = await aluno(c, texto(a.aluno_id, 'aluno_id'))
      if (!al.telefone) throw new Error('esse aluno não tem telefone cadastrado')
      const msg = texto(a.mensagem, 'mensagem').replace(/\{nome\}/gi, primeiroNome(al.nome))
      let enviarEm: string | undefined
      if (typeof a.enviar_em === 'string' && a.enviar_em) {
        const d = new Date(a.enviar_em)
        if (Number.isNaN(d.getTime())) throw new Error('enviar_em inválido')
        enviarEm = d.toISOString()
      }
      const id = await mensagemPausada(c, al, msg, enviarEm)
      await registrar(c, `mensagem pausada criada pra ${al.nome}`, al.id, al.nome)
      return { ok: true, mensagem_id: id, status: 'pausada', aviso: 'Só sai quando o Matheus clicar em Liberar envio no painel.' }
    },
  },
  {
    name: 'editar_mensagem',
    description: 'Muda o texto ou o horário de uma mensagem pendente ou pausada. Depois de editada, ela volta pra PAUSADA e precisa ser liberada de novo no painel.',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: { id: { type: 'string' }, mensagem: { type: 'string' }, enviar_em: { type: 'string' } },
    },
    run: async (a) => {
      const c = db()
      const mudancas: Record<string, unknown> = { status: 'pausada' }
      if (typeof a.mensagem === 'string' && a.mensagem.trim()) mudancas.mensagem = a.mensagem.trim()
      if (typeof a.enviar_em === 'string' && a.enviar_em) {
        const d = new Date(a.enviar_em)
        if (Number.isNaN(d.getTime())) throw new Error('enviar_em inválido')
        mudancas.enviar_em = d.toISOString()
      }
      const { data, error } = await c.from('mensagens_agendadas').update(mudancas).eq('id', texto(a.id, 'id')).in('status', ['pendente', 'pausada']).select('id, nome')
      if (error) throw new Error(error.message)
      if (!data?.length) throw new Error('mensagem não encontrada ou já enviada/cancelada')
      await registrar(c, `mensagem pra ${data[0].nome} editada (ficou pausada)`)
      return { ok: true, status: 'pausada' }
    },
  },
  {
    name: 'pausar_mensagem',
    description: 'Pausa uma mensagem pendente, pra ela não sair até o Matheus liberar no painel.',
    inputSchema: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
    run: async (a) => {
      const c = db()
      const { data, error } = await c.from('mensagens_agendadas').update({ status: 'pausada' }).eq('id', texto(a.id, 'id')).eq('status', 'pendente').select('id, nome')
      if (error) throw new Error(error.message)
      if (!data?.length) throw new Error('mensagem não está pendente')
      await registrar(c, `mensagem pra ${data[0].nome} pausada`)
      return { ok: true, status: 'pausada' }
    },
  },
  {
    name: 'cancelar_mensagem',
    description: 'Cancela uma mensagem pendente ou pausada. Ela não é apagada, fica no histórico como cancelada.',
    inputSchema: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
    run: async (a) => {
      const c = db()
      const { data, error } = await c.from('mensagens_agendadas').update({ status: 'cancelada' }).eq('id', texto(a.id, 'id')).in('status', ['pendente', 'pausada']).select('id, nome')
      if (error) throw new Error(error.message)
      if (!data?.length) throw new Error('mensagem não encontrada ou já enviada/cancelada')
      await registrar(c, `mensagem pra ${data[0].nome} cancelada`)
      return { ok: true, status: 'cancelada' }
    },
  },

  // ---------- Alunos ----------
  {
    name: 'cadastrar_aluno',
    description: `Cadastra um aluno ou lead. Status permitido: ${STATUS_CADASTRO.join(', ')} (padrão lead). Pra virar ativo, use renovar_plano com o pagamento.`,
    inputSchema: {
      type: 'object',
      required: ['nome'],
      properties: {
        nome: { type: 'string' },
        telefone: { type: 'string' },
        email: { type: 'string' },
        cpf: { type: 'string' },
        data_nascimento: { type: 'string', description: 'AAAA-MM-DD' },
        plano_id: { type: 'string' },
        status: { type: 'string' },
        observacoes: { type: 'string' },
      },
    },
    run: async (a) => {
      const c = db()
      const status = typeof a.status === 'string' && a.status ? a.status : 'lead'
      if (!STATUS_CADASTRO.includes(status)) throw new Error(`status inválido no cadastro: ${status}`)
      const linha: Record<string, unknown> = { nome: texto(a.nome, 'nome'), status_plano: status }
      if (typeof a.telefone === 'string' && a.telefone) linha.telefone = normalizarTelefone(a.telefone)
      if (typeof a.email === 'string' && a.email) linha.email = a.email.trim()
      if (typeof a.cpf === 'string' && a.cpf) linha.cpf = a.cpf.trim()
      if (a.data_nascimento) linha.data_nascimento = dataIso(a.data_nascimento, 'data_nascimento')
      if (typeof a.plano_id === 'string' && a.plano_id) linha.plano_id = a.plano_id
      if (typeof a.observacoes === 'string' && a.observacoes) linha.observacoes = a.observacoes.trim()
      const { data, error } = await c.from('alunos').insert(linha).select('id, nome').single()
      if (error || !data) throw new Error(error?.message || 'não foi possível cadastrar')
      await registrar(c, `aluno cadastrado: ${data.nome}`, data.id, data.nome)
      return { ok: true, aluno_id: data.id }
    },
  },
  {
    name: 'editar_aluno',
    description: 'Edita dados de um aluno: nome, telefone, e-mail, CPF, nascimento, plano, dia de vencimento e observações. Não muda status (use mudar_status_aluno ou renovar_plano).',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'string' },
        nome: { type: 'string' },
        telefone: { type: 'string' },
        email: { type: 'string' },
        cpf: { type: 'string' },
        data_nascimento: { type: 'string' },
        plano_id: { type: 'string' },
        dia_vencimento: { type: 'number' },
        observacoes: { type: 'string' },
      },
    },
    run: async (a) => {
      const c = db()
      const al = await aluno(c, texto(a.id, 'id'))
      const m: Record<string, unknown> = {}
      if (typeof a.nome === 'string' && a.nome.trim()) m.nome = a.nome.trim()
      if (typeof a.telefone === 'string' && a.telefone) m.telefone = normalizarTelefone(a.telefone)
      if (typeof a.email === 'string') m.email = a.email.trim() || null
      if (typeof a.cpf === 'string') m.cpf = a.cpf.trim() || null
      if (a.data_nascimento) m.data_nascimento = dataIso(a.data_nascimento, 'data_nascimento')
      if (typeof a.plano_id === 'string' && a.plano_id) m.plano_id = a.plano_id
      if (a.dia_vencimento != null) {
        const d = Number(a.dia_vencimento)
        if (!Number.isInteger(d) || d < 1 || d > 31) throw new Error('dia_vencimento precisa ser de 1 a 31')
        m.dia_vencimento = d
      }
      if (typeof a.observacoes === 'string') m.observacoes = a.observacoes.trim() || null
      if (!Object.keys(m).length) throw new Error('nada pra mudar')
      const { error } = await c.from('alunos').update(m).eq('id', al.id)
      if (error) throw new Error(error.message)
      await registrar(c, `dados de ${al.nome} editados (${Object.keys(m).join(', ')})`, al.id, al.nome)
      return { ok: true, campos: Object.keys(m) }
    },
  },
  {
    name: 'mudar_status_aluno',
    description: 'Pausa ou cancela o plano de um aluno, do mesmo jeito que o painel: libera as aulas futuras e o horário fixo dele.',
    inputSchema: {
      type: 'object',
      required: ['id', 'status'],
      properties: { id: { type: 'string' }, status: { type: 'string', enum: ['cancelado'] } },
    },
    run: async (a) => {
      const status = texto(a.status, 'status')
      // Pausa encerrada (30/12/2026): so cancelamento.
      if (!['cancelado'].includes(status)) throw new Error('status precisa ser cancelado (a pausa foi encerrada)')
      const c = db()
      const al = await aluno(c, texto(a.id, 'id'))
      const { error } = await c.from('alunos').update({ status_plano: status }).eq('id', al.id)
      if (error) throw new Error(error.message)
      const r = await liberarAgendaDoAluno(c, al.id)
      await registrar(c, `${al.nome} agora está ${status}`, al.id, al.nome)
      return { ok: true, status, aulas_futuras_liberadas: r.agendamentosFuturosLiberados, horarios_fixos_desativados: r.horariosFixosDesativados, avisos: r.avisos }
    },
  },
  {
    name: 'continuar_plano_pausado',
    description: 'Tira um aluno da pausa e estende o plano pelos dias pausados (mesma regra do painel, até 15 dias de pausa).',
    inputSchema: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
    run: async (a) => {
      const c = db()
      const al = await aluno(c, texto(a.id, 'id'))
      const r = await continuarPlano(al.id)
      await registrar(c, `${al.nome} voltou da pausa; plano até ${r.dataFimNova}`, al.id, al.nome)
      return { ok: true, ...r }
    },
  },

  // ---------- Pagamentos ----------
  {
    name: 'lancar_mensalidade',
    description: 'Lança a próxima mensalidade de um aluno como PENDENTE (aparece em Financeiro, esperando confirmação). Não libera o aluno até confirmar.',
    inputSchema: {
      type: 'object',
      required: ['aluno_id', 'plano_id', 'valor'],
      properties: {
        aluno_id: { type: 'string' },
        plano_id: { type: 'string' },
        valor: { type: 'number', description: 'valor final cobrado' },
        desconto: { type: 'number' },
        observacao: { type: 'string' },
      },
    },
    run: async (a) => {
      const c = db()
      const al = await aluno(c, texto(a.aluno_id, 'aluno_id'))
      const valor = numero(a.valor, 'valor')
      const desconto = a.desconto != null ? numero(a.desconto, 'desconto') : 0
      const r = await criarMensalidadePendente({
        alunoId: al.id,
        planoId: texto(a.plano_id, 'plano_id'),
        valor,
        valorOriginal: valor + desconto,
        desconto,
        observacao: typeof a.observacao === 'string' ? a.observacao : undefined,
      })
      await registrar(c, `mensalidade pendente de R$ ${valor.toFixed(2)} lançada pra ${al.nome}`, al.id, al.nome)
      return { ok: true, ...r }
    },
  },
  {
    name: 'confirmar_pagamento',
    description:
      'Confirma um pagamento pendente (mesma lógica do painel) e libera o aluno. O aviso de "pagamento confirmado" pro aluno NÃO é enviado: fica como mensagem pausada pro Matheus liberar no painel.',
    inputSchema: {
      type: 'object',
      required: ['pagamento_id', 'data_pagamento'],
      properties: {
        pagamento_id: { type: 'string' },
        data_pagamento: { type: 'string', description: 'AAAA-MM-DD' },
        metodo_pagamento: { type: 'string', description: 'pix, dinheiro, cartao...' },
      },
    },
    run: async (a) => {
      const c = db()
      const pagamentoId = texto(a.pagamento_id, 'pagamento_id')
      const { data: pg } = await c.from('pagamentos').select('aluno_id').eq('id', pagamentoId).single()
      if (!pg?.aluno_id) throw new Error('pagamento não encontrado')
      const al = await aluno(c, pg.aluno_id as string)
      const r = await confirmarPagamentoPendente({
        pagamentoId,
        dataPagamento: dataIso(a.data_pagamento, 'data_pagamento'),
        metodoPagamento: typeof a.metodo_pagamento === 'string' ? a.metodo_pagamento : undefined,
        avisarAluno: false,
      })
      const fim = new Date(`${r.dataFim}T00:00:00`).toLocaleDateString('pt-BR')
      const nome = primeiroNome(al.nome)
      const msgId = await mensagemPausada(c, al, `Oi${nome ? `, ${nome}` : ''}! Recebi seu pagamento e seu plano no MFCT Estúdio já está confirmado e ativo até ${fim}. Bons treinos! 💪`)
      await registrar(c, `pagamento de ${al.nome} confirmado; plano até ${fim}`, al.id, al.nome)
      return { ok: true, ...r, aviso_ao_aluno: msgId ? 'mensagem pausada, esperando Liberar envio no painel' : 'aluno sem telefone' }
    },
  },
  {
    name: 'renovar_plano',
    description:
      'Registra um pagamento recebido e ativa ou renova o plano do aluno (mesma lógica do botão do painel). O aviso pro aluno fica como mensagem pausada, pro Matheus liberar no painel.',
    inputSchema: {
      type: 'object',
      required: ['aluno_id', 'plano_id', 'valor', 'data_pagamento'],
      properties: {
        aluno_id: { type: 'string' },
        plano_id: { type: 'string' },
        valor: { type: 'number', description: 'valor final pago' },
        desconto: { type: 'number' },
        data_pagamento: { type: 'string', description: 'AAAA-MM-DD' },
        metodo_pagamento: { type: 'string' },
        observacao: { type: 'string' },
      },
    },
    run: async (a) => {
      const c = db()
      const al = await aluno(c, texto(a.aluno_id, 'aluno_id'))
      const valor = numero(a.valor, 'valor')
      const desconto = a.desconto != null ? numero(a.desconto, 'desconto') : 0
      const r = await ativarPlano({
        alunoId: al.id,
        planoId: texto(a.plano_id, 'plano_id'),
        valor,
        valorOriginal: valor + desconto,
        desconto,
        dataPagamento: dataIso(a.data_pagamento, 'data_pagamento'),
        metodoPagamento: typeof a.metodo_pagamento === 'string' ? a.metodo_pagamento : undefined,
        observacao: typeof a.observacao === 'string' ? a.observacao : undefined,
        avisarAluno: false,
      })
      const fim = new Date(`${r.dataFim}T00:00:00`).toLocaleDateString('pt-BR')
      const nome = primeiroNome(al.nome)
      const msgId = await mensagemPausada(c, al, `Oi${nome ? `, ${nome}` : ''}! Recebi seu pagamento e seu plano no MFCT Estúdio já está confirmado e ativo até ${fim}. Bons treinos! 💪`)
      await registrar(c, `plano de ${al.nome} renovado (R$ ${valor.toFixed(2)}); ativo até ${fim}`, al.id, al.nome)
      return { ok: true, ...r, aviso_ao_aluno: msgId ? 'mensagem pausada, esperando Liberar envio no painel' : 'aluno sem telefone' }
    },
  },

  // ---------- Agenda ----------
  {
    name: 'agendar_aula',
    description: 'Marca uma aula (ou aula experimental) pra um aluno num horário e data, com as mesmas checagens do painel: plano ativo, período vigente e vaga.',
    inputSchema: {
      type: 'object',
      required: ['aluno_id', 'horario_id', 'data'],
      properties: {
        aluno_id: { type: 'string' },
        horario_id: { type: 'string', description: 'use a ferramenta catalogo pra ver os horários' },
        data: { type: 'string', description: 'AAAA-MM-DD' },
        tipo: { type: 'string', enum: ['aula', 'experimental'] },
      },
    },
    run: async (a) => {
      const c = db()
      const al = await aluno(c, texto(a.aluno_id, 'aluno_id'))
      const horarioId = texto(a.horario_id, 'horario_id')
      const dia = dataIso(a.data, 'data')
      const tipo = a.tipo === 'experimental' ? 'experimental' : 'aula'
      if (dia < hojeSP()) throw new Error('essa data já passou')

      // Mesmas checagens da rota /api/admin-agendamentos.
      if (tipo !== 'experimental') {
        if (al.status_plano !== 'ativo') throw new Error('a matrícula do aluno não está ativa')
        const { data: periodos, error } = await c.from('planos_periodos').select('data_inicio, data_fim').eq('aluno_id', al.id)
        if (error) throw new Error(error.message)
        if (!(periodos || []).some(p => p.data_inicio <= dia && p.data_fim >= dia)) throw new Error('o aluno não possui período vigente na data da aula')
      }
      const { data: horario, error: hErr } = await c.from('horarios').select('id, capacidade, ativo, tipos_agenda(nome, permite_plano_mensal)').eq('id', horarioId).single()
      if (hErr || !horario) throw new Error('horário não encontrado')
      if (!horario.ativo) throw new Error('horário inativo')
      const ta = (Array.isArray(horario.tipos_agenda) ? horario.tipos_agenda[0] : horario.tipos_agenda) as { nome: string; permite_plano_mensal: boolean } | null
      if (ta && ta.permite_plano_mensal === false) throw new Error(`este horário é exclusivo para aula avulsa (${ta.nome})`)
      const { count, error: cErr } = await c.from('agendamentos').select('id', { count: 'exact', head: true }).eq('data', dia).eq('horario_id', horarioId).eq('status', 'confirmado')
      if (cErr) throw new Error(cErr.message)
      if ((count || 0) >= horario.capacidade) throw new Error('não há vaga disponível nesse horário')

      const { data: ag, error } = await c.from('agendamentos').insert({ aluno_id: al.id, horario_id: horarioId, data: dia, status: 'confirmado', tipo }).select('id').single()
      if (error || !ag) throw new Error(error?.message || 'não foi possível agendar')
      await registrar(c, `${tipo === 'experimental' ? 'aula experimental' : 'aula'} marcada pra ${al.nome} em ${dia.split('-').reverse().join('/')}`, al.id, al.nome)
      return { ok: true, agendamento_id: ag.id }
    },
  },
  {
    name: 'cancelar_aula',
    description:
      'Cancela uma aula de um aluno (cancelado pelo estúdio), como no painel, e atualiza o Google Agenda. O aviso pro aluno fica como mensagem pausada, pro Matheus liberar no painel.',
    inputSchema: { type: 'object', required: ['agendamento_id'], properties: { agendamento_id: { type: 'string' } } },
    run: async (a) => {
      const c = db()
      const id = texto(a.agendamento_id, 'agendamento_id')
      const { data: ag } = await c.from('agendamentos').select('id, data, status, aluno_id, horarios(horario)').eq('id', id).single()
      if (!ag) throw new Error('agendamento não encontrado')
      if (ag.status !== 'confirmado') throw new Error('só dá pra cancelar aula confirmada')
      const { error } = await c.from('agendamentos').update({ status: 'cancelado', cancelado_por: 'estudio' }).eq('id', id).eq('status', 'confirmado')
      if (error) throw new Error(error.message)
      try {
        await fetch(WEBHOOK_AGENDA, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ acao: 'cancelar', agendamento_id: id }) })
      } catch {}
      let msgId: string | null = null
      let alNome: string | null = null
      if (ag.aluno_id) {
        const al = await aluno(c, ag.aluno_id as string)
        alNome = al.nome
        const h = (Array.isArray(ag.horarios) ? ag.horarios[0] : ag.horarios) as { horario?: string } | null
        const dataFmt = new Date(`${ag.data}T12:00:00`).toLocaleDateString('pt-BR')
        msgId = await mensagemPausada(
          c,
          al,
          `Oi ${primeiroNome(al.nome)}! Aqui é a Elen 🙏\n\nSua aula de ${dataFmt} às ${h?.horario?.slice(0, 5) || ''} foi cancelada pelo Matheus. Se quiser remarcar pra outro dia, é só me chamar!`
        )
      }
      await registrar(c, `aula de ${alNome || 'aluno'} em ${String(ag.data).split('-').reverse().join('/')} cancelada`, ag.aluno_id as string, alNome)
      return { ok: true, aviso_ao_aluno: msgId ? 'mensagem pausada, esperando Liberar envio no painel' : 'sem aviso' }
    },
  },

  // ---------- Serviços ----------
  {
    name: 'registrar_venda_servico',
    description: 'Registra uma venda de serviço (personal, massagem, avaliação etc.), que entra nos Relatórios. Use catalogo pra ver os serviços.',
    inputSchema: {
      type: 'object',
      required: ['servico_id', 'valor'],
      properties: {
        servico_id: { type: 'string' },
        valor: { type: 'number' },
        aluno_id: { type: 'string' },
        cliente_nome: { type: 'string', description: 'se não for aluno cadastrado' },
        metodo_pagamento: { type: 'string' },
        data_venda: { type: 'string', description: 'AAAA-MM-DD (padrão hoje)' },
        observacao: { type: 'string' },
      },
    },
    run: async (a) => {
      const c = db()
      const { data: serv } = await c.from('servicos').select('id, nome').eq('id', texto(a.servico_id, 'servico_id')).single()
      if (!serv) throw new Error('serviço não encontrado')
      let alNome: string | null = null
      let alId: string | null = null
      if (typeof a.aluno_id === 'string' && a.aluno_id) {
        const al = await aluno(c, a.aluno_id)
        alNome = al.nome
        alId = al.id
      }
      const linha: Record<string, unknown> = {
        servico_id: serv.id,
        servico_nome: serv.nome,
        aluno_id: alId,
        cliente_nome: alNome || (typeof a.cliente_nome === 'string' ? a.cliente_nome.trim() : null),
        valor: numero(a.valor, 'valor'),
        metodo_pagamento: typeof a.metodo_pagamento === 'string' ? a.metodo_pagamento : null,
        observacao: typeof a.observacao === 'string' ? a.observacao : null,
      }
      if (a.data_venda) linha.data_venda = `${dataIso(a.data_venda, 'data_venda')}T12:00:00-03:00`
      const { data, error } = await c.from('vendas_servicos').insert(linha).select('id').single()
      if (error || !data) throw new Error(error?.message || 'não foi possível registrar')
      await registrar(c, `venda de ${serv.nome} registrada (R$ ${Number(linha.valor).toFixed(2)})`, alId, alNome)
      return { ok: true, venda_id: data.id }
    },
  },
]
