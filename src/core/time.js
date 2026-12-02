// Tudo de data/hora em horário de Brasília (o servidor de hospedagem roda em UTC).
const TZ = 'America/Sao_Paulo';

const partes = (d = new Date()) => {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hour12: false });
  const o = Object.fromEntries(f.formatToParts(d).map(p => [p.type, p.value]));
  const dias = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return { ano: +o.year, mes: +o.month, dia: +o.day, hora: +o.hour % 24, minuto: +o.minute, semana: dias[o.weekday] };
};

// "2026-12-01" no fuso de Brasília
const hojeBR = (d = new Date()) => { const p = partes(d); return `${p.ano}-${String(p.mes).padStart(2, '0')}-${String(p.dia).padStart(2, '0')}`; };

// Timestamps nativos do Discord: cada usuário vê no próprio fuso
const ts = (d, estilo = 'f') => `<t:${Math.floor(new Date(d).getTime() / 1000)}:${estilo}>`;

const duracao = (ms) => {
  const min = Math.max(0, Math.floor(ms / 60000));
  const h = Math.floor(min / 60), m = min % 60;
  if (h >= 24) return `${Math.floor(h / 24)}d ${h % 24}h`;
  return h ? `${h}h ${String(m).padStart(2, '0')}min` : `${m}min`;
};

const DIA_MS = 86_400_000;

module.exports = { TZ, partes, hojeBR, ts, duracao, DIA_MS };
