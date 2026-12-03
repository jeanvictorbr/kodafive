# KodaFive: plano das funções novas (pedido do dono em 03/12/2026)

Objetivo: ser o melhor bot do nicho de facção FiveM. Tudo só dentro do Discord, sem IA, para leigo usar.
Regra de trabalho: **uma função por vez**, só passa para a próxima quando a anterior estiver pronta, testada no
teste de fumaça, testada no Discord de verdade (Laboratório) e aprovada pelo dono.

## Padrão de qualidade (vale para todas)
1. **Nunca derruba o bot.** Erro de configuração ou de permissão vira aviso amigável dizendo o que fazer.
2. **Centenas de servidores:** nada de laço que chama a API por servidor sem limite; filas com trava no banco;
   cache; trabalho pesado em fila global com limite de quantas obras rodam ao mesmo tempo.
3. **Nada some sem volta:** tudo que mexe no servidor grava o "antes" e tem **Desfazer**. Apagar de verdade só
   com confirmação digitada.
4. **Prévia antes de agir:** o usuário vê o resultado (em imagem) antes de qualquer mudança.
5. **Permissão certa na hora certa:** antes de agir, o bot confere o que falta e mostra o botão que libera
   (reautorização com as permissões a mais). Nunca Administrador.
6. **Discord atual:** Components V2, modais com caixas, escolha única e upload, menus nativos de canal/cargo,
   convites com cargo (2026), contagem por cargo, permissões calculadas.
7. **Pronto quando:** `npm test` passa com casos novos, roteiro manual feito no Laboratório, diário atualizado.

## Ordem combinada
| # | Função | Premium? | Situação |
|---|---|---|---|
| 1 | **Arquiteto** (cria o servidor da facção já configurado) | essencial grátis, modelos extras Premium | **planejando** |
| 2 | **Auto-Configuração** (lê o servidor que já existe e liga o bot nele) | grátis | a fazer |
| 3 | **Reforma Visual** (renomeia tudo num estilo, com antes/depois) | Premium | a fazer |
| 4 | **Código da Facção** (exporta/importa o layout por código) | importar grátis, exportar Premium | a fazer |
| 5 | **Backup** (cópia diária da estrutura e da configuração, restaurar com prévia) | manual grátis, diário Premium | a fazer |
| 6 | **Braço Direito** (resumo diário da liderança com botões de resolver) | Premium | a fazer |
| 7 | **Piloto Automático** (regras "se… então…" montadas no clique) | Premium | a fazer |
| 8 | **Rastreador de Convites e Parceiros** (de onde cada membro veio) | básico grátis, relatório Premium | a fazer |

As funções 1 a 5 usam o **mesmo motor** (a "Planta"), feito uma vez só no passo 1. Por isso o Arquiteto vem primeiro
e precisa sair perfeito: o resto se apoia nele.

---

## 1. ARQUITETO (detalhado)

### O que o usuário vê
1. `/kodafive` › **Arquiteto** (ou botão "Montar meu servidor" na Central quando a implantação está no começo).
2. **Tela inicial:** "Monte o servidor da sua facção em 1 minuto". Três caminhos:
   - **Modelo pronto** (escolhe o tipo e pronto),
   - **Personalizar** (perguntas rápidas),
   - **Descrever** (escreve do seu jeito; o bot entende palavras-chave, sem IA).
3. **Perguntas** (modal com escolha única e caixas, recurso novo do Discord):
   - Tipo: Facção do crime, Máfia, Gangue/Pista, MC/Motoclube, Polícia, Hospital/SAMU, Mecânica, Empresa/Org legal.
   - Tamanho: até 20, 20 a 60, 60 a 150, mais de 150 (muda quantidade de canais e de cargos).
   - Módulos (caixas): Recrutamento, Bate-ponto, Farm, Tribunal, Plantão, Diplomacia, Sugestões, Organograma.
   - Estilo dos nomes: `💰・baú`, `┃baú`, `【baú】`, `baú` simples (prévia de cada um no rótulo).
   - Hierarquia: lista de cargos um por linha (vem preenchida conforme o tipo; o usuário só ajusta).
