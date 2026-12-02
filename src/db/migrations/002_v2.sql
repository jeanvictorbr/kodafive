-- KodaFive v2: novos campos, tabelas e índices para aguentar centenas de servidores.

-- Configuração geral
ALTER TABLE server_config ADD COLUMN IF NOT EXISTS cargo_suspenso_id VARCHAR(32);
ALTER TABLE server_config ADD COLUMN IF NOT EXISTS boletim_canal_id VARCHAR(32);
ALTER TABLE server_config ADD COLUMN IF NOT EXISTS boletim_ativo BOOLEAN DEFAULT false;
ALTER TABLE server_config ADD COLUMN IF NOT EXISTS boletim_ultimo DATE;
ALTER TABLE server_config ADD COLUMN IF NOT EXISTS farm_modo VARCHAR(16) DEFAULT 'individual';
ALTER TABLE server_config ADD COLUMN IF NOT EXISTS farm_reset_dia INT DEFAULT 1;
ALTER TABLE server_config ADD COLUMN IF NOT EXISTS farm_reset_hora INT DEFAULT 0;
ALTER TABLE server_config ADD COLUMN IF NOT EXISTS farm_ciclo_inicio TIMESTAMP DEFAULT NOW();
ALTER TABLE server_config ADD COLUMN IF NOT EXISTS farm_exigir_print BOOLEAN DEFAULT true;
-- ciclo atual dos clientes antigos começa na meta mais antiga (o reset antigo renovava criado_em)
UPDATE server_config s SET farm_ciclo_inicio = COALESCE((SELECT MIN(m.criado_em) FROM meta_farm_config m WHERE m.guild_id = s.guild_id), NOW());
ALTER TABLE server_config ADD COLUMN IF NOT EXISTS rec_perguntas JSONB;
ALTER TABLE server_config ADD COLUMN IF NOT EXISTS rec_apelido_formato VARCHAR(64) DEFAULT '{nome} | {id}';
ALTER TABLE server_config ADD COLUMN IF NOT EXISTS ponto_msg_id VARCHAR(32);
ALTER TABLE server_config ADD COLUMN IF NOT EXISTS ponto_msg_canal_id VARCHAR(32);
ALTER TABLE server_config ADD COLUMN IF NOT EXISTS ponto_max_horas INT DEFAULT 12;
ALTER TABLE server_config ADD COLUMN IF NOT EXISTS organograma_canal_id VARCHAR(32);
ALTER TABLE server_config ADD COLUMN IF NOT EXISTS organograma_msg_id VARCHAR(32);
ALTER TABLE server_config ADD COLUMN IF NOT EXISTS organograma_cargos JSONB;
ALTER TABLE server_config ADD COLUMN IF NOT EXISTS criado_em TIMESTAMP DEFAULT NOW();
ALTER TABLE server_config ADD COLUMN IF NOT EXISTS atualizado_em TIMESTAMP DEFAULT NOW();

-- Tribunal: suspensão com prazo real
ALTER TABLE conduta ADD COLUMN IF NOT EXISTS expira_em TIMESTAMP;
ALTER TABLE conduta ADD COLUMN IF NOT EXISTS encerrada_em TIMESTAMP;
ALTER TABLE conduta ADD COLUMN IF NOT EXISTS revogada_por VARCHAR(32);
UPDATE conduta SET expira_em = data + make_interval(hours => duracao_horas)
  WHERE tipo = 'suspensao' AND expira_em IS NULL AND duracao_horas > 0;
UPDATE conduta SET ativa = false, encerrada_em = NOW()
  WHERE tipo = 'suspensao' AND ativa = true AND expira_em IS NOT NULL AND expira_em < NOW();

-- Recrutamento: respostas livres + quem decidiu
ALTER TABLE recrutamento ADD COLUMN IF NOT EXISTS respostas JSONB;
ALTER TABLE recrutamento ADD COLUMN IF NOT EXISTS decidido_por VARCHAR(32);
ALTER TABLE recrutamento ADD COLUMN IF NOT EXISTS decidido_em TIMESTAMP;
ALTER TABLE recrutamento ADD COLUMN IF NOT EXISTS motivo_decisao TEXT;
ALTER TABLE recrutamento ADD COLUMN IF NOT EXISTS mensagem_id VARCHAR(32);

-- Farm: quem validou
ALTER TABLE entregas_farm ADD COLUMN IF NOT EXISTS validado_por VARCHAR(32);

-- Ponto: fechado automaticamente?
ALTER TABLE bate_ponto ADD COLUMN IF NOT EXISTS fechado_auto BOOLEAN DEFAULT false;

-- Expurgo: estado por membro (aviso, depois ação, sem spam)
CREATE TABLE IF NOT EXISTS expurgo_estado (
  guild_id VARCHAR(32) NOT NULL,
  user_id VARCHAR(32) NOT NULL,
  avisado_em TIMESTAMP,
  aplicado_em TIMESTAMP,
  PRIMARY KEY (guild_id, user_id)
);

-- Auditoria de ações administrativas
CREATE TABLE IF NOT EXISTS auditoria (
  id BIGSERIAL PRIMARY KEY,
  guild_id VARCHAR(32) NOT NULL,
  user_id VARCHAR(32) NOT NULL,
  acao VARCHAR(64) NOT NULL,
  detalhe TEXT,
  criado_em TIMESTAMP DEFAULT NOW()
);

-- Índices
CREATE INDEX IF NOT EXISTS ix_ponto_guild_user_status ON bate_ponto (guild_id, user_id, status);
CREATE INDEX IF NOT EXISTS ix_ponto_guild_entrada ON bate_ponto (guild_id, entrada);
CREATE INDEX IF NOT EXISTS ix_farm_guild_status ON entregas_farm (guild_id, status);
CREATE INDEX IF NOT EXISTS ix_farm_meta_user ON entregas_farm (meta_id, user_id);
CREATE INDEX IF NOT EXISTS ix_metas_guild ON meta_farm_config (guild_id);
CREATE INDEX IF NOT EXISTS ix_rec_guild_user_status ON recrutamento (guild_id, user_id, status);
CREATE INDEX IF NOT EXISTS ix_conduta_guild_user ON conduta (guild_id, user_id);
CREATE INDEX IF NOT EXISTS ix_conduta_susp_ativa ON conduta (expira_em) WHERE tipo = 'suspensao' AND ativa = true;
CREATE INDEX IF NOT EXISTS ix_plantao_guild_status ON plantao (guild_id, status);
CREATE INDEX IF NOT EXISTS ix_sugestoes_guild ON sugestoes (guild_id, status);
CREATE INDEX IF NOT EXISTS ix_membros_guild_xp ON membros (guild_id, xp DESC);
CREATE INDEX IF NOT EXISTS ix_aliancas_guild ON aliancas (guild_id);
CREATE INDEX IF NOT EXISTS ix_auditoria_guild ON auditoria (guild_id, criado_em DESC);
CREATE INDEX IF NOT EXISTS ix_vip_expira ON server_config (vip_expira_em) WHERE is_vip = true;
