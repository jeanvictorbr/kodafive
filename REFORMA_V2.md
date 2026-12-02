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