4. **Modo de obra** (escolha única, com explicação curta):
   - **Somar:** mantém tudo e só cria o que falta. Reaproveita canal/cargo com nome parecido.
   - **Reorganizar:** mantém, mas renomeia, move e acerta permissões do que reconheceu + cria o que falta. Não apaga.
   - **Começar do zero:** cria tudo novo e **guarda o antigo** numa categoria "🗄️ ARQUIVO" escondida.
     Apagar o arquivo de verdade é outro botão, com confirmação digitada, liberado depois de 24 h.
5. **Prévia em imagem:** a barra lateral do Discord desenhada como vai ficar, com cores:
   verde = novo, amarelo = alterado, cinza = mantido, vermelho riscado = vai para o arquivo.
   Ao lado: lista de cargos com cor e ordem, e o resumo "cria 14 canais, 8 cargos, renomeia 5, arquiva 0".
   Botões: **Construir**, **Trocar estilo**, **Ver permissões** (quem vê o quê, em tabela), **Voltar**.
6. **Construção ao vivo:** painel que se atualiza (barra de progresso, etapa atual, tempo estimado) e botão
   **Pausar/Cancelar**. Continua sozinha se o bot reiniciar no meio.
7. **Fim:** "Servidor pronto". Mostra o que foi feito, o que **já ficou configurado no bot** (canais e cargos
   ligados aos módulos, painéis publicados) e os botões **Desfazer tudo**, **Abrir Central**, **Ajustar algo**.

### Estúdio de Estilo (pedido do dono em 03/12: "inúmeras opções, com a nossa cara")
Tudo editável e com a prévia redesenhada a cada mudança:
- **Estilos prontos** (Clássico, Neon, Minimal, Elegante, Pista, Militar) como ponto de partida, e **ajuste fino** de cada item:
  - **Fonte das letras:** normal, 𝗻𝗲𝗴𝗿𝗶𝘁𝗼, 𝘪𝘵á𝘭𝘪𝘤𝘰, 𝐬𝐞𝐫𝐢𝐟𝐚𝐝𝐚, 𝓮𝓼𝓬𝓻𝓲𝓽𝓪, 𝖌ó𝖙𝖎𝖈𝖆, 𝕕𝕦𝕡𝕝𝕒, 𝚖𝚘𝚗𝚘, ᴠᴇʀsᴀʟᴇᴛᴇ (fontes especiais tiram acento).
  - **Separador** entre emoji e nome: `・ ┃ │ ︱ » ➜ ⟩ ✦`, espaço ou nenhum.
  - **Junção das palavras** nos canais de texto: hífen, ponto `・`, sublinhado ou espaço (truque de caractere invisível).
  - **Emojis:** coloridos (um por canal), símbolos discretos (✦ ◆ ▸), ou sem emoji; antes ou depois do nome.
  - **Maiúsculas:** minúsculas, Primeira Maiúscula ou TUDO MAIÚSCULO (o Discord força minúsculas em canal de texto com
    fonte normal; a prévia mostra exatamente como fica).
  - **Moldura das categorias:** `NOME`, `【 NOME 】`, `─── NOME ───`, `⌈ NOME ⌋`, `꒰ NOME ꒱`, `「 NOME 」`, `✦ NOME ✦`, `▸ NOME`, `╭ NOME ╮`.
  - **Cargos:** moldura própria (`「 Patrão 」`, `⌈ Patrão ⌋`, `• Patrão`, `✦ Patrão`), fonte igual à dos canais ou normal,
    numeração da hierarquia (`01 • Patrão`) e **paleta de cores** (Fogo, Gelo, Neon, Ouro, Militar, Sangue, Monocromático,
    Arco-íris, ou cor única), em degradê do topo para baixo.
- **Facção:** nome, tipo, tamanho, nomes dos cargos de acesso (ex.: "Família" e "Liderança"), hierarquia livre.
- **Canais:** renomear qualquer um, tirar, adicionar canal de texto ou voz em qualquer categoria, quantidade de salas de voz.
- O rascunho fica salvo por servidor: dá para fechar e continuar depois.

