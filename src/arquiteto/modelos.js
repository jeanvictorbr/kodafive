// Modelos de facção do Arquiteto: o que cada tipo de facção recebe (cargos, categorias, canais).
// Só dados. `liga` diz em qual configuração do bot o canal/cargo entra; `painel` diz qual painel publicar nele.
// Quem vê:  todos | membros | lideranca     Quem escreve: todos | ninguem (só o bot e a liderança)

const TIPOS = {
  crime: {
    rotulo: 'Facção do crime', emoji: '🔫', descricao: 'Tráfico, morro, biqueira',
    hierarquia: ['Patrão', 'Gerente', 'Frente', 'Soldado', 'Vapor'], acesso: { membro: 'Família', lideranca: 'Liderança' },
    palavras: ['crime', 'trafico', 'tráfico', 'morro', 'biqueira', 'boca', 'favela', 'comando', 'facção', 'faccao', 'cv', 'tcp', 'pcc'],
  },
  mafia: {
    rotulo: 'Máfia', emoji: '🍷', descricao: 'Famiglia, negócios e respeito',
    hierarquia: ['Don', 'Consigliere', 'Caporegime', 'Soldato', 'Associato'], acesso: { membro: 'Famiglia', lideranca: 'Conselho' },
    palavras: ['mafia', 'máfia', 'famiglia', 'cosa', 'don', 'yakuza', 'cartel', 'bratva'],
  },
  gangue: {
    rotulo: 'Gangue / Pista', emoji: '🔥', descricao: 'Bonde, rua e corre',
    hierarquia: ['Chefe', 'Braço Direito', 'Linha de Frente', 'Membro', 'Novato'], acesso: { membro: 'Bonde', lideranca: 'Cabeças' },
    palavras: ['gangue', 'gang', 'pista', 'bonde', 'rua', 'grove', 'ballas', 'vagos', 'quebrada'],
  },
  mc: {
    rotulo: 'MC / Motoclube', emoji: '🏍️', descricao: 'Moto, estrada e irmandade',
    hierarquia: ['Presidente', 'Vice-Presidente', 'Sargento de Armas', 'Membro', 'Prospect'], acesso: { membro: 'Irmandade', lideranca: 'Diretoria' },
    palavras: ['mc', 'moto', 'motoclube', 'motoqueiro', 'biker', 'lost', 'hells', 'estrada'],
  },
  policia: {
    rotulo: 'Polícia', emoji: '🚓', descricao: 'PM, Civil, Federal, Rota',
    hierarquia: ['Comandante', 'Capitão', 'Tenente', 'Sargento', 'Soldado'], acesso: { membro: 'Efetivo', lideranca: 'Comando' },
    palavras: ['policia', 'polícia', 'pm', 'pmesp', 'civil', 'federal', 'pf', 'prf', 'rota', 'bope', 'gtm', 'choque', 'dpm', 'lspd', 'sheriff'],
    nomes: { acoes: 'operações', farm: 'metas da semana', 'farm-log': 'registro de metas', geral: 'central' },
  },
  hospital: {
    rotulo: 'Hospital / SAMU', emoji: '🚑', descricao: 'Médicos, socorro e plantão',
    hierarquia: ['Diretor', 'Médico Chefe', 'Médico', 'Enfermeiro', 'Socorrista'], acesso: { membro: 'Equipe', lideranca: 'Diretoria' },
    palavras: ['hospital', 'samu', 'medico', 'médico', 'ems', 'paramedico', 'enfermagem', 'saude', 'saúde'],
    nomes: { acoes: 'atendimentos', farm: 'metas da semana', 'farm-log': 'registro de metas' },
  },
  mecanica: {
    rotulo: 'Mecânica', emoji: '🔧', descricao: 'Oficina, tunagem e reboque',
    hierarquia: ['Dono', 'Gerente', 'Mecânico Chefe', 'Mecânico', 'Aprendiz'], acesso: { membro: 'Equipe', lideranca: 'Gerência' },
    palavras: ['mecanica', 'mecânica', 'oficina', 'tunagem', 'reboque', 'bennys', 'customs', 'garagem'],
    nomes: { acoes: 'serviços', farm: 'metas da semana', 'farm-log': 'registro de metas' },
  },
  empresa: {
    rotulo: 'Empresa / Org legal', emoji: '💼', descricao: 'Loja, restaurante, jornal, transporte',
    hierarquia: ['CEO', 'Diretor', 'Gerente', 'Funcionário', 'Estagiário'], acesso: { membro: 'Equipe', lideranca: 'Diretoria' },
    palavras: ['empresa', 'loja', 'restaurante', 'bar', 'jornal', 'taxi', 'táxi', 'transportadora', 'advocacia', 'imobiliaria', 'org', 'burger'],
    nomes: { acoes: 'serviços', farm: 'metas da semana', 'farm-log': 'registro de metas' },
  },
};

