// Changelog público do KodaFive: aparece em /novidades e no botão "Novidades" da Central, em imagem.
// Toda atualização publicada ganha uma entrada AQUI, no topo da lista (a mais nova primeiro),
// com a mesma versão do package.json (o teste de fumaça confere).
//
// Escreva para quem usa o bot, não para quem programa:
//   • o que mudou para a facção, em uma frase curta (até ~110 letras), sem nome de arquivo ou código;
//   • tipo: 'novo' (função nova) | 'melhoria' (ficou melhor) | 'correcao' (parou de dar problema);
//   • modulo (opcional): chave de src/ui/theme.js MODULOS, mostra o ícone da área;
//   • premium: true quando a função é do plano Premium.
// Data no formato AAAA-MM-DD.

module.exports = [
  {
    versao: '2.1.1',
    data: '2026-12-27',
    titulo: 'Confirmações mais confiáveis',
    resumo: 'Quando o Discord falha na hora da resposta, o KodaFive tenta de novo e não repete o que já foi feito.',
    itens: [
      { tipo: 'correcao', modulo: 'farm', texto: 'Entrega de farm não é registrada em dobro quando a confirmação não aparece e você envia de novo.' },
      { tipo: 'correcao', modulo: 'rh', texto: 'Publicar um painel de novo depois de uma falha do Discord não deixa dois painéis no canal.' },
      { tipo: 'melhoria', texto: 'Se o Discord recusar uma resposta, o bot tenta outras vezes antes de desistir.' },
    ],
  },
  {
    versao: '2.1.0',
    data: '2026-12-05',
    titulo: 'Novidades e mais estabilidade',
    resumo: 'Agora você acompanha tudo o que muda no KodaFive, e o Arquiteto ficou mais confiável.',
    itens: [
      { tipo: 'novo', modulo: 'novidades', texto: 'Aba Novidades: veja cada atualização do bot em /novidades ou pelo botão na Central.' },
      { tipo: 'novo', modulo: 'expurgo', premium: true, texto: 'Ver inativos: quem está sem bater ponto há X dias, com aviso por DM antes de expurgar.' },
      { tipo: 'novo', modulo: 'vip', texto: 'Aviso 3 dias antes do Premium vencer, na DM do dono, com botão para renovar.' },
      { tipo: 'melhoria', modulo: 'arquiteto', texto: 'A ordem dos cargos respeita cargos de outros bots e de impulso, sem mexer neles.' },
      { tipo: 'melhoria', modulo: 'xp', texto: 'Publicar o ranking de patentes responde na hora, mesmo em servidores grandes.' },
      { tipo: 'correcao', modulo: 'arquiteto', texto: 'Trocar o estilo dos nomes não mostra mais "A interação falhou" quando a prévia demora.' },
      { tipo: 'correcao', modulo: 'arquiteto', texto: 'Quando o cargo do bot está baixo demais, a obra explica exatamente como resolver.' },
    ],
  },
  {
    versao: '2.0.3',
    data: '2026-12-03',
    titulo: 'Chegou o Arquiteto',
    resumo: 'Monte o servidor inteiro da facção em minutos, com prévia antes de qualquer mudança.',
    itens: [
      { tipo: 'novo', modulo: 'arquiteto', texto: 'Arquiteto: categorias, canais, cargos e permissões prontos para a sua facção.' },
      { tipo: 'novo', modulo: 'arquiteto', texto: 'Prévia em imagem de como a barra lateral vai ficar, antes de construir.' },
      { tipo: 'novo', modulo: 'arquiteto', texto: 'Construção ao vivo com pausa, cancelamento e botão para desfazer tudo.' },
      { tipo: 'novo', modulo: 'qg', texto: 'Comando /ajuda com todos os comandos e como começar.' },
      { tipo: 'melhoria', modulo: 'permissoes', texto: 'O convite do bot não pede mais permissão de Administrador.' },
      { tipo: 'correcao', modulo: 'qg', texto: 'Link do servidor de suporte corrigido.' },
    ],
  },
  {
    versao: '2.0.2',
    data: '2026-12-02',
    titulo: 'Painéis novos e Rede KodaFive',
    resumo: 'Visual novo em todos os painéis e funções que conectam facções.',
    itens: [
      { tipo: 'novo', modulo: 'rede', texto: 'Rede KodaFive: alerta de traidores compartilhado entre facções.' },
      { tipo: 'novo', modulo: 'promocao', premium: true, texto: 'Promoção automática: metas por cargo e promoção em um clique.' },
      { tipo: 'novo', modulo: 'boletim', premium: true, texto: 'Boletim semanal em imagem, pronto para postar.' },
      { tipo: 'novo', modulo: 'identidade', premium: true, texto: 'Identidade do bot: nome, foto, banner e bio próprios no seu servidor.' },
      { tipo: 'novo', modulo: 'permissoes', texto: 'Diagnóstico de permissões: o bot avisa o que falta antes de publicar.' },
      { tipo: 'melhoria', modulo: 'qg', texto: 'Painéis com topo em imagem, números ao vivo e /perfil com abas.' },
      { tipo: 'melhoria', modulo: 'rh', texto: 'Ficha de recrutamento com caixas de seleção e upload só de imagem.' },
      { tipo: 'melhoria', modulo: 'ponto', texto: 'Logs de ponto, plantão, tribunal, expurgo e farm no mesmo cartão padrão.' },
    ],
  },
  {
    versao: '2.0.0',
    data: '2026-12-01',
    titulo: 'KodaFive v2',
    resumo: 'O bot foi refeito do zero: mais rápido, mais bonito e mais estável.',
    itens: [
      { tipo: 'novo', modulo: 'qg', texto: 'Central de Comando nova com checklist de implantação e Índice de Saúde.' },
      { tipo: 'novo', modulo: 'vip', texto: 'KodaFive Premium com funções exclusivas.' },
      { tipo: 'melhoria', modulo: 'tribunal', texto: 'Tribunal com confirmação instantânea; a DM ao membro segue em segundo plano.' },
      { tipo: 'correcao', modulo: 'saude', texto: 'O bot espera o banco de dados ligar em vez de reiniciar sem parar.' },
    ],
  },
];
