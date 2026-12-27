// Escala de plantão: cobertura agora + escala do dia em blocos de 3 h (horário de Brasília).
const db = require('../core/db');
const kit = require('../ui/kit');
const { cartaoLog, avatarDe } = require('../ui/logcard');
const { topoVivo } = require('../ui/topo');
const nav = require('../ui/nav');
const T = require('../ui/theme');
const cfgRepo = require('../repo/config');
const dc = require('../core/discord');
const { ts, duracao, hojeBR, partes, DIA_MS } = require('../core/time');
const { emLotes } = require('../core/scheduler');

const BLOCOS = Array.from({ length: 8 }, (_, i) => {
  const h = i * 3, f = (h + 3) % 24;
  const p = (n) => `${String(n).padStart(2, '0')}:00`;
  return { inicio: p(h), fim: p(f), h, rotulo: `${String(h).padStart(2, '0')}h–${String(f).padStart(2, '0')}h`, e: ['🌑', '🌒', '🌄', '☀️', '🌤️', '⛅', '🌆', '🌙'][i] };
});
const FUNCOES = ['Liderança', 'Gerência', 'Recrutador'];
const PADRAO_DESC = 'Escala de cobertura da liderança: quem responde pela facção em cada horário.';

const amanhaBR = () => hojeBR(new Date(Date.now() + DIA_MS));
const fmtData = (iso) => iso.split('-').reverse().slice(0, 2).join('/');
const dataIso = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));

async function dados(gid) {
  const [ativos, escala] = await Promise.all([
    db.rows("SELECT user_id, cargo, inicio FROM plantao WHERE guild_id = $1 AND status = 'ativo' ORDER BY inicio LIMIT 25", [gid]),
    db.rows("SELECT user_id, cargo, hora_inicio, data_plantao FROM plantao WHERE guild_id = $1 AND status = 'agendado' AND data_plantao = $2::date ORDER BY hora_inicio", [gid, hojeBR()]),
  ]);
  return { ativos, escala };
}

function textoEscala(escala) {
  const agora = partes().hora;
  return BLOCOS.map(b => {
    const quem = escala.filter(p => p.hora_inicio === b.inicio).map(p => `<@${p.user_id}> (${p.cargo})`);
    const atual = agora >= b.h && agora < b.h + 3;
    return `${atual ? '▶' : b.e} \`${b.rotulo}\` ${quem.length ? quem.join(', ') : '-# vago'}`;
  }).join('\n');
}

async function painelPublico(gid, cfg) {
  const { ativos, escala } = await dados(gid);
  return kit.msg(kit.painel('plantao', [
    kit.galeria(cfg.plantao_banner || T.banner('plantao')),
    kit.texto(`# ${T.e('plantao')} Escala de Plantão\n${cfg.plantao_desc || PADRAO_DESC}\n-# Quem pode assumir: ${cfg.cargo_plantao_id ? `<@&${cfg.cargo_plantao_id}>` : 'liderança e recrutadores'}`),
    kit.sep(),
    kit.texto(`### 🟢 Cobertura agora • ${ativos.length}\n${ativos.length ? ativos.map(a => `<@${a.user_id}> • **${a.cargo}** desde ${ts(a.inicio, 't')}`).join('\n') : '-# Ninguém de plantão neste momento.'}`),
    kit.sep(),
    kit.texto(`### 📅 Escala de hoje • ${fmtData(hojeBR())}\n${textoEscala(escala)}`),
    kit.sep(),
    kit.linha(
      kit.botao({ id: 'plantao:assumir', rotulo: 'Assumir agora', estilo: 'sucesso', emoji: { name: '🟢' } }),
      kit.botao({ id: 'plantao:agendar', rotulo: 'Agendar horário', emoji: { name: '📅' } }),
      kit.botao({ id: 'plantao:encerrar', rotulo: 'Encerrar', estilo: 'perigo', emoji: { name: '🔴' } }),
    ),
    kit.rodape(`${cfg.nome_faccao || ''} • horários de Brasília`),
  ]));
}

const pendentes = new Map();
function atualizarPainel(client, gid, atraso = 4000) {
  if (pendentes.has(gid)) return;
  pendentes.set(gid, setTimeout(async () => {
    pendentes.delete(gid);
    const cfg = await cfgRepo.obter(gid);
    if (!cfg.plantao_msg_canal_id) return;
    const m = await dc.publicarOuEditar(client, cfg.plantao_msg_canal_id, cfg.plantao_msg_id, await painelPublico(gid, cfg));
    if (m && m.id !== cfg.plantao_msg_id) await cfgRepo.salvar(gid, { plantao_msg_id: m.id });
  }, atraso));
}

// cartao: mensagem pronta (cartaoLog) que vai para o canal de registro dos plantões
function logar(client, cfg, cartao) {
  if (cfg.plantao_log_id) dc.enviar(client, cfg.plantao_log_id, cartao);
}

