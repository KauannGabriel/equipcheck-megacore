import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  STATUS,
  classificar,
  normalizarMedicao,
  normalizarObservacao,
  proximoStatus,
  validarIdEquipamento,
  validarJustificativa,
  validarResponsavel,
  validarVersao,
} from '../src/regras.js';

const codigoDe = (fn) => {
  try {
    fn();
  } catch (e) {
    return e.codigo;
  }
  return undefined;
};

describe('RF01 - identificador e versões', () => {
  it('aceita o formato EQP-001', () => {
    assert.equal(validarIdEquipamento('EQP-001'), 'EQP-001');
    assert.equal(validarIdEquipamento('  EQP-042 '), 'EQP-042');
  });

  it('rejeita IDs fora do formato', () => {
    for (const id of ['', 'EQP-1', 'EQP-0001', 'eqp-001', 'EQP001', 'XYZ-001', null, undefined, 1]) {
      assert.equal(codigoDe(() => validarIdEquipamento(id)), 'ID_INVALIDO', String(id));
    }
  });

  it('rejeita versão vazia ou ausente', () => {
    for (const v of ['', '   ', null, undefined, 3]) {
      assert.equal(codigoDe(() => validarVersao(v, 'firmware')), 'VERSAO_OBRIGATORIA', String(v));
    }
    assert.equal(validarVersao(' 1.0.0 ', 'firmware'), '1.0.0');
  });

  it('versão respeita o VARCHAR(30) do banco', () => {
    assert.equal(validarVersao('x'.repeat(30), 'firmware').length, 30);
    assert.equal(codigoDe(() => validarVersao('x'.repeat(31), 'firmware')), 'VERSAO_INVALIDA');
  });
});

describe('RF02 - medição numérica', () => {
  it('aceita números e textos numéricos', () => {
    assert.equal(normalizarMedicao(12.5), 12.5);
    assert.equal(normalizarMedicao('12.5'), 12.5);
    assert.equal(normalizarMedicao('12,5'), 12.5);
    assert.equal(normalizarMedicao(' 10 '), 10);
    assert.equal(normalizarMedicao(0.1 + 0.2 + 9.7), 10);
  });

  it('rejeita valores não numéricos', () => {
    for (const v of ['abc', '', '12abc', '1,2,3', NaN, Infinity, null, undefined, true, {}, []]) {
      assert.equal(codigoDe(() => normalizarMedicao(v)), 'MEDICAO_INVALIDA', String(v));
    }
  });

  it('rejeita mais de 2 casas decimais e valores acima do limite do DECIMAL(8,2)', () => {
    assert.equal(codigoDe(() => normalizarMedicao('9.999')), 'MEDICAO_INVALIDA');
    assert.equal(codigoDe(() => normalizarMedicao(1_000_000)), 'MEDICAO_INVALIDA');
  });
});

describe('RF03 - classificação pela faixa de 10 a 20', () => {
  it('extremos são Apto', () => {
    assert.equal(classificar(10), STATUS.APTO);
    assert.equal(classificar(20), STATUS.APTO);
  });

  it('logo fora dos extremos é Bloqueado', () => {
    assert.equal(classificar(9.99), STATUS.BLOQUEADO);
    assert.equal(classificar(20.01), STATUS.BLOQUEADO);
  });

  it('dentro e longe da faixa', () => {
    assert.equal(classificar(15), STATUS.APTO);
    assert.equal(classificar(0), STATUS.BLOQUEADO);
    assert.equal(classificar(-5), STATUS.BLOQUEADO);
    assert.equal(classificar(1000), STATUS.BLOQUEADO);
  });

  it('valor inválido nunca libera (falha segura)', () => {
    assert.equal(classificar(NaN), STATUS.BLOQUEADO);
    assert.equal(classificar(undefined), STATUS.BLOQUEADO);
  });
});

describe('RF04 - transição de status', () => {
  const dentro = (aprovada) => ({ medicao: 15, aprovada });
  const fora = { medicao: 25, aprovada: true };

  it('fora da faixa bloqueia, mesmo estando Apto e mesmo "aprovada"', () => {
    assert.equal(proximoStatus(STATUS.APTO, fora), STATUS.BLOQUEADO);
  });

  it('dentro da faixa sem aprovação não libera um Bloqueado', () => {
    assert.equal(proximoStatus(STATUS.BLOQUEADO, dentro(false)), STATUS.BLOQUEADO);
  });

  it('dentro da faixa e aprovada libera um Bloqueado', () => {
    assert.equal(proximoStatus(STATUS.BLOQUEADO, dentro(true)), STATUS.APTO);
  });

  it('um Apto continua Apto com nova inspeção dentro da faixa', () => {
    assert.equal(proximoStatus(STATUS.APTO, dentro(false)), STATUS.APTO);
  });

  it('revogar a aprovação bloqueia', () => {
    assert.equal(proximoStatus(STATUS.APTO, dentro(false), true), STATUS.BLOQUEADO);
  });
});

describe('RF05 - responsável e justificativa', () => {
  it('exige responsável', () => {
    for (const v of ['', '  ', null, undefined]) {
      assert.equal(codigoDe(() => validarResponsavel(v)), 'RESPONSAVEL_OBRIGATORIO', String(v));
    }
    assert.equal(validarResponsavel(' Ana '), 'Ana');
  });

  it('exige justificativa com no mínimo 10 caracteres', () => {
    assert.equal(codigoDe(() => validarJustificativa('')), 'JUSTIFICATIVA_OBRIGATORIA');
    assert.equal(codigoDe(() => validarJustificativa(undefined)), 'JUSTIFICATIVA_OBRIGATORIA');
    assert.equal(codigoDe(() => validarJustificativa('curta')), 'JUSTIFICATIVA_CURTA');
    assert.equal(codigoDe(() => validarJustificativa('123456789')), 'JUSTIFICATIVA_CURTA');
    assert.equal(validarJustificativa('1234567890'), '1234567890');
  });

  it('não conta espaços nas pontas para o mínimo', () => {
    assert.equal(codigoDe(() => validarJustificativa('   abc       ')), 'JUSTIFICATIVA_CURTA');
  });

  it('exige justificativa diferente da anterior', () => {
    const anterior = 'Atualização de versão';
    assert.equal(codigoDe(() => validarJustificativa(anterior, anterior)), 'JUSTIFICATIVA_REPETIDA');
    assert.equal(codigoDe(() => validarJustificativa('  atualização DE versão ', anterior)), 'JUSTIFICATIVA_REPETIDA');
    assert.equal(validarJustificativa('Outra atualização', anterior), 'Outra atualização');
  });
});

describe('observação', () => {
  it('é opcional e vazia vira null', () => {
    assert.equal(normalizarObservacao(undefined), null);
    assert.equal(normalizarObservacao(null), null);
    assert.equal(normalizarObservacao('   '), null);
    assert.equal(normalizarObservacao(' ok '), 'ok');
  });

  it('rejeita tipo inválido', () => {
    assert.equal(codigoDe(() => normalizarObservacao(5)), 'OBSERVACAO_INVALIDA');
  });
});
