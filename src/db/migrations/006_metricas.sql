-- Aviso de vencimento do Premium (1 DM por validade) e métricas do painel do desenvolvedor.

-- Guarda para qual validade o dono já foi avisado: ao renovar, a validade muda e o aviso volta a valer.
ALTER TABLE server_config ADD COLUMN IF NOT EXISTS vip_aviso_para TIMESTAMP;

-- Uso de cada módulo por dia (horário de Brasília) e por servidor.
CREATE TABLE IF NOT EXISTS uso_modulos (
  dia DATE NOT NULL,
  modulo VARCHAR(32) NOT NULL,
  guild_id VARCHAR(32) NOT NULL,
  usos INT NOT NULL DEFAULT 0,
  PRIMARY KEY (dia, modulo, guild_id)
);
CREATE INDEX IF NOT EXISTS ix_uso_modulos_dia ON uso_modulos (dia);

-- Quando o bot entrou e saiu de cada servidor.
CREATE TABLE IF NOT EXISTS servidores_hist (
  guild_id VARCHAR(32) PRIMARY KEY,
  nome TEXT,
  membros INT,
  entrou_em TIMESTAMP DEFAULT NOW(),
  saiu_em TIMESTAMP
);
CREATE INDEX IF NOT EXISTS ix_servidores_hist_saida ON servidores_hist (saiu_em) WHERE saiu_em IS NOT NULL;
