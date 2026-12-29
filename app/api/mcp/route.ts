import { NextRequest, NextResponse } from 'next/server'
import { createClient, SupabaseClient } from '@supabase/supabase-js'
import { timingSafeEqual } from 'crypto'
import { FERRAMENTAS_ESCRITA } from '@/lib/mcp/escrita'

// MCP do MFCT Estúdio (veja docs/MCP.md).
// Protocolo MCP (JSON-RPC 2.0, transporte HTTP "streamable", sem sessão), sem dependências novas.
// Duas senhas na Vercel:
//   MCP_TOKEN          -> só as ferramentas de leitura
//   MCP_TOKEN_ESCRITA  -> leitura + escrita (lib/mcp/escrita.ts)
// Nunca: apagar, estornar, enviar WhatsApp direto, dados de saúde (anamneses, avaliações,
// fotos), histórico de conversas da Elen, senhas ou chaves.
// Sem nenhuma das senhas configurada a rota não responde nada (fica desligada).

export const dynamic = 'force-dynamic'

const SUPA_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || ''
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || ''
const VERSOES = ['2025-06-18', '2025-03-26', '2024-11-05']

function igual(recebido: string, esperado: string | undefined): boolean {
  if (!esperado || !recebido) return false
  const a = Buffer.from(recebido)
  const b = Buffer.from(esperado)
  return a.length === b.length && timingSafeEqual(a, b)
}

type Acesso = 'nenhum' | 'leitura' | 'escrita'

function acesso(req: NextRequest): Acesso {
  const header = req.headers.get('authorization') || ''
  const recebido = header.startsWith('Bearer ') ? header.slice(7).trim() : ''
  if (igual(recebido, process.env.MCP_TOKEN_ESCRITA)) return 'escrita'
  if (igual(recebido, process.env.MCP_TOKEN)) return 'leitura'
  return 'nenhum'
}

function db(): SupabaseClient {
  return createClient(SUPA_URL, SERVICE_KEY, { auth: { persistSession: false } })
}

function hojeRio(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date())
}

function limite(v: unknown, padrao: number, max: number): number {
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), max) : padrao
}

function data(v: unknown, padrao: string): string {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : padrao
}

