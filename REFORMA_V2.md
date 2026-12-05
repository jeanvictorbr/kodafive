# KodaFive v2: diário da reforma

Branch: `v2` (a `main` fica intacta até você aprovar).
Objetivo: visual e textos profissionais, aguentar centenas de servidores, usar o que o Discord tem de novo, funções exclusivas.

---

## 01/12/2026

### Passo 1: análise (feito)
- Clonei o repositório: 202 arquivos, cerca de 8,3 mil linhas, último commit em 27/07/2026.
- Atualizei as bibliotecas: discord.js 14.27 → **14.28.1**, mais pg e dotenv.
- O 14.28 traz recursos novos dentro dos formulários do Discord:
  - upload de arquivo;
  - seleção de lista, de usuário e de cargo;
  - botões de opção (radio) e caixas de marcar.
- Instalei o `@electric-sql/pglite`, só para testes. É um Postgres de verdade rodando sem servidor, e serve para testar tudo aqui sem mexer no banco real.

### Problemas encontrados no código antigo
| # | Problema | Gravidade |
|---|---|---|
| 1 | O link do webhook de logs está escrito no código, e o repositório é público | Alta. **Apagar esse webhook no Discord** |
| 2 | Advertir, Multar e Suspender: se o servidor não configurou o cargo do tribunal, **qualquer membro** consegue usar | Alta |
| 3 | Aprovar e reprovar ficha buscam só pelo usuário, sem olhar o servidor. Aprovar numa facção aprova na outra | Alta |
| 4 | Nenhuma resposta adiada (`deferReply`). Se o banco demorar mais de 3 s, aparece "A interação falhou" | Média |
| 5 | O FAQ faz 2 consultas ao banco **a cada mensagem**, em todos os servidores | Média (escala) |
| 6 | O XP por voz nunca funcionou: falta a permissão (intent) `GuildVoiceStates` | Média |
| 7 | Horários mostrados com o fuso do servidor de hospedagem (UTC). Ponto e plantão aparecem com 3 h de diferença | Média |
| 8 | O plantão usa a data em UTC: depois das 21h vira "amanhã" | Média |
| 9 | O reset de farm conta a partir da meta mais antiga, sem dia e hora fixos | Baixa |
| 10 | Chaves VIP com 32 bits (`KODA-XXXX-XXXX`), fáceis de chutar | Baixa |
| 11 | Nenhum índice nas tabelas. Com centenas de servidores, as consultas ficam lentas | Média (escala) |
| 12 | Sem `.gitignore`. Tem um `kodafive.zip` com um `.rar` dentro do repositório | Baixa |
| 13 | Erros só vão para o console: o usuário clica e não recebe resposta nenhuma | Média |
| 14 | Texto quebrado na entrega de farm: um `` \] `` aparece na mensagem | Baixa |

Correção da análise anterior: importar backup é **exclusivo do dev** (DEV_ID). Então o "VIP grátis pelo backup" não acontece com cliente. Mesmo assim, o importador vai deixar de copiar `is_vip`.

### Plano
1. **Segurança:** itens 1, 2, 3, 10, 12.
2. **Núcleo novo**, para aguentar centenas de servidores:
   - roteador único com regras de permissão por botão;
   - resposta adiada automática e erro amigável;
   - cache de configuração;
   - índices e migrações;
   - um agendador único em horário de Brasília;
   - limite de memória para a hospedagem (100 MB).
3. **Kit visual:** um design system único para todos os painéis, com textos profissionais e a identidade Koda.
4. **Repaginar todos os módulos:** QG, RH, Ponto, Farm, Plantão, Tribunal, XP, Tags, FAQ, Alianças, Alerta, Expurgo, Sugestões, Dev.
5. **Funções novas e exclusivas.**
6. **Testes:** carregar tudo e montar cada painel com o Postgres de teste.

Compatibilidade: os painéis públicos que já foram postados nos servidores (Ponto, Farm, Recrutamento, Plantão, Sugestões) **continuam funcionando**. Os botões antigos são redirecionados para o código novo.