const TAMANHOS = {
  p: { rotulo: 'Até 20 membros', vozes: 1, extras: [] },
  m: { rotulo: '20 a 60 membros', vozes: 2, extras: ['acoes'] },
  g: { rotulo: '60 a 150 membros', vozes: 3, extras: ['acoes', 'midia'] },
  xg: { rotulo: 'Mais de 150 membros', vozes: 4, extras: ['acoes', 'midia', 'treino'] },
};

// Módulos que o Arquiteto pode ligar (chave = módulo do KodaFive)
const MODULOS = {
  rh: { rotulo: 'Recrutamento', descricao: 'Ficha pública e análise privada', padrao: true },
  ponto: { rotulo: 'Bate-ponto', descricao: 'Painel ao vivo e relatórios', padrao: true },
  farm: { rotulo: 'Metas de farm', descricao: 'Vitrine pública e registro das entregas', padrao: true },
  tribunal: { rotulo: 'Tribunal', descricao: 'Registro de punições e cargo de suspenso', padrao: true },
  plantao: { rotulo: 'Escala de plantão', descricao: 'Quem cobre cada horário', padrao: false },
  organo: { rotulo: 'Organograma', descricao: 'Hierarquia viva da facção', padrao: true, premium: true },
  aliancas: { rotulo: 'Diplomacia', descricao: 'Alianças e rivais', padrao: false, premium: true },
  sugestoes: { rotulo: 'Sugestões', descricao: 'Caixa de ideias com análise', padrao: false, premium: true },
  boletim: { rotulo: 'Boletim semanal', descricao: 'Relatório toda segunda', padrao: false, premium: true },
};