function somarDias(dia: string, dias: number): string {
  const d = new Date(`${dia}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + dias)
  return d.toISOString().slice(0, 10)
}

// Campos de aluno que o MCP pode mostrar. Fora: CPF, telefone, e-mail, nascimento, fotos, tokens.
const CAMPOS_ALUNO =
  'id, nome, status_plano, status_desde, dia_vencimento, data_matricula, observacoes, desconto_individual_valor, desconto_individual_motivo, planos(nome, vezes_semana, valor)'

type Args = Record<string, unknown>
type Ferramenta = {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  run: (a: Args) => Promise<unknown>
}

const FERRAMENTAS_LEITURA: Ferramenta[] = [
  {
    name: 'listar_alunos',
    description:
      'Lista alunos do MFCT Estúdio com status, plano e dia de vencimento. Filtros opcionais: status (ex.: ativo, vencido, cancelado, lead) e nome (parte do nome). Só leitura.',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', description: 'status_plano exato, ex.: ativo, vencido, cancelado, pausado, lead' },
        nome: { type: 'string', description: 'parte do nome do aluno' },
        limite: { type: 'number', description: 'máximo de linhas (padrão 100, máx. 200)' },
      },
    },
    run: async (a) => {
      let q = db().from('alunos').select(CAMPOS_ALUNO).order('nome').limit(limite(a.limite, 100, 200))
      if (typeof a.status === 'string' && a.status) q = q.eq('status_plano', a.status)
      if (typeof a.nome === 'string' && a.nome) q = q.ilike('nome', `%${a.nome}%`)
      const { data: linhas, error } = await q
      if (error) throw new Error(error.message)
      return { total: linhas?.length || 0, alunos: linhas }
    },
  },
  {
    name: 'ver_aluno',
    description:
      'Ficha de um aluno: plano, períodos do plano, próximos agendamentos e últimos pagamentos. Passe id ou nome. Sem dados de saúde. Só leitura.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'id (uuid) do aluno' },
        nome: { type: 'string', description: 'nome ou parte do nome, se não tiver o id' },
      },
    },
    run: async (a) => {
      const c = db()
      let q = c.from('alunos').select(CAMPOS_ALUNO).limit(5)
      if (typeof a.id === 'string' && a.id) q = q.eq('id', a.id)
      else if (typeof a.nome === 'string' && a.nome) q = q.ilike('nome', `%${a.nome}%`)
      else throw new Error('informe id ou nome')
      const { data: achados, error } = await q
      if (error) throw new Error(error.message)
      if (!achados || achados.length === 0) return { encontrado: false }
      if (achados.length > 1) return { encontrado: false, varios: achados.map(x => ({ id: x.id, nome: x.nome })) }
      const aluno = achados[0]
      const hoje = hojeRio()
      const [periodos, agendamentos, pagamentos] = await Promise.all([
        c.from('planos_periodos').select('id, data_inicio, data_fim, status').eq('aluno_id', aluno.id).order('data_inicio', { ascending: false }).limit(6),
        c.from('agendamentos').select('id, data, status, tipo, horarios(horario, dia_semana)').eq('aluno_id', aluno.id).gte('data', hoje).order('data').limit(15),
        c.from('pagamentos').select('id, valor, status, data_vencimento, data_pagamento, metodo_pagamento, desconto').eq('aluno_id', aluno.id).order('data_vencimento', { ascending: false }).limit(10),
      ])
      for (const r of [periodos, agendamentos, pagamentos]) if (r.error) throw new Error(r.error.message)
      return { encontrado: true, aluno, periodos: periodos.data, proximos_agendamentos: agendamentos.data, ultimos_pagamentos: pagamentos.data }
    },
  },
  {
    name: 'agenda_do_dia',
    description: 'Agendamentos de um dia (padrão: hoje no horário do Rio), por horário, com nome do aluno. Só leitura.',
    inputSchema: {
      type: 'object',
      properties: { data: { type: 'string', description: 'AAAA-MM-DD' } },
    },
    run: async (a) => {
      const dia = data(a.data, hojeRio())
      const { data: linhas, error } = await db()
        .from('agendamentos')
        .select('id, status, tipo, aluno_id, alunos(nome), horarios(horario)')
        .eq('data', dia)
        .limit(300)
      if (error) throw new Error(error.message)
      const lista = (linhas || []).map((l: Record<string, unknown>) => ({
        agendamento_id: l.id,
        aluno_id: l.aluno_id,
        horario: (l.horarios as { horario?: string } | null)?.horario ?? null,
        aluno: (l.alunos as { nome?: string } | null)?.nome ?? null,
        status: l.status,
        tipo: l.tipo,
      }))
      lista.sort((x, y) => String(x.horario).localeCompare(String(y.horario)))
      return { data: dia, total: lista.length, agendamentos: lista }
    },
  },
  {
    name: 'vencimentos',
    description:
      'Mensalidades com vencimento entre duas datas (padrão: de 7 dias atrás até 14 dias à frente), com status do pagamento e nome do aluno. Só leitura.',
    inputSchema: {
      type: 'object',
      properties: {
        de: { type: 'string', description: 'AAAA-MM-DD' },
        ate: { type: 'string', description: 'AAAA-MM-DD' },
        so_em_aberto: { type: 'boolean', description: 'true = esconde os já pagos' },
      },
    },
    run: async (a) => {
      const hoje = hojeRio()
      const de = data(a.de, somarDias(hoje, -7))
      const ate = data(a.ate, somarDias(hoje, 14))
      let q = db()
        .from('pagamentos')
        .select('id, valor, status, data_vencimento, data_pagamento, aluno_id, alunos(nome, status_plano)')
        .gte('data_vencimento', de)
        .lte('data_vencimento', ate)
        .order('data_vencimento')
        .limit(300)
      if (a.so_em_aberto === true) q = q.neq('status', 'pago')
      const { data: linhas, error } = await q
      if (error) throw new Error(error.message)
      return { de, ate, total: linhas?.length || 0, pagamentos: linhas }
    },
  },
  {
    name: 'listar_mensagens_agendadas',
    description:
      'Mensagens de WhatsApp agendadas no painel, com status (pendente, pausada, enviando, enviada, erro, cancelada) e horário. Não mostra telefones. Só leitura: não envia nem altera nada.',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', description: 'filtra por um status' },
        limite: { type: 'number', description: 'máximo de linhas (padrão 50, máx. 200)' },
      },
    },
    run: async (a) => {
      let q = db()
        .from('mensagens_agendadas')
        .select('id, nome, mensagem, enviar_em, status, erro, enviado_em')
        .order('enviar_em', { ascending: false })
        .limit(limite(a.limite, 50, 200))
      if (typeof a.status === 'string' && a.status) q = q.eq('status', a.status)
      const { data: linhas, error } = await q
      if (error) throw new Error(error.message)
      return { total: linhas?.length || 0, mensagens: linhas }
    },
  },
  {
    name: 'catalogo',
    description: 'Planos (id, nome, vezes por semana, valor), serviços avulsos e horários da grade (id, dia da semana 0=domingo, hora, vagas). Use os ids nas ferramentas de escrita. Só leitura.',
    inputSchema: { type: 'object', properties: {} },
    run: async () => {
      const c = db()
      const [planos, servicos, horarios] = await Promise.all([
        c.from('planos').select('id, nome, vezes_semana, valor, ativo').order('nome'),
        c.from('servicos').select('id, nome, valor, ativo').order('nome'),
        c.from('horarios').select('id, dia_semana, horario, capacidade, ativo, tipos_agenda(nome)').order('dia_semana').order('horario'),
      ])
      for (const r of [planos, servicos, horarios]) if (r.error) throw new Error(r.error.message)
      return { planos: planos.data, servicos: servicos.data, horarios: horarios.data }
    },
  },
]

type Pedido = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> }

function ok(id: Pedido['id'], result: unknown) {
  return { jsonrpc: '2.0', id: id ?? null, result }
}
function falha(id: Pedido['id'], code: number, message: string) {
  return { jsonrpc: '2.0', id: id ?? null, error: { code, message } }
}

async function tratar(p: Pedido, nivel: Acesso) {
  const FERRAMENTAS = nivel === 'escrita' ? [...FERRAMENTAS_LEITURA, ...FERRAMENTAS_ESCRITA] : FERRAMENTAS_LEITURA
  const temId = p && Object.prototype.hasOwnProperty.call(p, 'id')
  if (!p || typeof p.method !== 'string') return falha(p?.id, -32600, 'pedido inválido')
  if (!temId) return null // notificação (ex.: notifications/initialized): não responde

  switch (p.method) {
    case 'initialize': {
      const pedida = String(p.params?.protocolVersion || '')
      return ok(p.id, {
        protocolVersion: VERSOES.includes(pedida) ? pedida : VERSOES[0],
        capabilities: { tools: {} },
        serverInfo: { name: 'mfct-estudio', version: '2.0.0' },
        instructions:
          nivel === 'escrita'
            ? 'MCP do MFCT Estúdio com escrita. Nada é apagado nem estornado por aqui, e nenhuma mensagem sai direto: toda mensagem pro aluno fica PAUSADA até o Matheus liberar no painel. Confirme com o Matheus antes de mudar dados de aluno ou pagamento. Dados de alunos são pessoais: não copie para fora.'
            : 'MCP do MFCT Estúdio, só leitura. Dados de alunos são pessoais: use só para o trabalho do estúdio e não copie para fora.',
      })
    }
    case 'ping':
      return ok(p.id, {})
    case 'tools/list':
      return ok(p.id, { tools: FERRAMENTAS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) })
    case 'tools/call': {
      const nome = String(p.params?.name || '')
      const f = FERRAMENTAS.find(x => x.name === nome)
      if (!f) return falha(p.id, -32602, `ferramenta desconhecida: ${nome}`)
      try {
        const resultado = await f.run((p.params?.arguments as Args) || {})
        return ok(p.id, { content: [{ type: 'text', text: JSON.stringify(resultado, null, 2) }] })
      } catch (e) {
        return ok(p.id, { content: [{ type: 'text', text: e instanceof Error ? e.message : 'erro' }], isError: true })
      }
    }
    default:
      return falha(p.id, -32601, `método não suportado: ${p.method}`)
  }
}

export async function POST(req: NextRequest) {
  const nivel = acesso(req)
  if (nivel === 'nenhum') return NextResponse.json({ error: 'não autorizado' }, { status: 401 })
  if (!SUPA_URL || !SERVICE_KEY) return NextResponse.json({ error: 'Supabase não configurado no servidor' }, { status: 500 })

  let corpo: unknown
  try {
    corpo = await req.json()
  } catch {
    return NextResponse.json(falha(null, -32700, 'JSON inválido'), { status: 400 })
  }

  if (Array.isArray(corpo)) {
    const respostas = (await Promise.all(corpo.map(x => tratar(x as Pedido, nivel)))).filter(Boolean)
    return respostas.length ? NextResponse.json(respostas) : new NextResponse(null, { status: 202 })
  }
  const resposta = await tratar(corpo as Pedido, nivel)
  return resposta ? NextResponse.json(resposta) : new NextResponse(null, { status: 202 })
}

// Sem sessão nem stream do servidor: GET e DELETE não são usados.
export async function GET() {
  return new NextResponse(null, { status: 405, headers: { Allow: 'POST' } })
}
export async function DELETE() {
  return new NextResponse(null, { status: 405, headers: { Allow: 'POST' } })
}