### Mais problemas achados na leitura completa (passo 1, parte 2)
| # | Problema |
|---|---|
| 15 | Expurgo: roda **a cada hora** e manda o log de novo para os mesmos inativos, sem nunca respeitar o "aviso prévio" configurado. Spam no canal de log. |
| 16 | Suspensões **nunca expiram**: o campo `ativa` nunca volta a falso, então o painel mostra "Suspensões ativas" para sempre. |
| 17 | Suspensão não faz nada no Discord: não aplica nem tira cargo. |
| 18 | Plantão: a escolha de canal lista só os **25 primeiros** canais do servidor. |
| 19 | Lembretes automáticos: a tabela existe, mas não há nenhum painel para ligar. A função está morta. |
| 20 | O XP por mensagem guarda um registro por usuário em memória e nunca limpa: a memória cresce sem parar com centenas de servidores. |
| 21 | O Alerta Geral só manda para quem estiver no cache de membros: membros offline ficam de fora. |
| 22 | Botões do painel dev não checam o DEV_ID. O painel é privado, então o risco é baixo, mas o núcleo novo vai checar tudo. |
| 23 | Meta de farm misturada: "Meu status" trata a meta como **individual**, mas o aviso de "meta batida" trata como **coletiva**. |

### Passo 2: arquitetura nova (começou)
- O código antigo **continua salvo** na branch `main` e no histórico do git.
- A `src/` vai ser reescrita do zero: núcleo, kit visual e módulos.

### Passo 2: núcleo novo (feito)
- `src/core/`: ambiente, logs (webhook em lote, só via `.env`), cache com validade, horário de Brasília, banco (pool + migrações + trava para tarefas), roteador, contexto de resposta, permissões, agendador, atalhos do Discord.
- **Resposta adiada automática:** se uma ação passa de 1,8 s, o bot avisa o Discord antes do limite de 3 s. Acabou o "A interação falhou".
- **Erro amigável:** quando algo quebra, o usuário vê uma mensagem com um código (ex.: `K3F9A`) e o mesmo código vai para o webhook de logs.
- **Permissões no roteador:** cada botão declara quem pode usar. Sem cargo de Tribunal configurado, **só a administração** pune (corrige o item 2).
- **Memória enxuta:** cache de mensagens e membros limitado, limpeza automática. Pensado para centenas de servidores em pouca RAM.
- **Banco:** `001_base.sql` recria a estrutura da v1 sem apagar nada; `002_v2.sql` adiciona colunas novas e **14 índices**.
- Os comandos só são republicados no Discord quando mudam (antes era a cada reinício).

### Passo 3: kit visual (feito)
- `src/ui/kit.js` + `theme.js`: todos os painéis em Components V2, com banner do módulo no topo, cor própria por módulo, barra de progresso, medalhas de ranking e rodapé da marca.
- Formulários usam os recursos novos do Discord: lista de opções, seleção de membro, **botões de opção (radio)** e **envio de arquivo** dentro do próprio formulário.
- Ícones próprios como **emojis do app** (enviados sozinhos no primeiro start). Sem eles, usa emoji comum.

### Passos 4 e 5: módulos reescritos + funções novas (feito)
| Módulo | O que mudou |
|---|---|
| Central (`/kodafive`) | Checklist de implantação com barra, Índice de Saúde, menu único de módulos |
| Recrutamento | Ficha com nome, passaporte, experiência, **quem te recrutou** (seleção de membro) e **já foi de facção** (radio). Aprovar entrega cargo + apelido automático (`{nome} \| {id}`) + DM. Reprovar pede motivo. Busca sempre por servidor (corrige item 3) |
| Bate-Ponto | Painel público **"em serviço agora"** ao vivo. Fecha sozinho o ponto esquecido (4 a 24 h). Ranking 7/30 dias. Encerrar ponto de outro membro |
| Farm | Entrega pelo formulário com **print anexado** (sem DM). Modo individual ou coletivo bem separado (item 23). Reset em **dia e hora fixos** (diário, semanal, quinzenal, mensal). Invalidar entrega. Histórico guardado |
| Plantão | Escala de hoje e amanhã em horário de Brasília (itens 7 e 8). Cancelar horários. Fecha plantões esquecidos |
| Tribunal | Suspensão **real**: aplica o cargo de suspenso e tira sozinho no fim do prazo (itens 16 e 17). Revogar. Dossiê completo: ficha, patente, horas, farm e histórico |
| XP | Patentes (Recruta → Lenda). Novo **/perfil** para qualquer membro. XP por voz funcionando (item 6). Memória limitada (item 20) |
| Tags | Igual, mais rápido (cache) |
| FAQ | Zero consulta ao banco por mensagem (item 5). Só casa a palavra inteira ("ip" não dispara em "ship") |
| Alerta | Busca todos os membros, inclusive offline (item 21). 3 níveis de urgência. Trava contra disparo duplo |
| Expurgo | Avisa por DM antes e age **uma vez só** por membro (item 15). Botão **Simular** antes de executar |
| Sugestões | Análise em tópico privado, autor recebe a decisão por DM |
| Dev | Chaves `KODA-XXXXX-XXXXX-XXXXX` (75 bits, item 10). Backup por arquivo no formulário, **nunca copia Premium** |

