// Conteúdo editável do site público (02/10/2026).
// Fica salvo na tabela `configuracoes`, chave 'site_publico', como JSON (texto).
// Tudo que não foi editado usa os valores PADRAO abaixo — que são exatamente o que o site mostrava antes.

export type Etapa = { titulo: string; texto: string }
export type Destaque = { numero: string; texto: string }

export type SiteConteudo = {
  cores: { destaque: string; botao: string }
  topo: { imagemFundo: string; local: string; titulo: string; subtitulo: string; botao1: string; botao2: string }
  destaques: Destaque[]
  sobre: { etiqueta: string; nome: string; paragrafos: string[]; botao: string }
  metodo: { etiqueta: string; titulo: string; texto: string; etapas: Etapa[] }
  avaliacao: { etiqueta: string; titulo: string; texto: string; ferramentas: Etapa[] }
  experimental: { titulo: string; texto: string; botao: string }
  planos: { titulo: string; texto: string }
  horarios: { titulo: string; texto: string }
  local: { titulo: string; endereco: string; botao: string }
  rodape: { frase: string; instagram: string; linhaFinal: string }
}

export const CHAVE_SITE = 'site_publico'

export const PADRAO: SiteConteudo = {
  cores: { destaque: '#cfd8dc', botao: '#2F6FED' },
  topo: {
    imagemFundo: '/banner.png',
    local: 'CHATUBA / CAJU · RIO DE JANEIRO',
    titulo: 'Onde o seu resultado é nossa missão',
    subtitulo: 'Personal training com aulas de 1 hora, de segunda a domingo. Plano mensal ou aula avulsa. A primeira aula é grátis.',
    botao1: 'Marcar Aula Experimental Gratuita',
    botao2: 'Onde fica o estúdio?',
  },
  destaques: [
    { numero: '1h', texto: 'DE TREINO POR AULA' },
    { numero: '7', texto: 'DIAS POR SEMANA COM AULA' },
    { numero: '1ª', texto: 'AULA EXPERIMENTAL GRÁTIS' },
  ],
  sobre: {
    etiqueta: 'MFCT Estúdio',
    nome: 'Quem somos',
    paragrafos: [
      'Somos um estúdio de personal training no Caju, Rio de Janeiro.',
      'Treinamos cada aluno de acordo com o corpo, a rotina e o objetivo dele, com segurança em primeiro lugar.',
    ],
    botao: 'Falar com a gente',
  },
  metodo: {
    etiqueta: 'Método MFCT',
    titulo: 'Treino que cabe na sua rotina',
    texto: 'Trabalha muito e chega cansado? O método MFCT adapta o treino ao seu corpo e ao seu tempo, com segurança.',
    etapas: [
      { titulo: 'Avaliação funcional', texto: 'Vemos sua mobilidade, postura e equilíbrio antes de pegar peso.' },
      { titulo: 'Correção do movimento', texto: 'Você aprende o jeito certo de cada exercício, sem carga pesada.' },
      { titulo: 'Fortalecimento da base', texto: 'A carga sobe aos poucos, protegendo articulações e postura.' },
      { titulo: 'Capacidades físicas', texto: 'Trabalhamos equilíbrio, resistência, agilidade e controle do corpo.' },
      { titulo: 'Seu objetivo', texto: 'Com a base pronta, focamos no que você quer: emagrecer, ganhar massa ou condicionamento.' },
    ],
  },
  avaliacao: {
    etiqueta: 'Antes de começar',
    titulo: 'Avaliação física completa, incluída no seu plano',
    texto: 'Antes do treino, medimos seu corpo. Depois acompanhamos sua evolução com números.',
    ferramentas: [
      { titulo: 'Bioimpedância', texto: 'Mede gordura, massa magra e água do corpo.' },
      { titulo: 'Adipômetro', texto: 'Mede as dobras da pele para calcular o percentual de gordura.' },
      { titulo: 'Fita antropométrica', texto: 'Mede braço, cintura, quadril e coxa.' },
    ],
  },
  experimental: {
    titulo: 'Não conhece o MFCT ainda?',
    texto: 'Faça uma aula experimental grátis, sem compromisso.',
    botao: 'Quero minha aula gratuita',
  },
  planos: { titulo: 'Planos', texto: 'Sem fidelidade, sem letra miúda. Escolha como prefere treinar.' },
  horarios: { titulo: 'Horários', texto: 'Confira os horários disponíveis. Pra agendar, fala com a gente no WhatsApp.' },
  local: {
    titulo: 'Onde estamos',
    endereco: 'Rua Vila Nova Esperança, nº 58 — Chatuba/Caju, Rio de Janeiro',
    botao: 'Falar no WhatsApp',
  },
  rodape: {
    frase: 'Onde o seu resultado é nossa missão',
    instagram: 'mfctestudio',
    linhaFinal: 'MFCT Estúdio © 2026 — Rua Vila Nova Esperança, nº 58, Chatuba/Caju, Rio de Janeiro',
  },
}

type Obj = Record<string, unknown>
const ehObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)

/** Junta o que foi salvo com o padrão: campo vazio ou faltando → usa o padrão. */
export function mesclar<T>(padrao: T, salvo: unknown): T {
  if (Array.isArray(padrao)) {
    if (!Array.isArray(salvo)) return padrao
    // Lista: se salvou, vale exatamente o que salvou (permite tirar/pôr itens e deixar texto vazio).
    const base = (padrao as unknown[])[0]
    if (ehObj(base)) {
      return salvo.filter(ehObj).map(item => {
        const o: Obj = {}
        for (const k of Object.keys(base)) o[k] = typeof item[k] === 'string' ? item[k] : ''
        return o
      }) as T
    }
    return salvo.filter(x => typeof x === 'string') as T
  }
  if (ehObj(padrao)) {
    const out: Obj = {}
    const s = ehObj(salvo) ? salvo : {}
    for (const k of Object.keys(padrao)) out[k] = mesclar((padrao as Obj)[k], s[k])
    return out as T
  }
  if (typeof padrao === 'string') return (typeof salvo === 'string' && salvo.trim() !== '' ? salvo : padrao) as T
  return (salvo ?? padrao) as T
}

export function lerConteudo(texto: string | null | undefined): SiteConteudo {
  if (!texto) return PADRAO
  try { return mesclar(PADRAO, JSON.parse(texto)) } catch { return PADRAO }
}

/** Só no servidor: lê o conteúdo salvo (usa a chave de serviço, nunca vai pro navegador). */
export async function carregarConteudoSite(): Promise<SiteConteudo> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return PADRAO
  try {
    const r = await fetch(`${url}/rest/v1/configuracoes?chave=eq.${CHAVE_SITE}&select=valor`, {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
      cache: 'no-store',
    })
    if (!r.ok) return PADRAO
    const linhas = (await r.json()) as { valor: string | null }[]
    return lerConteudo(linhas[0]?.valor)
  } catch {
    return PADRAO
  }
}