### O que fica pronto sem o usuário mexer
- Cargos da hierarquia (do topo para baixo) + Recruta, Suspenso, Recrutador, Tribunal, Plantão, Alerta.
- Categorias e canais por módulo escolhido, com permissões: visitante só vê recrutamento; recruta vê o básico;
  membro vê a facção; liderança tem a área privada; logs só para liderança.
- Configuração do bot preenchida (`canal_rh_id`, `cargo_aprovado_id`, `canal_ponto_id`, `ponto_msg_canal_id`,
  `canal_log_farm_id`, `canal_vitrine_farm`, `canal_log_tribunal_id`, `cargo_tribunal_id`, `cargo_suspenso_id`,
  `plantao_msg_canal_id`, `cargo_plantao_id`, `boletim_canal_id`, `organograma_canal_id`, etc.).
- Painéis publicados nos canais certos (ficha, ponto, farm, plantão, organograma, diplomacia, sugestões).
- Mensagem de boas-vindas no canal de início explicando como funciona a facção.
- Checklist da Central em 8/8.

### Motor "Planta" (base das funções 1 a 5)
- **Planta** = JSON com `cargos[]`, `categorias[]` (com `canais[]`), regras de permissão por *papel*
  (visitante, recruta, membro, liderança, equipe do módulo), e `ligacoes` (qual canal/cargo vai em qual coluna da
  configuração e qual painel publicar). Modelos ficam em `src/arquiteto/modelos/*.js`.
- **Leitor:** fotografa o servidor atual (cargos, canais, permissões) numa Planta. Usado por Prévia, Auto-Config e Backup.
- **Casador:** liga itens da Planta a itens existentes: primeiro pela configuração atual do bot (id), depois pelo nome
  normalizado (sem emoji, acento, separadores; sinônimos: "baú/cofre", "ponto/bate-ponto", "recrutamento/rec/ficha").
- **Diferença:** gera a lista de ações (`criar`, `renomear`, `mover`, `permissao`, `arquivar`) conforme o modo.
- **Pedreiro (executor):**
  - Obra salva no banco (`arquiteto_obras`: estado, passo atual, ações, **registro do antes**), um passo por vez.
  - Retoma depois de reinício; trava por servidor (uma obra por vez); fila global com no máximo 2 obras simultâneas
    (o resto espera com "na fila, posição N").
  - Ritmo seguro (pausa curta entre chamadas; o discord.js já respeita o limite do Discord).
  - Cada ação conferida: se o item foi apagado/mudado por alguém no meio, pula e anota.
  - **Desfazer** usa o registro do antes: apaga só o que **ele** criou, devolve nomes, posições e permissões.
- **Checagem antes de começar (nada é tentado se falhar):**
  - Permissões **Gerenciar canais** e **Gerenciar cargos**; sem elas, botão "Liberar permissões do Arquiteto"
    (convite de reautorização com essas duas a mais).
  - Cargo do bot **acima** dos cargos que ele vai mexer (aviso com instrução de arrastar).
  - Limites do Discord: 500 canais, 50 por categoria, 250 cargos; a prévia mostra se vai estourar.
  - Permissões que o bot não tem não podem ir em sobrescrita: a Planta só usa permissões que o bot possui
    (as demais caem fora com aviso, em vez de erro 50013).
  - Canais do sistema/Comunidade (regras, atualizações) nunca são mexidos.
- **Prévia em imagem:** `src/ui/planta.js` com `@napi-rs/canvas` (mesma linha visual do topo vivo), várias
  imagens se a árvore for grande (galeria até 10), JPEG para ficar leve.

### Pronto para levar ao Koda (pedido do dono em 03/12)
O Koda principal (koda-bot) tem um "Arquiteto" antigo com IA que não funciona mais. Este vai substituí-lo depois de
pronto no KodaFive. Por isso:
- `src/arquiteto/` é **independente do KodaFive**: não importa `kit`, `theme`, `config` nem módulos. Recebe o `guild`
  do discord.js e um **adaptador** com o que muda de bot para bot: `{ salvarObra, lerObra, ligar(planta, ids), log }`.