**Funções exclusivas novas:**
- **Índice de Saúde (0 a 100):** atividade, produção, crescimento, disciplina e estrutura, com os próximos passos.
- **Boletim semanal:** toda segunda às 10h, o resumo da semana com o destaque.
- **Organograma vivo:** a hierarquia num painel que se atualiza quando os cargos mudam.
- **/perfil:** carteira do membro com patente, XP, horas e farm.
- **Auditoria:** toda ação administrativa fica registrada.
- Plano **Premium** com validade e expiração automática.

Removido: "Lembretes" (a tabela fica no banco, mas a função nunca teve painel).

### Passo 6: testes (feito)
`npm test` sobe um Postgres real em memória, roda as migrações 2 vezes e simula **146 interações** em todos os módulos:
- cliques e formulários;
- os botões antigos da v1;
- permissões negadas;
- as tarefas agendadas.

Cada painel é conferido contra os limites do Discord (40 componentes, 4000 caracteres, 25 opções e o resto). Resultado: **nenhum problema**.

### Passo 7: identidade visual (feito)
- **Emblema:** escudo de 5 lados (o "Five"), um K em estêncil e 5 marcas no topo, em roxo Koda com brilho.
- **Tema:** noir tático. Fundo de cidade à noite, grade hexagonal e a cor de cada módulo.
- **Fonte:** Bahnschrift condensada (estilo tático).

Peças em `assets/`:

| Arquivo | Uso |
|---|---|
| `logo/avatar.png` (1024) | Foto do bot. **Subir no Developer Portal** |
| `logo/banner-perfil.jpg` (1360×480) | Banner do perfil do bot. **Subir no Developer Portal** |
| `logo/kodafive-logo.png`, `logo/kodafive-icone.png` | Logo com nome e ícone, para divulgação e miniaturas |
| `banners/*.jpg` (18, 1500×450) | Topo de cada painel |
| `emoji/*.png` (31) | Ícones próprios, enviados sozinhos como emojis do app no primeiro start |

- Fonte editável: `design/identidade.html`.
- Para renderizar de novo: `bash design/render.sh`.
- Folha com tudo: `design/_identidade.png`.

### Para colocar no ar (precisa da sua aprovação)
1. **Apagar o webhook antigo no Discord** e criar outro. Colocar o novo só no `.env` (`WEBHOOK_LOGS`), nunca no código.
2. **Juntar a branch `v2` na `main`** e enviar ao GitHub. Os banners carregam do GitHub (`raw.githubusercontent.com/.../main/assets`), então antes disso os painéis aparecem sem imagem.
3. Trocar a foto e o banner do bot no Developer Portal.
4. Discloud: o `discloud.config` está com **100 MB**. Funciona, mas o ideal para centenas de servidores é **256 MB** (depende do plano).
5. No primeiro start, o bot:
   - aplica as migrações sozinho (não apaga nada);
   - publica os comandos;
   - envia os emojis.

---

## 02/12/2026: no ar
- Rodando na Discloud: 16 servidores, 1.729 membros, ping 17 ms, 31 emojis e 7 comandos publicados.
- RAM em 103 MB num plano de 100 MB. Subir para 256 MB ou deixar os caches mais enxutos.
- Correções depois do lançamento:
  - o bot espera o banco com mensagem clara (antes reiniciava em loop);
  - a multa confirma na hora e a DM vai em segundo plano (antes levava 3,9 s).

## Próximas funções (escolhidas pelo dono, 02/12)

