// Teste da Ponte com o site: Postgres em memória (PGlite) + Discord simulado.
// Sempre: confere permissão, validação e gravação das operações.
// Com PONTE_E2E_SITE (ex.: http://localhost:4321), PONTE_SECRET e SESSION_SECRET: liga de verdade no site
// rodando localmente e faz o caminho completo (página da Mesa → gravar → banco).
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'warn';
const SITE = process.env.PONTE_E2E_SITE || '';
if (SITE) process.env.PONTE_URL = SITE.replace(/^http/, 'ws') + '/ponte/ws';

const assert = require('assert');
const crypto = require('crypto');
const db = require('../src/core/db');

const GID = '111111111111111111', ADMIN = '222222222222222222', COMUM = '333333333333333333';
const canal = (id, nome, pode = true) => ({ id, name: nome, type: 0, rawPosition: Number(id.slice(-1)), parent: { name: 'Geral', rawPosition: 0 },
  permissionsFor: () => ({ has: () => pode }) });
const guild = {
  id: GID, name: 'Facção Teste', memberCount: 42, ownerId: '999999999999999999', iconURL: () => null,
  channels: { cache: new Map([['400000000000000001', canal('400000000000000001', 'fichas')], ['400000000000000002', canal('400000000000000002', 'logs')], ['400000000000000003', canal('400000000000000003', 'trancado', false)]]) },
  roles: { cache: new Map([[GID, { id: GID, name: '@everyone', managed: false, position: 0 }], ['500000000000000001', { id: '500000000000000001', name: 'Recrutador', managed: false, position: 5 }], ['500000000000000002', { id: '500000000000000002', name: 'Bot X', managed: true, position: 6 }]]) },
  members: { me: {}, fetch: async ({ user }) => {
    if (user === ADMIN) return { permissions: { has: () => true } };
    if (user === COMUM) return { permissions: { has: () => false } };
    throw new Error('Unknown Member');
  } },
};
const client = { guilds: { cache: new Map([[GID, guild]]) }, ws: { ping: 30 } };

let passos = 0;
const ok = (msg) => { passos++; console.log('✔ ' + msg); };
const recusa = async (p, codigo) => { try { await p; } catch (e) { assert.strictEqual(e.codigo, codigo, `esperava ${codigo}, veio ${e.codigo}: ${e.message}`); return e; } assert.fail(`esperava recusa ${codigo}`); };

