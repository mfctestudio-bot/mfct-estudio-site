// Ofertas de fitness do Super Promo (30/12/2026, pedido do Matheus).
//
// O Matheus pediu pra Elen e o CyberNutri oferecerem produto de vez em quando, usando o catálogo
// do Super Promo -- SEM mexer em nada de lá. Então aqui o site só LÊ o catálogo já publicado
// (a mesma API que o site do Super Promo usa pra montar a página de ofertas) e filtra:
//   - categoria fitness;
//   - oferta que ainda não venceu (cada oferta tem expires_at, e elas vencem rápido).
// Nada é copiado nem guardado: a cada conversa ela lê o que está valendo naquele momento.
// Se a leitura falhar, ou o formato vier diferente do esperado, devolve lista vazia -- e aí a
// Elen não oferece nada, em vez de falar preço errado pro aluno.
//
// A tabela produtos_oferta continua valendo como lista manual: o que o Matheus cadastrar lá
// entra junto, e é o que aparece se o catálogo não responder.

const CATALOGO_URL = process.env.CATALOGO_SUPER_PROMO_URL || 'https://super-promo-8vj.pages.dev/api/catalogo'

export type OfertaSimples = { nome: string; descricao: string | null; preco: string | null; link: string | null }

type OfertaBruta = {
  title?: unknown
  category?: unknown
  price?: unknown
  affiliate_url?: unknown
  expires_at?: unknown
  condition?: unknown
}

const precoBR = (v: number) => 'R$ ' + v.toFixed(2).replace('.', ',')

/** Ofertas de fitness do catálogo do Super Promo que ainda estão valendo. Máximo `limite`. */
export async function ofertasFitness(limite = 2): Promise<OfertaSimples[]> {
  try {
    const resp = await fetch(CATALOGO_URL, {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      signal: AbortSignal.timeout(6000),
    })
    if (!resp.ok) return []
    const corpo = (await resp.json()) as { offers?: unknown } | null
    const lista = Array.isArray(corpo?.offers) ? (corpo!.offers as OfertaBruta[]) : []
    const agora = Date.now()

    const validas = lista.filter(o => {
      if (o.category !== 'fitness') return false
      if (typeof o.title !== 'string' || !o.title.trim()) return false
      if (typeof o.price !== 'number' || !Number.isFinite(o.price) || o.price <= 0) return false
      if (typeof o.affiliate_url !== 'string' || !o.affiliate_url.startsWith('https://')) return false
      const vence = Date.parse(String(o.expires_at || ''))
      return Number.isFinite(vence) && vence > agora
    })

    return validas.slice(0, limite).map(o => ({
      nome: String(o.title).slice(0, 120),
      descricao: typeof o.condition === 'string' ? o.condition.slice(0, 120) : null,
      preco: precoBR(o.price as number),
      link: String(o.affiliate_url),
    }))
  } catch {
    return []
  }
}

// Palavras curtas e genéricas que não servem pra procurar nada no catálogo.
const IGNORAR = new Set([
  'para', 'pelo', 'pela', 'dele', 'dela', 'isso', 'esse', 'essa', 'aqui', 'tem', 'tenho', 'quero',
  'vocês', 'voce', 'você', 'mais', 'muito', 'pode', 'posso', 'como', 'qual', 'quanto', 'onde',
  'bom', 'boa', 'oi', 'ola', 'olá', 'obrigado', 'obrigada', 'estudio', 'estúdio', 'treino',
  'aula', 'plano', 'mesmo', 'sobre', 'fazer', 'preciso', 'comprar', 'usar', 'tomar',
])

function palavrasDeBusca(texto: string): string[] {
  return Array.from(
    new Set(
      String(texto || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter(p => p.length >= 4 && !IGNORAR.has(p)),
    ),
  ).slice(0, 8)
}

/**
 * Procura no catálogo de fitness por um item que o aluno citou (ex.: "tem creatina?").
 * Só devolve oferta que ainda está valendo e cujo título bate com alguma palavra da pergunta.
 * Não achou nada: devolve lista vazia -- e aí a Elen diz que não tem, em vez de inventar.
 */
export async function buscarOfertaFitness(pergunta: string, limite = 2): Promise<OfertaSimples[]> {
  const palavras = palavrasDeBusca(pergunta)
  if (!palavras.length) return []
  const todas = await ofertasFitness(60)
  if (!todas.length) return []
  const semAcento = (t: string) => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  return todas.filter(o => palavras.some(p => semAcento(o.nome).includes(p))).slice(0, limite)
}