### 1. Rede KodaFive (opcional por servidor) — FEITA, ver abaixo
- Cada facção decide se entra na rede (desligado por padrão). Só quem entrou vê e alimenta a lista.
- Quando alguém é **expulso por traição** (pelo Tribunal ou pelo RH), a liderança pode marcar "compartilhar na rede".
  - Fica guardado: ID do Discord, motivo curto e data.
  - **O nome da facção que denunciou não é mostrado.**
- Quando alguém entra num servidor da rede, ou envia uma ficha de alistamento, o recrutador vê o alerta "⚠️ registrado na Rede KodaFive (N ocorrências)".
- Proteção contra abuso:
  - limite de registros por facção por dia;
  - o membro pode contestar e a remoção passa pelo dev;
  - o registro expira em 90 dias;
  - tudo fica na auditoria.
- Banco: tabelas `rede_membros` (facções que participam) e `rede_registros`, com índice por `user_id`.
- Painel: módulo novo "Rede" na Central, com o selo da rede em destaque.

### 2. Boletim em imagem
- Além do texto, o boletim semanal gera um **card 1080×1350** (feed do Instagram) e um **1080×1920** (story/TikTok).
  - Nome e ícone da facção, Índice de Saúde, horas, farm, destaque da semana com avatar e o top 3.
  - Marca KodaFive discreta no rodapé, que funciona como propaganda grátis.
- Geração no servidor: `@napi-rs/canvas` ou SVG renderizado com `resvg`. Leve e sem Chrome, para caber na RAM da Discloud.
- O card vai anexado no boletim, mais um botão "Baixar card" no painel do Boletim.
- Modelo visual: mesmo tema dos banners (noir tático, cor da facção).

### 3. Promoção automática — FEITA, ver abaixo
- A liderança define as regras por cargo, por exemplo:
  - Soldado → Cabo: 20 h de ponto + 500 de farm no mês + sem suspensão ativa.
  - Até 10 regras, em ordem de hierarquia.
- Todo dia às 12h o bot confere quem bateu os requisitos e manda no canal da liderança: "<membro> cumpriu os requisitos para Cabo".
  - Botões **Promover** (troca o cargo, aplica a tag e avisa por DM), **Adiar 7 dias** e **Recusar**.
- Nunca promove sozinho: sempre com aprovação, em um clique.
- Usa os dados que já existem: ponto, farm, conduta e XP.
- O histórico de promoções aparece no Dossiê.

---

## 02/12/2026: Rede KodaFive pronta (falta subir)

### O que a facção vê
- **Central › Rede KodaFive** (módulo grátis, sem Premium):
  - entrar e sair da rede;
  - canal dos alertas;
  - consultar uma pessoa;
  - **varrer o servidor inteiro** numa consulta só;
  - registrar alguém;
  - "Nossos registros", com a opção de retirar.
- **Tribunal › Expulsar** (novo). É o 5º clique-direito em membro, o máximo que o Discord permite. No mesmo formulário:
  - escolhe o que fazer: tirar todos os cargos, expulsar do servidor ou banir (o ban funciona mesmo com a pessoa fora do servidor);
  - escolhe se compartilha na rede e em qual categoria;
  - escreve um resumo curto, se quiser.
  - O membro recebe a DM **antes** de ser removido.
- **Os alertas aparecem em 3 lugares:**
  1. Quando um registrado **entra no servidor**: card no canal da rede, com o botão "Abrir dossiê".
  2. Na **ficha de alistamento**: a ficha chega roxa, com "Candidato registrado na Rede".
  3. No **Dossiê**: alerta ou "Nada consta", e o botão "Registrar na Rede".
- O painel público de alistamento mostra "Facção protegida pela Rede KodaFive" (isso também afasta traidor).
- Categorias: 🗡️ Traição ou vazamento • 💰 Golpe ou roubo de itens • 🕵️ Infiltrado • ⚠️ Outro (exige resumo).

