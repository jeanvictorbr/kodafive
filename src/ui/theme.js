// Identidade KodaFive: cores, ícones e banners de cada módulo.
const { env } = require('../core/env');

const MARCA = {
  nome: 'KodaFive',
  assinatura: 'KodaFive • Koda Studios',
  slogan: 'Gestão de facção em nível profissional.',
  cor: 0x7C3AED,
  site: 'https://discord.gg/sHf67Xz8ny',
};

// cor de destaque (barra lateral do painel), emoji reserva e rótulo de cada área
const MODULOS = {
  qg:        { cor: 0x7C3AED, e: '🛰️', nome: 'Central de Comando' },
  rh:        { cor: 0x3B82F6, e: '🪪', nome: 'Recrutamento' },
  ponto:     { cor: 0x10B981, e: '⏱️', nome: 'Bate-Ponto' },
  farm:      { cor: 0xF59E0B, e: '📦', nome: 'Metas de Farm' },
  plantao:   { cor: 0x06B6D4, e: '📡', nome: 'Escala de Plantão' },
  tribunal:  { cor: 0xEF4444, e: '⚖️', nome: 'Tribunal' },
  rede:      { cor: 0xD946EF, e: '🌐', nome: 'Rede KodaFive' },
  xp:        { cor: 0xA855F7, e: '🏅', nome: 'Patentes e XP' },
  promocao:  { cor: 0x84CC16, e: '⬆️', nome: 'Promoção Automática' },
  tags:      { cor: 0x64748B, e: '🏷️', nome: 'Tags de Cargo' },
  faq:       { cor: 0x14B8A6, e: '💬', nome: 'Respostas Automáticas' },
  aliancas:  { cor: 0xEAB308, e: '🤝', nome: 'Diplomacia' },
  alerta:    { cor: 0xF97316, e: '🚨', nome: 'Alerta Geral' },
  expurgo:   { cor: 0xDC2626, e: '🧹', nome: 'Expurgo de Inativos' },
  sugestoes: { cor: 0x22C55E, e: '🗳️', nome: 'Sugestões' },
  boletim:   { cor: 0x8B5CF6, e: '📰', nome: 'Boletim Semanal' },
  saude:     { cor: 0x22D3EE, e: '🩺', nome: 'Índice de Saúde' },
  organo:    { cor: 0x6366F1, e: '🧬', nome: 'Organograma' },
  permissoes: { cor: 0x38BDF8, e: '🔐', nome: 'Permissões do Bot' },
  identidade: { cor: 0xEC4899, e: '🎭', nome: 'Identidade do Bot' },
  arquiteto: { cor: 0x8B5CF6, e: '🏗️', nome: 'Arquiteto' },
  vip:       { cor: 0xFACC15, e: '💎', nome: 'KodaFive Premium' },
  novidades: { cor: 0x8B5CF6, e: '📣', nome: 'Novidades' },
  dev:       { cor: 0x0EA5E9, e: '🛰️', nome: 'Ponte de Comando' },
};

// Emojis próprios do app (enviados no 1º start pelo sync de emojis). Sem eles, usa o emoji reserva.
const emojisApp = new Map(); // nome -> { id, name }
function registrarEmoji(nome, id) { emojisApp.set(nome, { id, name: `kf_${nome}` }); }

// emoji em texto
function e(nome) {
  const app = emojisApp.get(nome);
  if (app) return `<:${app.name}:${app.id}>`;
  return MODULOS[nome]?.e || ICONES[nome] || '';
}
// emoji para botão/menu
function eb(nome) {
  const app = emojisApp.get(nome);
  if (app) return { id: app.id, name: app.name };
  const u = MODULOS[nome]?.e || ICONES[nome];
  return u ? { name: u } : undefined;
}

const ICONES = {
  ok: '✅', erro: '⛔', aviso: '⚠️', info: 'ℹ️', voltar: '↩️', config: '⚙️', canal: '#️⃣', cargo: '🎖️',
  adicionar: '➕', remover: '🗑️', editar: '✏️', publicar: '📤', atualizar: '🔄', lista: '📋', ranking: '🏆',
  usuario: '👤', relogio: '🕒', cadeado: '🔒', estrela: '⭐', fogo: '🔥', alvo: '🎯', check: '☑️', vazio: '▫️',
  dot_verde: '🟢', dot_amarelo: '🟡', dot_vermelho: '🔴',
};

function banner(modulo) { return `${env.assetBase}/banners/${modulo}.jpg`; }
function asset(caminho) { return `${env.assetBase}/${caminho}`; }

module.exports = { MARCA, MODULOS, ICONES, e, eb, banner, asset, registrarEmoji, emojisApp };
