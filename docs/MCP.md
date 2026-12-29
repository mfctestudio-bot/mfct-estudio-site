# MCP do MFCT Estúdio

Este arquivo é para qualquer IA (Claude, Codex, Gemini etc.) que tiver acesso a este repositório.
Ele diz se existe um MCP do estúdio, onde ele está e como usar.

Atualizado em 29/12/2026.

## Situação hoje

**Existe o MCP do estúdio**, na rota `app/api/mcp/route.ts` deste site, com leitura e escrita.
Sem uma senha válida a rota responde 401.

Ferramentas de leitura (senha `MCP_TOKEN`):

- `listar_alunos`: nome, status, plano e dia de vencimento. Filtros por status e por nome.
- `ver_aluno`: ficha de um aluno, com períodos do plano, próximos agendamentos e últimos pagamentos.
- `agenda_do_dia`: agendamentos de uma data, por horário.
- `vencimentos`: mensalidades que vencem ou venceram num período.
- `listar_mensagens_agendadas`: mensagens da tabela `mensagens_agendadas` com status e horário, sem telefone.

O MCP não mostra CPF, telefone, e-mail, data de nascimento, dados de saúde (`anamneses`, `avaliacoes`,
fotos) nem o histórico de conversas da Elen. A leitura não grava nada.
Foi feito sem bibliotecas novas: o protocolo MCP (JSON-RPC por HTTP) está escrito na própria rota.

Além dele, estes acessos existem e uma IA pode usar, se o dono da conta tiver conectado:

| Acesso | O que dá pra fazer | Cuidado |
| --- | --- | --- |
| Conector **Supabase** (MCP oficial do Supabase) | Ler tabelas e rodar SQL no banco do estúdio | Acesso total ao banco. Só leitura, a não ser que o Matheus peça a mudança. |
| MCP do **n8n** (servidor MCP do próprio n8n) | Ver e editar os workflows da Elen e das rotinas do estúdio | Os workflows estão no ar. Não publicar, desativar ou apagar sem o ok do Matheus. |
| Conector **Vercel** | Ver deploys, logs e variáveis deste site | Não mexer em variáveis de produção sem o ok do Matheus. |
| **GitHub** | Ler este código e abrir PRs | Não fazer merge: o Matheus faz o merge. |

Esses acessos são genéricos e fortes demais para o dia a dia. Por isso o plano abaixo.

## Escrita (Fases 2 e 3)

Com a senha `MCP_TOKEN_ESCRITA` (outra variável na Vercel), o MCP mostra também as ferramentas de
escrita, em `lib/mcp/escrita.ts`. Com a senha `MCP_TOKEN` ele continua só de leitura.

Leitura extra: `catalogo` (planos, serviços e horários da grade, com os ids).

Escrita:

- **Mensagens:** `agendar_mensagem`, `editar_mensagem`, `pausar_mensagem`, `cancelar_mensagem`.
  Toda mensagem criada ou editada pelo MCP fica **pausada**. Só sai quando o Matheus clica em
  "Liberar envio" no painel, uma por vez, com minutos de intervalo.
- **Alunos:** `cadastrar_aluno` (lead ou experimental), `editar_aluno`, `mudar_status_aluno`
  (pausado ou cancelado, libera a agenda como o painel), `continuar_plano_pausado`.
- **Pagamentos:** `lancar_mensalidade` (fica pendente), `confirmar_pagamento`, `renovar_plano`.
  Usam as mesmas funções do painel (`lib/planos.ts`). O aviso de pagamento confirmado pro aluno
  não sai na hora: vira mensagem pausada.
- **Agenda:** `agendar_aula` (mesmas checagens do painel: plano ativo, período e vaga) e
  `cancelar_aula` (atualiza o Google Agenda; o aviso pro aluno vira mensagem pausada).
- **Serviços:** `registrar_venda_servico`.

Tudo que o MCP muda aparece no sininho de notificações do painel, começando com "MCP:".

Fica de fora de propósito, só no painel com o Matheus:

- Apagar qualquer coisa e estornar pagamento.
- Enviar WhatsApp direto.
- Mudar valor de plano, chave Pix ou link de cartão.
- Dados de saúde (`anamneses`, `avaliacoes`, fotos) e o histórico de conversas da Elen.
- Senhas, chaves e tokens.

### Para ligar a escrita

1. O Matheus cria a variável `MCP_TOKEN_ESCRITA` na Vercel (Production), com um valor longo e aleatório, diferente do `MCP_TOKEN`.
2. O Matheus faz o merge do PR.
3. No Claude Code, troca a senha do MCP pela de escrita (comando abaixo, com a senha nova).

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