- Ficam no KodaFive só: o adaptador (`src/modules/arquiteto.js`), as telas e as `ligacoes` dos modelos.
- Os modelos de facção podem ganhar no Koda os modelos dele (loja, comunidade, tickets) sem mexer no motor.
- Ao levar: copiar a pasta, escrever o adaptador do Koda (tabelas `guild_settings`), telas no visual v2 do Koda, e a
  mesma bateria de testes.

### Entender texto sem IA ("Descrever")
- Dicionário de palavras-chave → tipo, tamanho e módulos ("tráfico", "biqueira" → crime; "farm", "baú" → Farm;
  "hospital", "samu" → Hospital; números → tamanho). Mostra **o que entendeu** em caixas já marcadas, e o usuário
  confirma ou ajusta. Nunca age direto pelo texto.

### Passos de construção
1. Planta: formato, 8 modelos, validador (limites, nomes ≤ 100, sem duplicados).
2. Leitor + Casador + Diferença (só leitura, sem mexer em nada) + testes com servidores falsos variados.
3. Prévia em imagem + telas (início, perguntas, descrição, modo, prévia, permissões).
4. Pedreiro com obra salva, fila global, retomada, cancelar e desfazer.
5. Ligações: grava a configuração e publica os painéis reaproveitando as rotas `publicar_ok` dos módulos.
6. Checagens de permissão/hierarquia/limites + convite de reautorização.
7. Teste de fumaça: servidor vazio, servidor bagunçado (150 canais), servidor com canais de Comunidade, bot sem
   permissão, cargo do bot baixo, reinício no meio, desfazer, dois servidores ao mesmo tempo.
8. Teste real no Laboratório (servidor descartável), ajustes, aprovação do dono, commit, Discloud.

### Diário do Arquiteto
**03/12/2026 — passos 1 a 7 feitos (só no teste, ainda não no Discord de verdade).**
- Arquivos do motor (sem nada do KodaFive, prontos para o Koda): `src/arquiteto/` `estilos.js`, `modelos.js`,
  `planta.js`, `leitor.js`, `casador.js`, `diferenca.js`, `previa.js`, `pedreiro.js`. Tudo o que é do bot entra no
  pedreiro pelo **adaptador** `{ salvar, carregar, ativas, sinal, ligar, desligar, publicar, boasVindas, aoProgresso, aoFim, log }`.
- Lado KodaFive: `src/modules/arquiteto.js` (telas, rotas, adaptador, `/arquiteto`, item no menu da Central),
  `src/repo/arquiteto.js` (rascunho e obras), `src/ui/plantaImg.js` (prévia em imagem), migração `005_arquiteto.sql`.
- Telas: Início (modelo pronto / Descrever / Personalizar / continuar rascunho / última obra / aviso de permissão) →
  Estúdio (prévia em imagem + tipo + estilo pronto + modo + Facção e cargos + Módulos + Canais + Ajuste fino + Quem vê)
  → Construir (resumo do que vai acontecer; modo zero pede digitar ZERO) → Obra ao vivo (barra, passo atual, pausar,
  continuar, cancelar e desfazer, "me dar o cargo de líder"; Desfazer por 7 dias pede digitar DESFAZER).
- Ajuste fino: 10 seletores (fonte, separador, entre palavras, letras, emoji, moldura da categoria, moldura dos
  cargos, fonte nos cargos, numeração, paleta) + cor única. Cada opção mostra o nome já transformado.
- Ligações: cada módulo ganhou `publicarEm(guild, canal)` (rh, ponto, farm, plantao, organo, aliancas, sugestoes) e
  o botão "Publicar" de cada um passou a usar a mesma função. O Arquiteto grava as colunas da configuração e guarda
  o valor anterior delas (inclusive o id das mensagens dos painéis) para o Desfazer.
- Premium: o Arquiteto inteiro é grátis; os módulos Premium (organograma, diplomacia, sugestões, boletim) só entram
  na planta com Premium. "Modelos extras Premium" ficam para quando houver mais modelos (no Koda, por exemplo).
- Segurança: precisa de **Gerenciar canais** (não estava no convite). Sem ela, a tela mostra o botão de autorizar
  de novo só neste servidor (`CONVITE | ManageChannels`, nunca Administrador). Permissões nos canais só com o que o
  bot tem. Canais de regras/atualizações da Comunidade nunca são mexidos. Nada é apagado: o modo zero guarda os
  canais antigos em categorias **ARQUIVO** escondidas (50 por categoria) e só tira categorias que ficaram vazias.