async function painel(ctx) {
  const cfg = await ctx.cfg();
  const { ativos, escala } = await dados(ctx.gid);
  const t = await topoVivo(ctx.guild, 'plantao', {
    titulo: 'Escala de Plantão', sub: 'Quem cobre a facção em cada horário, com painel público ao vivo.',
    kpis: [
      { rotulo: 'De plantão agora', valor: ativos.length, tom: ativos.length ? 'ok' : 'alerta' },
      { rotulo: 'Horários agendados hoje', valor: escala.length },
    ],
    ajustes: [{ rotulo: 'Publicar o painel', ok: !!cfg.plantao_msg_canal_id }],
  });
  return { ...kit.msg(kit.painel('plantao', [
    ...t.itens,
    kit.sep(),
    kit.texto([
      kit.campo('Painel público', cfg.plantao_msg_canal_id ? `<#${cfg.plantao_msg_canal_id}> (atualiza sozinho)` : '`não publicado`'),
      kit.campo('Registro de plantões', kit.canal(cfg.plantao_log_id)),
      kit.campo('Quem pode assumir', cfg.cargo_plantao_id ? kit.cargo(cfg.cargo_plantao_id) : 'Administração e equipe de recrutamento'),
    ].join('\n')),
    kit.sep(),
    kit.texto(`🟢 **${ativos.length}** de plantão agora • 📅 **${escala.length}** horários agendados hoje`),
    kit.sep(),
    nav.seletorCanal('plantao_log_id', 'plantao', 'Canal de registro dos plantões', cfg.plantao_log_id),
    nav.seletorCargo('cargo_plantao_id', 'plantao', 'Cargo que pode assumir plantão', cfg.cargo_plantao_id),
    nav.voltar([
      kit.botao({ id: 'plantao:visual', rotulo: 'Personalizar', emoji: 'editar' }),
      kit.botao({ id: 'plantao:publicar', rotulo: 'Publicar painel', estilo: 'primario', emoji: 'publicar' }),
    ]),
  ]), { efemero: true }), ...t.anexo };
}

const escolherFuncao = (id, titulo) => kit.msg(kit.painel('plantao', [
  kit.texto(titulo),
  kit.linha(kit.menu({ id, placeholder: 'Sua função', opcoes: FUNCOES.map(f => ({ rotulo: f, valor: f })) })),
]), { efemero: true });

// Publica a escala de plantão num canal e guarda onde está (botão "Publicar" e Arquiteto)
async function publicarEm(guild, canalId) {
  const m = await dc.enviar(guild.client, canalId, await painelPublico(guild.id, await cfgRepo.obter(guild.id)));
  if (m) await cfgRepo.salvar(guild.id, { plantao_msg_canal_id: m.channelId, plantao_msg_id: m.id, canal_plantao_id: m.channelId });
  return m;
}