### Proteção contra abuso
- Só entra na rede servidor com **15 membros ou mais** (barra servidor falso criado só pra difamar).
- Cada facção registra no máximo **5 por dia**, e só quem **passou pela facção**: membro atual, ficha, ponto ou punição.
- Uma facção não registra a mesma pessoa duas vezes, mas facções diferentes somam ocorrências.
- O resumo é limpo antes de salvar: sem links, menções nem formatação. No máximo 140 caracteres.
- **A origem nunca sai do banco para as outras facções.** Só o dev vê quem registrou, na tela da contestação.
- Expira em **90 dias**. Uma tarefa diária às 4h10 marca os vencidos.
- **Contestação**: a pessoa recebe DM com o botão "Contestar" ou usa `/rede` em qualquer servidor. Pode contestar uma vez por registro.
  - A análise fica no **/dev › Rede**: remover, manter ou remover e bloquear a facção. Bloquear tira a facção da rede e apaga os registros dela.
  - O dev é avisado pelo webhook, e o /dev mostra o número de contestações pendentes.
- Tudo vai para a `auditoria`: entrar, sair, canal, registrar, retirar, contestar, decisões e bloqueios.

### Técnico
- Migração `003_rede.sql`:
  - tabela `rede_membros`;
  - tabela `rede_registros`, com índice por `user_id` e índice único (pessoa, facção) só nos registros vigentes;
  - tabela `rede_contestacoes`, com uma contestação por registro.
- O roteador aceita interação por **DM** só nas rotas marcadas com `dm: true`. Hoje só a contestação usa.
- Novo evento `guildMemberAdd`. A participação fica em cache de 60 s, então quem não está na rede não gasta consulta.
- Identidade: banner `banners/rede.jpg`, emoji `emoji/rede.png` (enviado sozinho no próximo start) e `logo/rede-selo.png`. Cor `#D946EF`.
- `npm test`: **182 interações** (antes 146), nenhum problema. Cobre o fluxo inteiro, inclusive vazamento de origem, limite diário, contestação por DM e bloqueio.

### Para subir
1. Commit e push na `main`. Banner, selo e emoji são lidos do GitHub.
2. Atualizar na Discloud. A migração roda sozinha e o comando `/rede` mais o "Expulsar" são publicados no start.
3. Política de privacidade do bot: acrescentar uma linha dizendo que a Rede guarda o ID do Discord, a categoria e o resumo por 90 dias, e como contestar.


---

## 02/12/2026: Promoção automática pronta (falta subir)

### Como funciona
- **Central › Promoção Automática** (Premium). Até 10 regras, mostradas na ordem da hierarquia.
- Cada regra vai de um cargo para outro (ex.: Soldado → Cabo) e tem metas:
  - horas de ponto em 30 dias;
  - farm validado em 30 dias;
  - nível de XP;
  - dias no servidor;
  - conduta: limpa (sem suspensão e sem advertência em 30 dias), só sem suspensão, ou não contar.
- **Todo dia às 12h** o bot confere a facção inteira. Busca os números de todos de uma vez (4 consultas no total, não uma por membro) e manda no canal da liderança um card por pessoa:
  - progresso em cada meta;
  - botões **Promover**, **Adiar 7 dias** e **Recusar** (com motivo).
- **Promover** faz, com um clique:
  - dá o cargo novo e tira o anterior (dá para manter os dois);
  - aplica a tag de cargo;
  - manda DM de parabéns;
  - publica no canal de anúncio, se estiver ligado.
- **Nunca promove sozinho.** Quem decide é a administração ou o cargo aprovador escolhido.
- Regras anti-repetição:
  - quem tem sugestão aguardando não recebe outra;
  - adiado volta em 7 dias;
  - recusado não volta para o mesmo cargo por 30 dias;
  - no máximo 15 cards por conferência.
- Se o membro sai do servidor, o card dele se fecha sozinho.

### Novidades que nenhum bot de facção tem
- **"Quem está perto":** lista quem já bateu as metas e quem está **quase lá** (75% ou mais), para a liderança cobrar. Nada é enviado.
- **Tela da regra:** ranking "mais perto de subir", com barra de progresso.
- **/perfil:** cada membro vê a **própria barra até o próximo cargo**, meta por meta. Gamificação sem esforço da liderança.
- **Anúncio público** da promoção, com as metas batidas: reconhecimento na frente de todos.
- **Dossiê:** mostra as últimas promoções.

### Técnico
- Migração `004_promocao.sql`: tabelas `promo_config`, `promo_regras` (uma regra por cargo de origem) e `promo_sugestoes` (histórico, com índice único "uma pendente por membro").
- A promoção é atômica. Se dois líderes clicarem juntos, só um promove. Se o cargo não puder ser entregue, a sugestão volta para pendente com a explicação.
- As decisões do card funcionam mesmo se o Premium vencer. O painel e a conferência diária exigem Premium.
- Arte nova: `banners/promocao.jpg` e `emoji/promocao.png` (insígnia: estrela + 2 divisas). Cor `#84CC16`.
- `npm test`: **216 interações**, nenhum problema.

