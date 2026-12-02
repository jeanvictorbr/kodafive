// Quem pode o quê. Regra de ouro: sem cargo configurado, só a administração passa.
const { PermissionFlagsBits: P } = require('discord.js');
const { env } = require('./env');

const ehDev = (uid) => env.devIds.has(uid);

function temCargo(membro, id) {
  if (!id || !membro) return false;
  const roles = membro.roles?.cache ?? null;
  if (roles) return roles.has(id);
  return Array.isArray(membro.roles) && membro.roles.includes(id); // membro "cru" da API
}

function ehAdmin(membro, guild, uid) {
  if (ehDev(uid)) return true;
  if (guild && guild.ownerId === uid) return true;
  const perms = membro?.permissions;
  if (!perms) return false;
  if (typeof perms.has === 'function') return perms.has(P.Administrator) || perms.has(P.ManageGuild);
  const bits = BigInt(perms);
  return (bits & P.Administrator) === P.Administrator || (bits & P.ManageGuild) === P.ManageGuild;
}

// nivel: 'publico' | 'admin' | 'rh' | 'tribunal' | 'plantao' | 'dev'
function pode(nivel, { membro, guild, uid, cfg }) {
  switch (nivel) {
    case 'publico': return true;
    case 'dev': return ehDev(uid);
    case 'admin': return ehAdmin(membro, guild, uid);
    case 'rh': return ehAdmin(membro, guild, uid) || temCargo(membro, cfg?.cargo_recrutador_id);
    case 'tribunal': return ehAdmin(membro, guild, uid) || temCargo(membro, cfg?.cargo_tribunal_id);
    case 'plantao':
      if (cfg?.cargo_plantao_id) return temCargo(membro, cfg.cargo_plantao_id) || ehAdmin(membro, guild, uid);
      return ehAdmin(membro, guild, uid) || temCargo(membro, cfg?.cargo_recrutador_id);
    default: return false;
  }
}

const NOMES = {
  admin: 'a administração do servidor',
  rh: 'a equipe de recrutamento',
  tribunal: 'o Tribunal da facção',
  plantao: 'a equipe de plantão',
  dev: 'o desenvolvedor do KodaFive',
};

module.exports = { pode, ehDev, ehAdmin, temCargo, NOMES };