module.exports = {
  nome: 'plantao',
  painel, painelPublico, BLOCOS, publicarEm,
  aoConfigurar: (ctx) => atualizarPainel(ctx.client, ctx.gid),
  legado: [
    [/^btn_plantao_iniciar$/, 'plantao:assumir'],
    [/^btn_plantao_agendar$/, 'plantao:agendar'],
    [/^btn_plantao_finalizar$/, 'plantao:encerrar'],
  ],
  rotas: {
    assumir: {
      perm: 'plantao', modo: 'reply',
      run: async (ctx) => {
        const ativo = await db.one("SELECT inicio FROM plantao WHERE guild_id = $1 AND user_id = $2 AND status = 'ativo'", [ctx.gid, ctx.uid]);
        if (ativo) return ctx.info(`Você já está de plantão desde ${ts(ativo.inicio, 't')}.`);
        return ctx.responder(escolherFuncao('plantao:assumir_ok', '## 🟢 Assumir plantão\nEm qual função você vai cobrir agora?'));
      },
    },
    assumir_ok: {
      perm: 'plantao',
      run: async (ctx) => {
        const funcao = FUNCOES.includes(ctx.valores[0]) ? ctx.valores[0] : FUNCOES[0];
        const ativo = await db.one("SELECT 1 FROM plantao WHERE guild_id = $1 AND user_id = $2 AND status = 'ativo'", [ctx.gid, ctx.uid]);
        if (!ativo) await db.query("INSERT INTO plantao (guild_id, user_id, cargo, status, tipo) VALUES ($1,$2,$3,'ativo','agora')", [ctx.gid, ctx.uid, funcao]);
        const cfg = await ctx.cfg();
        logar(ctx.client, cfg, cartaoLog({ modulo: 'plantao', emoji: '🟢', titulo: 'Assumiu o plantão', quem: ctx.uid, avatar: ctx.i.user.displayAvatarURL({ size: 128 }), linhas: [`**Função:** ${funcao}`, `**Horário:** ${ts(new Date(), 't')}`], cor: 0x10B981 }));
        atualizarPainel(ctx.client, ctx.gid, 1500);
        return ctx.atualizar(kit.aviso('ok', `Você está de plantão como **${funcao}**. Use **Encerrar** quando sair.`));
      },
    },
    agendar: {
      perm: 'plantao', modo: 'reply',
      run: (ctx) => ctx.responder(escolherFuncao('plantao:agendar_funcao', '## 📅 Agendar plantão\nPrimeiro, a função:')),
    },
    agendar_funcao: {
      perm: 'plantao',
      run: (ctx) => {
        const funcao = FUNCOES.indexOf(ctx.valores[0]);
        const hora = partes().hora;
        const hoje = hojeBR(), amanha = amanhaBR();
        const opcoes = [
          ...BLOCOS.filter(b => b.h + 3 > hora).map(b => ({ rotulo: `Hoje • ${b.rotulo}`, valor: `${hoje}|${b.inicio}`, emoji: { name: b.e } })),
          ...BLOCOS.map(b => ({ rotulo: `Amanhã (${fmtData(amanha)}) • ${b.rotulo}`, valor: `${amanha}|${b.inicio}`, emoji: { name: b.e } })),
        ];
        return ctx.atualizar(kit.msg(kit.painel('plantao', [
          kit.texto(`## 📅 Agendar como ${FUNCOES[funcao] || FUNCOES[0]}\nEscolha um ou mais horários (Brasília).`),
          kit.linha(kit.menu({ id: `plantao:agendar_ok:${Math.max(0, funcao)}`, placeholder: 'Horários', opcoes, min: 1, max: Math.min(8, opcoes.length) })),
        ])));
      },
    },
    agendar_ok: {
      perm: 'plantao',
      run: async (ctx, [f]) => {
        const funcao = FUNCOES[+f] || FUNCOES[0];
        let novos = 0;
        for (const v of ctx.valores) {
          const [data, inicio] = v.split('|');
          const b = BLOCOS.find(x => x.inicio === inicio);
          if (!b || !/^\d{4}-\d{2}-\d{2}$/.test(data)) continue;
          const ja = await db.one("SELECT 1 FROM plantao WHERE guild_id = $1 AND user_id = $2 AND status = 'agendado' AND data_plantao = $3::date AND hora_inicio = $4", [ctx.gid, ctx.uid, data, b.inicio]);
          if (ja) continue;
          await db.query("INSERT INTO plantao (guild_id, user_id, cargo, status, tipo, data_plantao, hora_inicio, hora_fim) VALUES ($1,$2,$3,'agendado','agendado',$4::date,$5,$6)",
            [ctx.gid, ctx.uid, funcao, data, b.inicio, b.fim]);
          novos++;
        }
        const cfg = await ctx.cfg();
        if (novos) logar(ctx.client, cfg, cartaoLog({ modulo: 'plantao', emoji: '📅', titulo: `Agendou ${novos} ${novos === 1 ? 'horário' : 'horários'}`, quem: ctx.uid, avatar: ctx.i.user.displayAvatarURL({ size: 128 }), linhas: [`**Função:** ${funcao}`], lista: ctx.valores.map(v => `• ${fmtData(v.split('|')[0])} • ${v.split('|')[1]}`).join('\n') }));
        atualizarPainel(ctx.client, ctx.gid, 1500);
        return ctx.atualizar(kit.aviso('ok', novos ? `${novos} horário(s) agendado(s). Obrigado por cobrir a facção!` : 'Esses horários já estavam na sua agenda.'));
      },
    },
    encerrar: {
      perm: 'plantao', modo: 'reply',
      run: async (ctx) => {
        const r = await db.one("UPDATE plantao SET status = 'finalizado', fim = NOW() WHERE guild_id = $1 AND user_id = $2 AND status = 'ativo' RETURNING inicio, fim, cargo", [ctx.gid, ctx.uid]);
        const futuros = await db.rows("SELECT id, data_plantao, hora_inicio FROM plantao WHERE guild_id = $1 AND user_id = $2 AND status = 'agendado' AND data_plantao >= $3::date ORDER BY data_plantao, hora_inicio LIMIT 16", [ctx.gid, ctx.uid, hojeBR()]);
        const cfg = await ctx.cfg();
        if (r) {
          logar(ctx.client, cfg, cartaoLog({ modulo: 'plantao', emoji: '🔴', titulo: 'Encerrou o plantão', quem: ctx.uid, avatar: ctx.i.user.displayAvatarURL({ size: 128 }), linhas: [`**Função:** ${r.cargo}`, `**Duração:** ${duracao(new Date(r.fim) - new Date(r.inicio))}`], cor: 0xEF4444 }));
          atualizarPainel(ctx.client, ctx.gid, 1500);
        }
        if (!r && !futuros.length) return ctx.info('Você não está de plantão e não tem horários agendados.');
        return ctx.responder(kit.msg(kit.painel('plantao', [
          kit.texto(r ? `## ✅ Plantão encerrado\nDuração: **${duracao(new Date(r.fim) - new Date(r.inicio))}**` : '## Você não está de plantão agora'),
          futuros.length ? kit.texto('Quer cancelar algum horário agendado?') : null,
          futuros.length ? kit.linha(kit.menu({ id: 'plantao:cancelar', placeholder: 'Cancelar horários', min: 1, max: futuros.length,
            opcoes: futuros.map(p => ({ rotulo: `${fmtData(dataIso(p.data_plantao))} • ${p.hora_inicio}`, valor: String(p.id) })) })) : null,
        ]), { efemero: true }));
      },
    },
    cancelar: {
      perm: 'plantao',
      run: async (ctx) => {
        const ids = ctx.valores.map(Number).filter(Boolean);
        const r = await db.query("UPDATE plantao SET status = 'cancelado' WHERE guild_id = $1 AND user_id = $2 AND status = 'agendado' AND id = ANY($3::int[])", [ctx.gid, ctx.uid, ids]);
        atualizarPainel(ctx.client, ctx.gid, 1500);
        return ctx.atualizar(kit.aviso('ok', `${r.rowCount || ids.length} horário(s) cancelado(s).`));
      },
    },
    visual: {
      abreModal: true,
      run: async (ctx) => {
        const c = await ctx.cfg();
        return ctx.modal(kit.modal({ id: 'plantao:visual_ok', titulo: 'Painel de plantão', campos: [
          kit.campoTexto({ id: 'desc', rotulo: 'Texto de apresentação', longo: true, max: 1000, obrigatorio: false, valor: c.plantao_desc, placeholder: PADRAO_DESC }),
          kit.campoTexto({ id: 'banner', rotulo: 'Link da imagem do banner', max: 250, obrigatorio: false, valor: c.plantao_banner, placeholder: 'https://… (vazio = banner KodaFive)' }),
        ] }));
      },
    },
    visual_ok: {
      run: async (ctx) => {
        const banner = ctx.campo('banner');
        if (banner && !/^https?:\/\/\S+$/i.test(banner)) return ctx.erro('O link do banner precisa começar com https://');
        await cfgRepo.salvar(ctx.gid, { plantao_desc: ctx.campo('desc') || null, plantao_banner: banner || null });
        atualizarPainel(ctx.client, ctx.gid, 1000);
        return ctx.atualizar(await painel(ctx));
      },
    },
    publicar: {
      run: (ctx) => ctx.atualizar(kit.msg(kit.painel('plantao', [
        kit.texto(`## ${T.e('publicar')} Publicar escala de plantão`),
        kit.linha(kit.menuCanal({ id: 'plantao:publicar_ok', placeholder: 'Canal da escala' })),
        nav.voltarModulo('plantao'),
      ]))),
    },
    publicar_ok: {
      unico: (ctx) => ctx.valores[0],
      run: async (ctx) => {
        const falta = ctx.faltaNoCanal(ctx.valores[0]); if (falta) return ctx.erro(falta, { titulo: 'O bot não consegue publicar aí' });
        const m = await publicarEm(ctx.guild, ctx.valores[0]);
        if (!m) return ctx.erro('Não consegui publicar nesse canal. Confira as permissões do bot.');
        ctx.feito(`Escala publicada em <#${m.channelId}>.`);
        await ctx.atualizar(await painel(ctx));
        return ctx.ok(`Escala publicada em <#${m.channelId}>.`);
      },
    },
  },
  agendas: [
    {
      // a cada 3 h: vira o bloco atual no painel; à meia-noite, fecha a escala de ontem
      nome: 'virada', quando: (p) => p.minuto === 1 && p.hora % 3 === 0,
      run: async (client, p) => {
        if (p.hora === 0) await db.query("UPDATE plantao SET status = 'finalizado' WHERE status = 'agendado' AND data_plantao < $1::date", [hojeBR()]);
        await db.query("UPDATE plantao SET status = 'finalizado', fim = inicio + INTERVAL '12 hours' WHERE status = 'ativo' AND inicio < NOW() - INTERVAL '12 hours'");
        const lista = await db.rows('SELECT guild_id FROM server_config WHERE plantao_msg_id IS NOT NULL');
        await emLotes(lista.filter(c => client.guilds.cache.has(c.guild_id)), async (c) => atualizarPainel(client, c.guild_id, 100), { lote: 10, pausa: 1000 });
      },
    },
  ],
};