## 02/12/2026: Boletim em imagem + Laboratório (subido junto com Rede e Promoção)

### Boletim em imagem
- Todo boletim (prévia, "Publicar agora" e o da segunda às 10h) agora sai com um **card em imagem no topo**, gerado na hora, e o resumo em texto embaixo.
- Botão novo **"Baixar cards (feed e story)"**: manda o **feed 1080×1350** (Instagram) e o **story 1080×1920** (story, TikTok, status) para a liderança postar nas redes.
- O card pega a **cor do ícone do servidor** sozinho. Mostra:
  - medidor do índice de saúde;
  - horas e farm, com a variação contra a semana anterior;
  - membros ativos e novos;
  - destaque da semana com a foto;
  - top 3 de farm (ou de horas, se não tiver farm).
- Motor: `src/ui/cartao.js` com `@napi-rs/canvas`. Só carrega na primeira imagem (+28 MB de RAM). Fontes Barlow (licença OFL) em `assets/fonts`, porque o servidor Linux não tem as fontes do Windows. As imagens só são baixadas do CDN do Discord, com limite de 5 s.
- Se a imagem falhar, o boletim em texto sai do mesmo jeito. Na segunda, os servidores são processados **um por vez**, para controlar a memória.
- Discloud: `RAM=200` (o plano passou de 200 MB).

### Laboratório (só dev)
- **/dev › Laboratório:** dispara **no canal em que você está** um exemplo de cada função nova, com o visual real:
  - Rede: alerta de entrada, ficha com alerta, aviso no privado;
  - Tribunal: card de expulsão;
  - Promoção: sugestão, anúncio público, parabéns no privado, barra no /perfil;
  - Boletim: a semana real deste servidor e os cards com dados de exemplo.
- Dá para escolher vários pelo menu, usar **"Rodar todos aqui"** ou **"Testar as DMs no meu privado"**.
- Segurança dos testes:
  - os dados são de exemplo;
  - **todos os botões vêm desligados**;
  - **ninguém é mencionado**;
  - nada é gravado no banco;
  - cada post leva o carimbo "🧪 Laboratório • só um teste".
- Para tornar isso possível, os cards viraram funções exportadas e reaproveitáveis: `rede.cardAlerta`/`cardAvisoDM`, `tribunal.cardPunicao`, `rh.fichaCard`, `promocao.cardSugestao`/`cardAnuncio`/`cardParabens`.
- `npm test`: **222 interações**, nenhum problema (cobre prévia com imagem, cards feed + story, publicação com imagem, o lab postando tudo desligado e sem menção, e o lab bloqueado para quem não é dev).

### Para subir
1. Na Discloud, atualizar o app pelo GitHub (ou enviar o zip). As migrações 003 e 004 rodam sozinhas na largada.
2. Conferir no /dev se a RAM ficou abaixo de 200 MB depois do primeiro boletim em imagem.
3. Política de privacidade do bot: acrescentar uma linha sobre a Rede KodaFive (registro de ID + motivo por 90 dias, com contestação).

## 02/12/2026: Interfaces v3 (painéis em imagem + linguagem visual nova)

Prévia aprovada: `design/previa-v3.html` e `design/previa/*.png`.

### O que mudou
- **Bate-Ponto (painel público):**
  - quadro ao vivo em imagem com até 8 pessoas em serviço (foto, tempo de cada uma), "hoje" contra ontem no mesmo horário e gráfico das horas dos 7 dias;
  - embaixo, uma linha com o total da semana contra a anterior e quem lidera;
  - botões novos: "Entrar em serviço", "Sair", "Minhas horas" e **"Ranking"** (público, mostra a sua posição).
- **/perfil:** virou um **cartão de jogador**:
  - anel de nível, patente, 3 números e conquistas;
  - **abas** Perfil, Conquistas, Histórico e Ranking;
  - "Rumo a @cargo" com **barra viva em degradê** (emojis do app);
  - selos coloridos e uma frase dizendo o que falta.
  - O histórico de outro membro mostra ponto, farm e promoções, nunca punições.