// Canais. `chave` é estável (o Casador e o Backup usam). `mod` = só entra se o módulo foi escolhido.
// `extra` = só entra se o tamanho pedir. `sinonimos` ajudam a reconhecer o canal que já existe.
const CATEGORIAS = [
  { chave: 'inicio', nome: 'início', emoji: '📢', ve: 'todos', canais: [
    { chave: 'regras', nome: 'regras', emoji: '📜', escreve: 'ninguem', topico: 'Regras da facção. Leia antes de tudo.', sinonimos: ['regra', 'rules', 'regulamento', 'leis', 'conduta'] },
    { chave: 'comece', nome: 'comece aqui', emoji: '👋', escreve: 'ninguem', topico: 'Como funciona a facção e por onde começar.', sinonimos: ['boas vindas', 'bem vindo', 'welcome', 'inicio', 'start', 'entrada'], boasVindas: true },
    { chave: 'avisos', nome: 'avisos', emoji: '📣', tipo: 'anuncio', escreve: 'ninguem', topico: 'Comunicados oficiais da liderança.', sinonimos: ['aviso', 'anuncio', 'anuncios', 'comunicados', 'noticias', 'novidades'] },
  ] },
  { chave: 'recrutamento', nome: 'recrutamento', emoji: '📝', ve: 'todos', mod: 'rh', canais: [
    { chave: 'ficha', nome: 'faça sua ficha', emoji: '📝', escreve: 'ninguem', painel: 'rh', topico: 'Clique no botão para se alistar.', sinonimos: ['ficha', 'alistamento', 'recrutamento', 'formulario', 'set', 'whitelist', 'entrevista'] },
  ] },
  { chave: 'faccao', nome: '{faccao}', emoji: '{tipo}', ve: 'membros', canais: [
    { chave: 'geral', nome: 'geral', emoji: '💬', sinonimos: ['chat', 'conversa', 'bate papo', 'papo', 'principal', 'central'] },
    { chave: 'acoes', nome: 'ações', emoji: '🎯', extra: 'acoes', sinonimos: ['acao', 'operacoes', 'missoes', 'roubos', 'assaltos'] },
    { chave: 'midia', nome: 'mídia', emoji: '📸', extra: 'midia', sinonimos: ['midias', 'fotos', 'prints', 'clips', 'videos'] },
    { chave: 'treino', nome: 'treinamento', emoji: '🎓', extra: 'treino', sinonimos: ['treino', 'curso', 'instrucao'] },
    { chave: 'ponto', nome: 'bate ponto', emoji: '⏱️', mod: 'ponto', escreve: 'ninguem', painel: 'ponto', liga: 'ponto_msg_canal_id', topico: 'Inicie e encerre seu serviço aqui.', sinonimos: ['ponto', 'bater ponto', 'servico', 'expediente', 'turno'] },
    { chave: 'farm', nome: 'metas de farm', emoji: '📦', mod: 'farm', escreve: 'ninguem', painel: 'farm', liga: 'canal_vitrine_farm', topico: 'Metas do ciclo e entrega do farm.', sinonimos: ['farm', 'metas', 'meta', 'bau', 'entregas', 'producao'] },
    { chave: 'plantao', nome: 'escala de plantão', emoji: '📡', mod: 'plantao', escreve: 'ninguem', painel: 'plantao', liga: 'plantao_msg_canal_id', sinonimos: ['plantao', 'escala', 'cobertura'] },
    { chave: 'organo', nome: 'hierarquia', emoji: '🧬', mod: 'organo', escreve: 'ninguem', painel: 'organo', liga: 'organograma_canal_id', sinonimos: ['organograma', 'hierarquia', 'cargos', 'patentes'] },
    { chave: 'diplomacia', nome: 'diplomacia', emoji: '🤝', mod: 'aliancas', escreve: 'ninguem', painel: 'aliancas', liga: 'canal_vitrine_id', sinonimos: ['aliancas', 'alianca', 'rivais', 'parcerias'] },
    { chave: 'sugestoes', nome: 'sugestões', emoji: '🗳️', mod: 'sugestoes', escreve: 'ninguem', painel: 'sugestoes', sinonimos: ['sugestao', 'ideias', 'feedback'] },
    { chave: 'voz', nome: 'rádio', emoji: '🔊', tipo: 'voz', repetir: 'vozes', sinonimos: ['radio', 'call', 'voz', 'geral voz', 'frequencia'] },
  ] },
  { chave: 'lideranca', nome: 'liderança', emoji: '👑', ve: 'lideranca', canais: [
    { chave: 'chat-lid', nome: 'liderança', emoji: '👑', sinonimos: ['lideranca', 'staff', 'cupula', 'conselho', 'diretoria', 'comando'] },
    { chave: 'analise', nome: 'fichas em análise', emoji: '🔎', mod: 'rh', liga: 'canal_rh_id', recrutador: true, sinonimos: ['fichas', 'analise', 'recrutamento staff', 'aprovacao'] },
    { chave: 'tribunal', nome: 'tribunal', emoji: '⚖️', mod: 'tribunal', liga: 'canal_log_tribunal_id', sinonimos: ['punicoes', 'advertencias', 'multas', 'corregedoria'] },
    { chave: 'ponto-log', nome: 'registros de ponto', emoji: '🧾', mod: 'ponto', escreve: 'ninguem', liga: 'canal_ponto_id', sinonimos: ['log ponto', 'relatorio ponto', 'horas'] },
    { chave: 'farm-log', nome: 'registro de farm', emoji: '📥', mod: 'farm', escreve: 'ninguem', liga: 'canal_log_farm_id', sinonimos: ['log farm', 'entregas farm', 'registro farm'] },
    { chave: 'sug-analise', nome: 'análise de sugestões', emoji: '🗂️', mod: 'sugestoes', liga: 'sug:canal_analise_id', sinonimos: ['analise sugestoes'] },
    { chave: 'boletim', nome: 'boletim', emoji: '📰', mod: 'boletim', escreve: 'ninguem', liga: 'boletim_canal_id', sinonimos: ['relatorio', 'boletim semanal'] },
    { chave: 'reuniao', nome: 'reunião', emoji: '🔇', tipo: 'voz', sinonimos: ['reuniao', 'sala lideranca'] },
  ] },
];

// Cargos especiais (além da hierarquia e dos cargos de acesso)
const ESPECIAIS = [
  { chave: 'recrutador', nome: 'Recrutador', mod: 'rh', liga: 'cargo_recrutador_id', cor: 0x3B82F6 },
  { chave: 'suspenso', nome: 'Suspenso', mod: 'tribunal', liga: 'cargo_suspenso_id', cor: 0x6B7280 },
];

module.exports = { TIPOS, TAMANHOS, MODULOS, CATEGORIAS, ESPECIAIS };
