USE equipcheck;

-- para poder rodar o script de novo
DROP TRIGGER IF EXISTS trg_equip_ai;
DROP TRIGGER IF EXISTS trg_equip_bu;
DROP TRIGGER IF EXISTS trg_equip_au;
DROP TRIGGER IF EXISTS trg_equip_bd;
DROP TRIGGER IF EXISTS trg_insp_bi;
DROP TRIGGER IF EXISTS trg_insp_ai;
DROP TRIGGER IF EXISTS trg_insp_bu;
DROP TRIGGER IF EXISTS trg_insp_au;
DROP TRIGGER IF EXISTS trg_insp_bd;
DROP TRIGGER IF EXISTS trg_hist_equip_bu;
DROP TRIGGER IF EXISTS trg_hist_equip_bd;
DROP TRIGGER IF EXISTS trg_hist_insp_bu;
DROP TRIGGER IF EXISTS trg_hist_insp_bd;

DELIMITER $$
CREATE TRIGGER trg_equip_ai
AFTER INSERT ON equipamento
FOR EACH ROW
BEGIN
  INSERT INTO historico_equipamento
    (id_equipamento, firmware_anterior, software_anterior,
      firmware_novo, software_novo, responsavel, justificativa)
  VALUES
    (NEW.id_equipamento, NULL, NULL,
      NEW.versao_firmware, NEW.versao_software, NEW.cadastrado_por,
      'Cadastro inicial do equipamento');
END$$

CREATE TRIGGER trg_equip_bu
BEFORE UPDATE ON equipamento
FOR EACH ROW
BEGIN
  -- RF05: mudar versão exige responsável e justificativa
  IF NOT (NEW.versao_firmware <=> OLD.versao_firmware)
      OR NOT (NEW.versao_software <=> OLD.versao_software) THEN
    IF NEW.responsavel_alteracao IS NULL
        OR CHAR_LENGTH(TRIM(NEW.responsavel_alteracao)) = 0
        OR NEW.justificativa_alteracao IS NULL
        OR CHAR_LENGTH(TRIM(NEW.justificativa_alteracao)) < 10
        OR (NEW.justificativa_alteracao <=> OLD.justificativa_alteracao) THEN
      SIGNAL SQLSTATE '45000'
        SET MESSAGE_TEXT = 'Alteração de versão exige responsavel_alteracao e justificativa_alteracao (mín. 10 caracteres, nova a cada alteração).';
    END IF;
  END IF;
END$$

CREATE TRIGGER trg_equip_au
AFTER UPDATE ON equipamento
FOR EACH ROW
BEGIN
  IF NOT (NEW.versao_firmware <=> OLD.versao_firmware)
      OR NOT (NEW.versao_software <=> OLD.versao_software) THEN
    INSERT INTO historico_equipamento
      (id_equipamento, firmware_anterior, software_anterior,
        firmware_novo, software_novo, responsavel, justificativa)
    VALUES
      (NEW.id_equipamento, OLD.versao_firmware, OLD.versao_software,
        NEW.versao_firmware, NEW.versao_software,
        NEW.responsavel_alteracao, NEW.justificativa_alteracao);
  END IF;
END$$

CREATE TRIGGER trg_equip_bd
BEFORE DELETE ON equipamento
FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000'
    SET MESSAGE_TEXT = 'Equipamentos não podem ser excluídos (histórico preservado).';
END$$

CREATE TRIGGER trg_insp_bi
BEFORE INSERT ON inspecao
FOR EACH ROW
BEGIN
  DECLARE v_fw VARCHAR(30) DEFAULT NULL;
  DECLARE v_sw VARCHAR(30) DEFAULT NULL;

  SELECT versao_firmware, versao_software
    INTO v_fw, v_sw
    FROM equipamento
    WHERE id_equipamento = NEW.id_equipamento;

  IF v_fw IS NULL THEN
    SIGNAL SQLSTATE '45000'
      SET MESSAGE_TEXT = 'Equipamento não cadastrado: registre o equipamento antes da inspeção.';
  END IF;

  -- RF05: a aprovação é feita depois
  IF NEW.aprovada <> 0 THEN
    SIGNAL SQLSTATE '45000'
      SET MESSAGE_TEXT = 'A inspeção é registrada sem aprovação; aprove depois informando responsavel_alteracao e justificativa_alteracao.';
  END IF;

  -- RF06: versões e data definidas pelo banco
  SET NEW.versao_firmware = v_fw;
  SET NEW.versao_software = v_sw;
  SET NEW.data_hora = CURRENT_TIMESTAMP(6);
  SET NEW.responsavel_alteracao = NULL;
  SET NEW.justificativa_alteracao = NULL;
END$$

CREATE TRIGGER trg_insp_ai
AFTER INSERT ON inspecao
FOR EACH ROW
BEGIN
  -- RF03: fora da faixa bloqueia
  IF NOT (NEW.medicao BETWEEN 10.00 AND 20.00) THEN
    UPDATE equipamento SET status = 'Bloqueado'
      WHERE id_equipamento = NEW.id_equipamento;
  END IF;
END$$

