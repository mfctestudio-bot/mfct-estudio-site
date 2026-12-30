// Termo de autorização de mensagens (30/12/2026, pedido do Matheus).
// A aluna abre o link (/termo/<token_avaliacao>), lê e toca em "Li e aceito".
// O aceite fica na tabela termos_aceites (aluno, versão, texto exato, data/hora, IP).
// Se o texto mudar, troque a VERSAO: quem aceitou a versão antiga vai poder aceitar a nova.
export const TERMO_VERSAO = '2026-12-30'
export const TERMO_TITULO = 'Autorização para receber mensagens'
export const TERMO_ITENS: string[] = [
  'Autorizo o MFCT Estúdio a me enviar mensagens por WhatsApp, no número que está no meu cadastro.',
  'As mensagens podem ser: lembretes de aula e de avaliação, avisos sobre meu plano, vencimento e cobrança, comunicados do estúdio, mensagens em datas comemorativas, e promoções e ofertas de produtos e serviços do estúdio e de parceiros.',
  'Posso deixar de receber mensagens quando quiser, é só avisar o estúdio.',
]
export const TERMO_TEXTO = TERMO_ITENS.map((t, i) => `${i + 1}. ${t}`).join('\n')