(async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const pg = new PGlite();
  db.usarDriver({
    query: async (sql, params = []) => {
      if (!params.length) { const r = await pg.exec(sql); const u = r[r.length - 1] || { rows: [] }; return { rows: u.rows, rowCount: u.affectedRows ?? u.rows.length }; }
      const r = await pg.query(sql, params);
      return { rows: r.rows, rowCount: r.affectedRows ?? r.rows.length };
    },
  });
  await db.migrar();
  const ponte = require('../src/core/ponte');
  const cfgRepo = require('../src/repo/config');
  const { OPS } = ponte;

  // --- servidores ---
  const lista = await OPS.servidores(client, { usuario: ADMIN, guilds: [GID, '123456789012345678'] });
  assert.deepStrictEqual(lista.map((s) => s.id), [GID]);
  ok('servidores: só lista onde o bot está');

  // --- config ---
  const c = await OPS.config(client, { guild: GID, usuario: ADMIN });
  assert.ok(c.secoes.length >= 5 && c.canais.length === 3 && c.cargos.length === 1, 'canais/cargos filtrados');
  assert.strictEqual(c.premium.ativo, false);
  ok('config: seções, canais e cargos (sem @everyone e sem cargo de bot)');
  await recusa(OPS.config(client, { guild: GID, usuario: COMUM }), 'sem_permissao');
  await recusa(OPS.config(client, { guild: GID, usuario: '444444444444444444' }), 'sem_permissao');
  await recusa(OPS.config(client, { guild: '123456789012345678', usuario: ADMIN }), 'nao_encontrado');
  ok('config: recusa quem não é admin e servidor sem o bot');

  // --- salvar ---
  const r = await OPS.salvar(client, { guild: GID, usuario: ADMIN, patch: { nome_faccao: '  Os Crias  ', canal_rh_id: '400000000000000001', cargo_recrutador_id: '500000000000000001', ponto_max_horas: '8', farm_exigir_print: false } });
  assert.deepStrictEqual(r.valores, { nome_faccao: 'Os Crias', canal_rh_id: '400000000000000001', cargo_recrutador_id: '500000000000000001', ponto_max_horas: '8', farm_exigir_print: false });
  cfgRepo.invalidar(GID);
  const cfg = await cfgRepo.obter(GID);
  assert.strictEqual(cfg.nome_faccao, 'Os Crias'); assert.strictEqual(cfg.ponto_max_horas, 8); assert.strictEqual(cfg.farm_exigir_print, false);
  ok('salvar: grava no banco, limpa espaços e converte tipos');
  await OPS.salvar(client, { guild: GID, usuario: ADMIN, patch: { canal_rh_id: null } });
  assert.strictEqual((await cfgRepo.obter(GID)).canal_rh_id, null);
  ok('salvar: "nenhum" limpa o campo');

  await recusa(OPS.salvar(client, { guild: GID, usuario: COMUM, patch: { nome_faccao: 'x' } }), 'sem_permissao');
  await recusa(OPS.salvar(client, { guild: GID, usuario: ADMIN, patch: { is_vip: true } }), 'invalido');
  await recusa(OPS.salvar(client, { guild: GID, usuario: ADMIN, patch: { ponto_msg_id: '1' } }), 'invalido');
  await recusa(OPS.salvar(client, { guild: GID, usuario: ADMIN, patch: { canal_rh_id: '400000000000000099' } }), 'invalido');
  await recusa(OPS.salvar(client, { guild: GID, usuario: ADMIN, patch: { canal_rh_id: '400000000000000003' } }), 'invalido');
  await recusa(OPS.salvar(client, { guild: GID, usuario: ADMIN, patch: { cargo_aprovado_id: '500000000000000002' } }), 'invalido');
  await recusa(OPS.salvar(client, { guild: GID, usuario: ADMIN, patch: { ponto_max_horas: '7' } }), 'invalido');
  await recusa(OPS.salvar(client, { guild: GID, usuario: ADMIN, patch: { nome_faccao: 'x'.repeat(101) } }), 'invalido');
  await recusa(OPS.salvar(client, { guild: GID, usuario: ADMIN, patch: { farm_exigir_print: 'sim' } }), 'invalido');
  assert.strictEqual((await cfgRepo.obter(GID)).is_vip, false);
  ok('salvar: recusa campo proibido (is_vip, ids de painel), canal sem acesso, cargo de bot e valores fora da regra');

  // --- premium ---
  await recusa(OPS.salvar(client, { guild: GID, usuario: ADMIN, patch: { faq_ativo: false } }), 'invalido');
  ok('salvar: seção Premium bloqueada sem Premium');
  await db.query("INSERT INTO vip_keys (key, dias_validade) VALUES ('KODA-TESTE-0001', 30)");
  await recusa(OPS.premium(client, { guild: GID, usuario: COMUM, chave: 'KODA-TESTE-0001' }), 'sem_permissao');
  const p = await OPS.premium(client, { guild: GID, usuario: ADMIN, chave: 'koda-teste-0001' });
  assert.strictEqual(p.dias, 30);
  await recusa(OPS.premium(client, { guild: GID, usuario: ADMIN, chave: 'KODA-TESTE-0001' }), 'invalido');
  await recusa(OPS.salvar(client, { guild: GID, usuario: ADMIN, patch: { boletim_ativo: true } }), 'invalido');
  await OPS.salvar(client, { guild: GID, usuario: ADMIN, patch: { boletim_ativo: true, boletim_canal_id: '400000000000000002' } });
  assert.strictEqual((await cfgRepo.obter(GID)).boletim_ativo, true);
  ok('premium: chave ativa uma vez só e libera o boletim (que exige canal)');

  // --- tabelas próprias dos módulos (Premium já ativo) ---
  const r2 = await OPS.salvar(client, { guild: GID, usuario: ADMIN, patch: { 'expurgo.ativo': true, 'expurgo.dias_sem_ponto': '15', 'expurgo.canal_log_id': '400000000000000002', 'sugestoes.descricao': ' Mande ideias ', farm_reset_hora: 6, painel_banner: 'https://cdn.exemplo.com/b.png' } });
  assert.deepStrictEqual(r2.valores, { 'expurgo.ativo': true, 'expurgo.dias_sem_ponto': 15, 'expurgo.canal_log_id': '400000000000000002', 'sugestoes.descricao': 'Mande ideias', farm_reset_hora: 6, painel_banner: 'https://cdn.exemplo.com/b.png' });
  const ex = await db.one('SELECT * FROM config_expurgo WHERE guild_id = $1', [GID]);
  assert.strictEqual(ex.ativo, true); assert.strictEqual(ex.dias_sem_ponto, 15);
  await recusa(OPS.salvar(client, { guild: GID, usuario: ADMIN, patch: { 'expurgo.dias_sem_ponto': 999 } }), 'invalido');
  await recusa(OPS.salvar(client, { guild: GID, usuario: ADMIN, patch: { painel_banner: 'http://inseguro.com/x.png' } }), 'invalido');
  await recusa(OPS.salvar(client, { guild: GID, usuario: ADMIN, patch: { 'promocao.ativo': true } }), 'invalido');
  await recusa(OPS.salvar(client, { guild: GID, usuario: ADMIN, patch: { 'expurgo.guild_id': '1' } }), 'invalido');
  const c2 = await OPS.config(client, { guild: GID, usuario: ADMIN });
  assert.strictEqual(c2.secoes.find((s) => s.id === 'expurgo').campos.find((f) => f.chave === 'expurgo.dias_sem_ponto').valor, 15);
  ok('salvar: tabelas próprias (expurgo, sugestões), números, links https e trava da promoção sem canal');

  // --- listas ---
  await OPS.listaSalvar(client, { guild: GID, usuario: ADMIN, nome: 'metas', item: { item_nome: 'Pó de ferro', meta_quantidade: 500 } });
  await OPS.listaSalvar(client, { guild: GID, usuario: ADMIN, nome: 'tags', item: { cargo_id: '500000000000000001', tag: '[REC]' } });
  await OPS.listaSalvar(client, { guild: GID, usuario: ADMIN, nome: 'respostas', item: { palavra_chave: 'ip', resposta: 'connect 1.2.3.4' } });
  const reg = await OPS.listaSalvar(client, { guild: GID, usuario: ADMIN, nome: 'tags', item: { cargo_id: '500000000000000001', tag: 'LDR' } });
  assert.deepStrictEqual(reg.itens.map((i) => i.tag), ['[LDR]']);
  await recusa(OPS.listaSalvar(client, { guild: GID, usuario: ADMIN, nome: 'tags', item: { cargo_id: '500000000000000002', tag: 'X' } }), 'invalido');
  await recusa(OPS.listaSalvar(client, { guild: GID, usuario: ADMIN, nome: 'metas', item: { item_nome: 'x', meta_quantidade: 0 } }), 'invalido');
  await recusa(OPS.listaSalvar(client, { guild: GID, usuario: COMUM, nome: 'metas', item: { item_nome: 'x', meta_quantidade: 1 } }), 'sem_permissao');
  await recusa(OPS.lista(client, { guild: GID, usuario: ADMIN, nome: 'server_config' }), 'invalido');
  const metas = (await OPS.lista(client, { guild: GID, usuario: ADMIN, nome: 'metas' })).itens;
  const semMeta = await OPS.listaSalvar(client, { guild: GID, usuario: ADMIN, nome: 'metas', removerId: metas[0].id });
  assert.strictEqual(semMeta.itens.length, 0);
  ok('listas: criar, substituir, remover e recusar item inválido');

  // --- pulso (números ao vivo + feed) ---
  await db.query("INSERT INTO bate_ponto (guild_id, user_id, entrada) VALUES ($1, $2, NOW() - INTERVAL '2 hours')", [GID, ADMIN]);
  await db.query("INSERT INTO recrutamento (guild_id, user_id, passaporte, experiencia, nome_rp) VALUES ($1, $2, '123', 'nenhuma', 'Zé')", [GID, COMUM]);
  const pu = await OPS.pulso(client, { guild: GID, usuario: ADMIN });
  assert.strictEqual(pu.servico.length, 1); assert.strictEqual(pu.fichas, 1); assert.strictEqual(pu.horas.length, 14);
  assert.ok(pu.feed.some((f) => f.t === 'ficha') && pu.feed.some((f) => f.t === 'ponto_in') && pu.feed.some((f) => f.t === 'acao'));
  await recusa(OPS.pulso(client, { guild: GID, usuario: COMUM }), 'sem_permissao');
  ok('pulso: em serviço, fichas, série de 14 dias e fluxo de acontecimentos');

  // --- publicar ---
  await recusa(OPS.publicar(client, { guild: GID, usuario: ADMIN, modulo: 'tribunal', canal: '400000000000000001' }), 'invalido');
  await recusa(OPS.publicar(client, { guild: GID, usuario: ADMIN, modulo: 'ponto', canal: '400000000000000003' }), 'invalido');
  const pontoMod = require('../src/modules/ponto');
  const original = pontoMod.publicarEm;
  pontoMod.publicarEm = async (g, canalId) => { await cfgRepo.salvar(g.id, { ponto_msg_canal_id: canalId, ponto_msg_id: '600000000000000001' }); return { id: '600000000000000001', channelId: canalId }; };
  const pub = await OPS.publicar(client, { guild: GID, usuario: ADMIN, modulo: 'ponto', canal: '400000000000000001' });
  pontoMod.publicarEm = original;
  assert.match(pub.url, /\/400000000000000001\/600000000000000001$/);
  const c3 = await OPS.config(client, { guild: GID, usuario: ADMIN });
  assert.strictEqual(c3.secoes.find((s) => s.id === 'ponto').publicado.msg, '600000000000000001');
  ok('publicar: recusa módulo sem painel e canal sem permissão; publica e a Mesa vê o painel');

  // --- ponta a ponta com o site local ---
  if (SITE) {
    assert.ok(process.env.PONTE_SECRET && process.env.SESSION_SECRET, 'defina PONTE_SECRET e SESSION_SECRET iguais aos do .dev.vars');
    ponte.iniciar(client);
    for (let i = 0; i < 50; i++) {
      const s = await (await fetch(SITE + '/')).text();
      if (/KODAFIVE — ONLINE/.test(s)) break;
      await new Promise((r) => setTimeout(r, 300));
      if (i === 49) assert.fail('o site não viu o bot online');
    }
    ok('e2e: bot conectou na ponte e o site mostra ONLINE');

    const b64 = (b) => Buffer.from(b).toString('base64url');
    const corpo = b64(JSON.stringify({ id: ADMIN, nome: 'Admin Teste', avatar: null, exp: Date.now() + 3600_000 }));
    const sig = crypto.createHmac('sha256', process.env.SESSION_SECRET).update(corpo).digest('base64url');
    const cookie = `koda_sessao=${corpo}.${sig}`;

    const pag = await fetch(`${SITE}/painel/kodafive/${GID}`, { headers: { cookie } });
    const html = await pag.text();
    assert.strictEqual(pag.status, 200); assert.match(html, /Facção Teste/); assert.match(html, /Os Crias/); assert.match(html, /fichas/);
    ok('e2e: a Mesa carrega a configuração real pelo bot');

    const post = await fetch(`${SITE}/api/servidor/${GID}`, { method: 'POST', headers: { cookie, 'content-type': 'application/json', origin: SITE }, body: JSON.stringify({ patch: { nome_faccao: 'Gravado pelo Site' } }) });
    const j = await post.json();
    assert.ok(j.ok, JSON.stringify(j));
    assert.strictEqual((await cfgRepo.obter(GID)).nome_faccao, 'Gravado pelo Site');
    ok('e2e: gravar no site muda o banco na hora');

    const h = { cookie, 'content-type': 'application/json', origin: SITE };
    const pul = await (await fetch(`${SITE}/api/servidor/${GID}/pulso`, { headers: { cookie } })).json();
    assert.ok(pul.ok && pul.horas.length === 14 && Array.isArray(pul.feed), JSON.stringify(pul).slice(0, 200));
    const li = await (await fetch(`${SITE}/api/servidor/${GID}/lista`, { method: 'POST', headers: h, body: JSON.stringify({ nome: 'metas', item: { item_nome: 'Cobre', meta_quantidade: 300 } }) })).json();
    assert.ok(li.ok && li.itens.some((i) => i.item_nome === 'Cobre'), JSON.stringify(li));
    const pubNeg = await fetch(`${SITE}/api/servidor/${GID}/publicar`, { method: 'POST', headers: h, body: JSON.stringify({ modulo: 'tribunal', canal: '400000000000000001' }) });
    assert.strictEqual(pubNeg.status, 400);
    ok('e2e: telemetria ao vivo, listas e publicar passam pelo site');

    const neg = await fetch(`${SITE}/api/servidor/${GID}`, { method: 'POST', headers: { cookie: cookie.slice(0, -10) + (cookie.at(-10) === 'A' ? 'B' : 'A') + cookie.slice(-9), 'content-type': 'application/json', origin: SITE }, body: JSON.stringify({ patch: { nome_faccao: 'hack' } }) });
    assert.strictEqual(neg.status, 401);
    const outro = (await fetch(`${SITE}/painel/kodafive/${GID}`, { redirect: 'manual' })).status;
    assert.strictEqual(outro, 302);
    ok('e2e: sessão adulterada e visitante sem login são barrados');
    ponte.parar();
  }

  console.log(`\n${passos} verificações da ponte • nenhum problema`);
  process.exit(0);
})().catch((e) => { console.error('✘', e?.stack || e); process.exit(1); });