- **Conquistas automáticas** (ninguém configura): 🔥 dias seguidos de ponto, 📦 top 3 farm da semana, ⏱️ 40 h no mês, 🏅 top 3 de XP, ⚖️ ficha limpa (30 dias sem punição), 🎖️ veterano (6 meses).
- **Promoção (painel da liderança):** abre na **escada da facção** em imagem: cargos em ordem de hierarquia, membros em cada um, fotos de quem já bateu as metas e quem está quase lá.
  - Abas: Escada, Regras (ajustes), Quase lá e Histórico de decisões.
  - **"Revisar os N prontos"** lista os pendentes com botão que leva direto ao card de cada um.
  - Sem regras, mostra um estado vazio com "Criar primeira regra".
  - Avisa se falta canal ou se está desligado.
- **Laboratório:** ganhou os 3 painéis novos (Bate-Ponto ao vivo, cartão do /perfil, escada).
- **/dev:** linha "🖼️ Imagens" com o número feito, a fila e quantas saíram em texto.

### Robustez (centenas de servidores)
- `src/ui/paineis.js`:
  - **fila global** com 2 desenhos por vez, fila máxima de 40 e 12 s de limite por desenho;
  - pedidos iguais em andamento são juntados;
  - prioridade para quem está esperando (/perfil, painel aberto) sobre o painel ao vivo;
  - avatares em cache de 150 por 30 min, baixados só do CDN do Discord.
- **Qualquer falha na imagem vira a versão em texto**: o painel nunca quebra. Os testes forçam isso nos 3 painéis.
- O painel ao vivo do ponto, com a fila cheia, **espera e tenta de novo** (3 vezes, de 10 em 10 s) antes de sair em texto. Cada atualização fica protegida por try/catch.
- Teste de carga: **300 servidores ao mesmo tempo**, zero falhas, pico de **129 MB**, o excedente saiu em texto.
- Edição de mensagem: os anexos antigos saem quando a tela nova não usa nenhuma imagem anexada. O card do farm com print, editado ao invalidar, **mantém** o print (`trocaDeAnexos` em `ctx.js` e `publicarOuEditar`).
- Dias do gráfico agrupados no Node pelo horário de Brasília. Não depende do fuso do banco.
- Escada guardada 60 s por servidor e apagada a cada decisão ou mudança de regra.
- Emojis novos: `bar_[v|r|g|o][i|m|f]` e `dot_verde/amarelo/vermelho`, gerados por `design/emoji-barra.js` e enviados sozinhos na largada. Sem eles, a barra cai para a versão em texto.
- `npm test`: **241 interações**, nenhum problema.

## 02/12/2026: Visual novo em TODOS os painéis (topo vivo)
Pedido do dono depois de ver o Recrutamento antigo: levar o visual novo para o bot inteiro, direto, sem prévia.

### Topo vivo (`src/ui/topo.js` + `paineis.topo`)
- Cada painel de administração abre com uma faixa em imagem 1500×500 na cor do módulo:
  - ícone do módulo (ou o **medidor da nota** na Central e no Índice de Saúde);
  - nome da facção, título, frase curta;
  - **até 4 números reais** do servidor (com 3, o último ocupa a linha toda; com 1, fica grande no meio);
  - **barra de configuração em segmentos** ("CONFIGURAÇÃO 2/3" ou "CONFIGURAÇÃO COMPLETA").
- Faltou configurar algo: a frase vira **"Para funcionar, falta: …"** e o mesmo aviso aparece em texto, com selo vermelho, embaixo da imagem.
- Campos de canal/cargo vazios mostram **🔴 falta escolher** em vez de "não definido".
- Módulos: Central, Recrutamento, Farm, Tribunal, Plantão, Rede, Patentes, Tags, Alerta, Expurgo, Respostas, Diplomacia, Sugestões, Saúde, Organograma, Boletim e Premium.
- **Central:**
  - nota de saúde no medidor;
  - números: em serviço agora, fichas aguardando, farm do ciclo e punições em 30 dias;
  - lista do que falta, com **botões "Configurar …"** que abrem direto o módulo pendente.
- **Recrutamento (admin):**
  - números: aguardando, aprovados em 30 dias, taxa de aprovação e tempo médio de resposta;
  - **fila das fichas** que estão esperando.
