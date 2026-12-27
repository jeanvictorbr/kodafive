// Contexto de cada interação: responde do jeito certo sem nunca deixar "A interação falhou".
const kit = require('../ui/kit');
const cfgRepo = require('../repo/config');
const { log } = require('./log');
const { personalizar } = require('../ui/marca');
const permbot = require('./permbot');
const recusas = require('./recusas');

const L = log('ctx');
const LIMITE_DEFER = 1800; // ms: o Discord dá 3 s; adiamos antes disso se o handler ainda não respondeu

// Ao editar uma mensagem: se a tela nova traz imagens (files) ou não usa nenhuma imagem anexada,
// os anexos antigos saem (nada de imagem de outra aba sobrando). Se ela ainda usa o anexo antigo
// (ex.: card do farm com o print, editado ao invalidar), os anexos ficam como estão.
function trocaDeAnexos(payload) {
  if ('attachments' in payload) return {};
  if (payload.files?.length) return { attachments: [] };
  return JSON.stringify(payload.components || []).includes('attachment://') ? {} : { attachments: [] };
}

class Ctx {
  constructor(i, { modo = 'auto', abreModal = false } = {}) {
    this.i = i;
    this.client = i.client;
    this.guild = i.guild;
    this.gid = i.guildId;
    this.uid = i.user.id;
    this.membro = i.member;
    this.abreModal = abreModal;
    this._defer = null;
    this._modo = modo === 'auto' ? (i.isMessageComponent?.() || (i.isModalSubmit?.() && i.isFromMessage?.()) ? 'update' : 'reply') : modo;
    // O prazo de 3 s conta de quando o Discord criou a interação, não de quando ela chegou aqui:
    // se ela já chegou atrasada (rede/fila), adiamos mais cedo.
    const atraso = Math.min(Math.max(Date.now() - (i.createdTimestamp || Date.now()), 0), LIMITE_DEFER - 300);
    if (!abreModal) this._timer = setTimeout(() => this._adiar(), LIMITE_DEFER - atraso);
  }

  _adiar() {
    if (this.i.replied || this.i.deferred || this._defer) return;
    this._defer = (this._modo === 'update' ? this.i.deferUpdate() : this.i.deferReply({ flags: kit.FLAG_EFEMERO }))
      .catch(e => L.debug('defer falhou', e.message));
  }
  // garante resposta adiada já (para trabalhos longos)
  async adiar(modo) { if (modo) this._modo = modo; clearTimeout(this._timer); this._adiar(); await this._defer; }
  fim() { clearTimeout(this._timer); }

  // A ação já foi concluída: se a confirmação não chegar à pessoa, repetir o pedido mostra este texto em vez de
  // fazer tudo de novo (vale nas rotas com `unico`).
  feito(texto) { this._feito = texto; }

  cfg() { return cfgRepo.obter(this.gid); }

  // Antes de publicar num canal: texto explicando o que falta ao bot ali (ou null se está tudo certo / não dá para saber)
  faltaNoCanal(canalId, opcoes) {
    const falta = permbot.faltaNoCanal(this.guild, canalId, opcoes);
    return falta?.length ? `O bot não tem, em <#${canalId}>, a permissão: **${falta.join('**, **')}**.\nAjuste nas permissões do canal e tente de novo.` : null;
  }
  async premium() { return cfgRepo.premium(await this.cfg()); }

  // Substitui a mensagem do painel (botões/menus do próprio painel)
  async atualizar(payload) {
    payload = await personalizar(this.guild, payload);
    clearTimeout(this._timer); await this._defer;
    const p = { ...trocaDeAnexos(payload), ...payload, flags: kit.FLAG_V2 };
    if (this.i.deferred || this.i.replied) {
      try { return await recusas.insistir(this, () => this.i.editReply(p)); } catch (e) {
        // painel público: o bot edita a mensagem com a própria permissão, sem depender do token do clique
        const m = this._modo === 'update' ? this.i.message : null;
        if (!recusas.ehRecusa(e) || !m?.edit || m.flags?.has?.(kit.FLAG_EFEMERO)) throw e;
        const r = await m.edit(p).catch(() => null);
        if (!r) throw e;
        recusas.registrar(this.i, 'editadas');
        return r;
      }
    }
    if (this._modo === 'update' && (this.i.update)) return this.i.update(p);
    return this.i.reply({ ...payload });
  }

  // Abre uma resposta nova, só para quem clicou
  async responder(payload) {
    payload = await personalizar(this.guild, payload);
    clearTimeout(this._timer); await this._defer;
    const efemero = { ...payload, flags: (payload.flags ?? kit.FLAG_V2) | kit.FLAG_EFEMERO };
    if (!this.i.deferred && !this.i.replied) return this.i.reply(efemero);
    if (this.i.deferred && !this.i.replied && this._modo === 'reply') return recusas.insistir(this, () => this.i.editReply({ ...payload, flags: kit.FLAG_V2 }));
    return recusas.insistir(this, () => this.i.followUp(efemero));
  }

  async modal(m) {
    clearTimeout(this._timer);
    if (this.i.deferred || this.i.replied) return this.responder(kit.aviso('aviso', 'Clique no botão de novo para abrir o formulário.'));
    return this.i.showModal(m);
  }

  ok(t, o) { return this.responder(kit.aviso('ok', t, o)); }
  erro(t, o) { return this.responder(kit.aviso('erro', t, o)); }
  info(t, o) { return this.responder(kit.aviso('info', t, o)); }

  // Valores de formulário (modal)
  campo(id) { try { return this.i.fields.getTextInputValue(id)?.trim() ?? ''; } catch { return ''; } }
  lista(id) { try { return this.i.fields.getStringSelectValues(id) ?? []; } catch { return []; } }
  usuarioCampo(id) { try { return this.i.fields.getSelectedUsers(id)?.first() ?? null; } catch { return null; } }
  cargoCampo(id) { try { return this.i.fields.getSelectedRoles(id)?.first() ?? null; } catch { return null; } }
  arquivos(id) { try { return [...(this.i.fields.getUploadedFiles(id)?.values() ?? [])]; } catch { return []; } }
  marcados(id) { try { return [...(this.i.fields.getCheckboxGroup(id) ?? [])]; } catch { return []; } }
  escolha(id) { try { return this.i.fields.getRadioGroup(id) ?? null; } catch { return null; } }
  // Valores de menu (select)
  get valores() { return this.i.values ?? []; }
}

module.exports = { Ctx };
