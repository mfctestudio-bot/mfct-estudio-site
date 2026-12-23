# MCP do MFCT Estúdio

Este arquivo é para qualquer IA (Claude, Codex, Gemini etc.) que tiver acesso a este repositório.
Ele diz se existe um MCP do estúdio, onde ele está e como usar.

Atualizado em 23/12/2026.

## Situação hoje

**Existe o MCP do estúdio, Fase 1, só leitura**, na rota `app/api/mcp/route.ts` deste site.
Ele só funciona depois que a variável `MCP_TOKEN` é criada na Vercel. Sem ela, a rota responde 401.

Ferramentas da Fase 1 (todas só leitura):

- `listar_alunos`: nome, status, plano e dia de vencimento. Filtros por status e por nome.
- `ver_aluno`: ficha de um aluno, com períodos do plano, próximos agendamentos e últimos pagamentos.
- `agenda_do_dia`: agendamentos de uma data, por horário.
- `vencimentos`: mensalidades que vencem ou venceram num período.
- `listar_mensagens_agendadas`: mensagens da tabela `mensagens_agendadas` com status e horário, sem telefone.

O MCP não mostra CPF, telefone, e-mail, data de nascimento, dados de saúde (`anamneses`, `avaliacoes`,
fotos) nem o histórico de conversas da Elen. Não grava, não apaga e não envia WhatsApp.
Foi feito sem bibliotecas novas: o protocolo MCP (JSON-RPC por HTTP) está escrito na própria rota.

Além dele, estes acessos existem e uma IA pode usar, se o dono da conta tiver conectado:

| Acesso | O que dá pra fazer | Cuidado |
| --- | --- | --- |
| Conector **Supabase** (MCP oficial do Supabase) | Ler tabelas e rodar SQL no banco do estúdio | Acesso total ao banco. Só leitura, a não ser que o Matheus peça a mudança. |
| MCP do **n8n** (servidor MCP do próprio n8n) | Ver e editar os workflows da Elen e das rotinas do estúdio | Os workflows estão no ar. Não publicar, desativar ou apagar sem o ok do Matheus. |
| Conector **Vercel** | Ver deploys, logs e variáveis deste site | Não mexer em variáveis de produção sem o ok do Matheus. |
| **GitHub** | Ler este código e abrir PRs | Não fazer merge: o Matheus faz o merge. |

Esses acessos são genéricos e fortes demais para o dia a dia. Por isso o plano abaixo.

## Plano do MCP do estúdio

Status: **Fase 1 (só leitura) construída. Fase 2 ainda é proposta**, e só será feita com o ok do Matheus.

### Onde vai rodar

Uma rota neste mesmo site Next.js, na Vercel: `app/api/mcp/route.ts`, sem dependências novas.

- É um arquivo novo. Não muda nenhuma rota que já existe, então o painel, a Elen e os crons
  continuam iguais.
- Usa o mesmo cliente server-side do Supabase que o painel já usa (service role, só no servidor).

### Como autentica

- Um token próprio do MCP, guardado só na variável de ambiente `MCP_TOKEN` da Vercel.
  Nunca no código, no chat ou neste repositório (o repositório é público).
- Sem o token certo, a rota responde 401 e não mostra nada.
- O token é diferente da senha do painel admin, então dá pra trocar um sem mexer no outro.
- Na Fase 2, toda chamada de ferramenta que altera algo vai ficar registrada com data e qual ferramenta foi usada.

### Ferramentas

Fase 1, só leitura: as cinco ferramentas listadas acima (pronta).

Fase 2, escrita com trava:

- `criar_mensagem_agendada`: cria sempre com status `pausada`. Só sai quando o Matheus aprovar no
  painel (Mensagens agendadas). Respeita a regra de um envio por vez, com minutos de diferença.
- `pausar_mensagem` e `cancelar_mensagem`: só para mensagens `pendente` ou `pausada`.

Fica de fora de propósito:

- Apagar qualquer coisa (aluno, pagamento, agendamento, mensagem).
- Enviar WhatsApp direto. O envio continua só pelo fluxo que já existe (`/api/disparar-mensagens`).
- Dados de saúde (`anamneses`, `avaliacoes`, fotos) e o histórico de conversas da Elen.
- Mudar valores, planos ou pagamentos.

### Para ligar a Fase 1

1. O Matheus cria a variável `MCP_TOKEN` na Vercel (Production), com um valor longo e aleatório.
2. O Matheus faz o merge do PR.
3. Teste: conectar no Claude Code e chamar `listar_alunos`.

## Como uma IA usa

No Claude Code:

```bash
claude mcp add --transport http mfct-estudio https://SITE-DO-ESTUDIO/api/mcp --header "Authorization: Bearer SEU_MCP_TOKEN"
```

Troque `SITE-DO-ESTUDIO` pelo domínio do site e `SEU_MCP_TOKEN` pelo valor que está na Vercel.
Nunca cole o token em arquivo deste repositório.

## Regras do Matheus para qualquer IA

- "Não pode quebrar... nem ficar fora do ar." O sistema do estúdio está em produção.
- Nada é apagado sem o ok do Matheus.
- Mensagens para alunos saem uma de cada vez, com minutos de diferença, para o WhatsApp não bloquear o número.
- O Charlie, no n8n, não tem nada a ver com o MFCT Estúdio.
- Nenhuma chave, senha, telefone ou dado de aluno neste repositório.