- **Alistamento público:** sem banner próprio, vira um **cartão com o emblema do servidor**, título grande, 3 passos e o selo da Rede quando a facção participa. Com banner próprio, continua usando o banner.
- **Vitrine do Farm:** imagem com as metas, as barras de progresso e o **pódio do ciclo com fotos**. Atualiza com espera e nova tentativa quando a fila está cheia, igual ao Bate-Ponto. As barras em texto viraram barra viva.

### Robustez
- **JPEG 90 em vez de PNG** nos painéis: ~90 KB em vez de ~600 KB, e 5× mais rápido de gerar.
- **Memória da tela liberada logo após gerar** (`entregar` em `paineis.js` e no cartão do boletim). 40 imagens seguidas: pico de **164 → 73 MB**.
- Fila de desenho subiu de 40 para **120** pedidos.
- Carga de 300 servidores ao mesmo tempo: **122 com imagem em 1,8 s**, o resto em texto, **zero erros**, pico de **95 MB**. Antes: 42 com imagem, pico de 179 MB.
- Imagem pronta guardada 90 s (no máximo 40), só quando os dados são **idênticos**. Número mudou, imagem nova.
- Canal sem a permissão **Anexar arquivos**: o alistamento e a vitrine saem na versão sem imagem, em vez de falhar. A mensagem de erro cita as 3 permissões.
- Teste pegou e corrigiu um caso: cargo sem lista de membros em cache derrubava o painel do Alerta. Agora mostra "—".
- **Laboratório:** novos testes para a Central, o cartão de alistamento, a vitrine do farm e o Índice de Saúde.
- `npm test`: **249 interações**, nenhum problema. Os testes cobrem imagem, queda para texto e canal sem permissão de anexo.

## Ponte de Comando, inativos e aviso de vencimento (05/12/2026)

### Painel do dev → Ponte de Comando (`/dev`)
- 5 abas: **Ponte** (visão geral), **Frota** (servidores), **Premium**, **Módulos** e **Sistema**.
- **Ponte:** imagem com status (ping, RAM, tempo no ar), 4 números (servidores, membros, Premium, ativos em 7 dias), gráfico de interações dos últimos 14 dias e os módulos mais usados; texto de "hoje" e **Alertas** (Premium vencendo, quem não renovou, contestações da Rede, erros, falhas de imagem, poucas chaves, mais saídas que entradas).
- **Frota:** lista com uso em 30 dias, último uso e Premium; ordenar por membros, mais ativos, novos, parados ou Premium; ficha de cada servidor (uso por módulo, últimas ações da administração, dar/remover Premium, backup); página **Saíram do bot** (quanto tempo ficou, se saiu com Premium).
- **Premium:** vencem em 7 dias (com ✉️ quando o dono já foi avisado), venceram e não renovaram em 30 dias, últimas ativações, botão para avisar vencimentos na hora.
- **Módulos:** ranking em imagem de 7, 30 ou 90 dias, % dos servidores ativos que usam cada módulo e lista dos módulos sem uso.
- **Sistema:** RAM, heap, latência do banco, interações e média de tempo, lentas, fila de imagens, tamanho das tabelas, última execução de cada tarefa agendada e os últimos erros.
- Métricas novas: `core/uso.js` conta o uso de cada módulo em memória (pelo roteador) e grava 1x por minuto em `uso_modulos` (180 dias); `servidores_hist` guarda entrada e saída do bot. Migração `006_metricas.sql`.

### Expurgo → Ver inativos (Premium)
- Lista de quem está sem bater ponto há 3, 7, 15, 30 ou 60+ dias (imunes ficam fora), do mais sumido ao menos, 5 por página.
- Por membro: **Avisar por DM** (1 vez a cada 24 h; conta como aviso do expurgo automático) e **Expurgar** (com confirmação, DM ao membro e cartão no canal de registro). Botão **Avisar todos**.

### Premium → aviso de vencimento
- 3 dias antes de vencer, o dono do servidor recebe uma DM com **Renovar com chave** e **Adquirir Premium**. Uma vez por validade (`vip_aviso_para`): renovou, vale de novo.
- A renovação pela DM só funciona para o dono daquele servidor e soma ao tempo que resta.
- `npm test`: **293 interações**, nenhum problema.