CREATE TRIGGER trg_insp_bu
BEFORE UPDATE ON inspecao
FOR EACH ROW
BEGIN
  IF NOT (NEW.id_equipamento <=> OLD.id_equipamento)
      OR NOT (NEW.responsavel <=> OLD.responsavel)
      OR NOT (NEW.data_hora <=> OLD.data_hora)
      OR NOT (NEW.versao_firmware <=> OLD.versao_firmware)
      OR NOT (NEW.versao_software <=> OLD.versao_software) THEN
    SIGNAL SQLSTATE '45000'
      SET MESSAGE_TEXT = 'Somente medicao, aprovada e observacao podem ser alteradas em uma inspecao.';
  END IF;

  -- RF05: alterar inspeção exige responsável e justificativa
  IF NOT (NEW.medicao <=> OLD.medicao)
      OR NOT (NEW.aprovada <=> OLD.aprovada)
      OR NOT (NEW.observacao <=> OLD.observacao) THEN
    IF NEW.responsavel_alteracao IS NULL
        OR CHAR_LENGTH(TRIM(NEW.responsavel_alteracao)) = 0
        OR NEW.justificativa_alteracao IS NULL
        OR CHAR_LENGTH(TRIM(NEW.justificativa_alteracao)) < 10
        OR (NEW.justificativa_alteracao <=> OLD.justificativa_alteracao) THEN
      SIGNAL SQLSTATE '45000'
        SET MESSAGE_TEXT = 'Alteração de inspeção exige responsavel_alteracao e justificativa_alteracao (mín. 10 caracteres, nova a cada alteração).';
    END IF;
  END IF;
END$$

CREATE TRIGGER trg_insp_au
AFTER UPDATE ON inspecao
FOR EACH ROW
BEGIN
  IF NOT (NEW.medicao <=> OLD.medicao)
      OR NOT (NEW.aprovada <=> OLD.aprovada)
      OR NOT (NEW.observacao <=> OLD.observacao) THEN

    INSERT INTO historico_inspecao
      (id_inspecao, medicao_anterior, medicao_nova,
        aprovada_anterior, aprovada_nova, observacao_nova,
        responsavel, justificativa)
    VALUES
      (NEW.id_inspecao, OLD.medicao, NEW.medicao,
        OLD.aprovada, NEW.aprovada, NEW.observacao,
        NEW.responsavel_alteracao, NEW.justificativa_alteracao);

    IF NOT (NEW.medicao BETWEEN 10.00 AND 20.00)
        OR (OLD.aprovada = 1 AND NEW.aprovada = 0) THEN
      -- RF04: fora da faixa ou aprovação revogada bloqueia,
      -- se não tiver outra mais nova aprovada
      IF NOT EXISTS (SELECT 1
                        FROM inspecao i
                        WHERE i.id_equipamento = NEW.id_equipamento
                          AND i.id_inspecao > NEW.id_inspecao
                          AND i.aprovada = 1
                          AND i.medicao BETWEEN 10.00 AND 20.00) THEN
        UPDATE equipamento SET status = 'Bloqueado'
          WHERE id_equipamento = NEW.id_equipamento;
      END IF;
    ELSEIF NEW.aprovada = 1
        AND NEW.id_inspecao = (SELECT MAX(i.id_inspecao)
                                  FROM inspecao i
                                  WHERE i.id_equipamento = NEW.id_equipamento) THEN
      -- RF04: só a última inspeção libera
      UPDATE equipamento SET status = 'Apto'
        WHERE id_equipamento = NEW.id_equipamento;
    END IF;
  END IF;
END$$

CREATE TRIGGER trg_insp_bd
BEFORE DELETE ON inspecao
FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000'
    SET MESSAGE_TEXT = 'Inspeções não podem ser excluídas (histórico preservado).';
END$$

CREATE TRIGGER trg_hist_equip_bu BEFORE UPDATE ON historico_equipamento
FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'historico_equipamento é somente inserção.';
END$$

CREATE TRIGGER trg_hist_equip_bd BEFORE DELETE ON historico_equipamento
FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'historico_equipamento é somente inserção.';
END$$

CREATE TRIGGER trg_hist_insp_bu BEFORE UPDATE ON historico_inspecao
FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'historico_inspecao é somente inserção.';
END$$

CREATE TRIGGER trg_hist_insp_bd BEFORE DELETE ON historico_inspecao
FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'historico_inspecao é somente inserção.';
END$$

DELIMITER ;

CREATE OR REPLACE VIEW v_status_atual_equipamento AS
SELECT e.id_equipamento,
        e.versao_firmware,
        e.versao_software,
        e.status            AS status_atual,
        i.medicao           AS ultima_medicao,
        i.classificacao     AS ultima_classificacao,
        i.aprovada          AS ultima_aprovada,
        i.responsavel       AS ultimo_responsavel,
        i.data_hora         AS ultima_inspecao
FROM equipamento e
LEFT JOIN inspecao i
  ON i.id_inspecao = (
        SELECT i2.id_inspecao
        FROM inspecao i2
        WHERE i2.id_equipamento = e.id_equipamento
        ORDER BY i2.id_inspecao DESC
        LIMIT 1
      );