- Fila: no máximo 2 obras ao mesmo tempo no bot todo, uma por servidor; a obra é salva a cada passo e continua
  sozinha depois de um reinício (tarefa `arquiteto.arquiteto-retomar`). Tela ao vivo por 14 min; depois avisa por DM.
- Teste novo `tests/arquiteto.js` (entra no `npm test`): Discord simulado que cria/edita/apaga de verdade, com 14
  cenários — todas as telas, as 59 opções do ajuste fino, servidor vazio, "rodar de novo não muda nada", desfazer,
  modo zero com 150 canais + Comunidade + cargo acima do bot, reorganizar reaproveitando, bot sem permissão,
  pausar + reinício, cancelar no meio, dois servidores ao mesmo tempo, descrever e personalizar.
- Achado no teste e corrigido: o nome sugerido vinha "Nossa Facção" (padrão do banco); agora usa o nome do servidor.
- Fontes especiais (negrito, gótica etc.) tiram o acento ("ações" → "acoes"): essas letras não existem acentuadas
  no Unicode. Na fonte normal o acento fica. Dá para testar acento combinado (𝗮́) no Laboratório se o dono quiser.

**Falta:**
1. Fontes Noto na Discloud (emoji e letras especiais na imagem): pedir permissão ao dono para baixar.
2. Teste real no Laboratório: conferir no Discord de verdade (a) o espaço fino nos nomes de canal, (b) a ordem dos
   cargos com `setPositions`, (c) o tempo de uma obra grande com o limite de velocidade do Discord, (d) a tela ao vivo.
3. Aprovação do dono → commit → Discloud.

---

## 2. Auto-Configuração (resumo)
Lê o servidor (Leitor) e usa o Casador para propor: "achei estes canais e cargos para estes módulos". O usuário
confirma em uma tela com menus nativos já preenchidos (pode trocar um por um) e um botão "Salvar tudo". Não cria nem
renomeia nada. Aparece sozinha quando o bot entra num servidor que já tem estrutura.

## 3. Reforma Visual (resumo)
Só renomeia (e opcionalmente reordena) seguindo um estilo, com prévia antes/depois e Desfazer. Usa Pedreiro + Diferença
com ações de `renomear` apenas.

## 4. Código da Facção (resumo)
Exporta a Planta (sem ids, sem nomes de pessoas) para o banco e gera `KF-XXXX-XXXX`. Importar = Arquiteto com a Planta
do código. Galeria opcional de layouts públicos mais usados.

## 5. Backup (resumo)
Planta do servidor + configuração do bot, guardada no banco (manual; diário no Premium, 7 cópias). Restaurar = prévia de
diferença e Pedreiro recria o que sumiu e **religa a configuração** aos ids novos. Não restaura mensagens.

## 6. Braço Direito (resumo)
Resumo diário no horário escolhido, para quem a liderança escolher, por DM (se fechada, num canal privado): fichas
paradas, quem merece promoção, sumidos, metas atrasadas, suspensões vencendo. Cada item com botão de resolver ali.

## 7. Piloto Automático (resumo)
Regras montadas por menus: **gatilho** (dias sem ponto, meta não batida, entrou no servidor, ganhou cargo, ficha
aprovada) → **condição** (cargo, tempo) → **ação** (avisar por DM, dar/tirar cargo, mandar para análise, registrar).
Modo simulação antes de valer, limite de ações por hora, registro de tudo e Desfazer.

## 8. Rastreador de Convites e Parceiros (resumo)
Liderança cria convites nomeados ("Parceiro X", "Recrutador Y", "TikTok") pelo bot. Quem entra fica salvo com a origem;
no recrutamento a ficha mostra "veio por: Parceiro X". Ranking por origem (quantos entraram, quantos ficaram, quantos
viraram membro). Usa convite com cargo (2026) quando a facção quiser já dar cargo de origem. Precisa de
**Gerenciar servidor** para ler os convites; entrada ambígua (dois convites ao mesmo tempo) vira "origem incerta" em vez
de chutar.
