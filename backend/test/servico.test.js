import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { criarServico } from '../src/servico.js';
import { popularDemonstracao } from '../src/seed.js';

// relógio falso: cada chamada avança 1 minuto
function relogioFalso() {
  let minuto = 0;
  return () => new Date(Date.UTC(2026, 0, 1, 0, minuto++, 0));
}

const codigoDe = (fn) => {
  try {
    fn();
  } catch (e) {
    return e.codigo;
  }
  return undefined;
};

let servico;
beforeEach(() => {
  servico = criarServico({ agora: relogioFalso() });
  servico.cadastrarEquipamento({ id: 'EQP-001', firmware: '1.0.0', software: '1.0.0', cadastradoPor: 'Ana' });
});

// registra e, se pedir, aprova
const aprovar = (id, aprovada = true) =>
  servico.corrigirInspecao(id, { aprovada, responsavel: 'Rita', justificativa: `Conferida pela qualidade: ${aprovada}` });
const inspecionar = (medicao, aprovada = false, id = 'EQP-001') => {
  const r = servico.registrarInspecao(id, { medicao, responsavel: 'Ana' });
  return aprovada ? aprovar(r.inspecao.id) : r;
};

describe('RF01 - cadastro de equipamento', () => {
  it('cadastra com versões e começa Bloqueado, sem inspeção', () => {
    const eq = servico.consultarEquipamento('EQP-001');
    assert.equal(eq.firmware, '1.0.0');
    assert.equal(eq.software, '1.0.0');
    assert.equal(eq.status, 'Bloqueado');
    assert.equal(eq.ultimaInspecao, null);
    assert.equal(eq.cadastradoPor, 'Ana');
  });

  it('exige quem cadastrou, como no banco', () => {
    assert.equal(
      codigoDe(() => servico.cadastrarEquipamento({ id: 'EQP-002', firmware: '1', software: '1' })),
      'RESPONSAVEL_OBRIGATORIO',
    );
  });

  it('rejeita ID repetido', () => {
    assert.equal(
      codigoDe(() => servico.cadastrarEquipamento({ id: 'EQP-001', firmware: '2', software: '2', cadastradoPor: 'Ana' })),
      'ID_DUPLICADO',
    );
  });

  it('rejeita cadastro sem versão de firmware ou de software', () => {
    assert.equal(codigoDe(() => servico.cadastrarEquipamento({ id: 'EQP-002', software: '1' })), 'VERSAO_OBRIGATORIA');
    assert.equal(codigoDe(() => servico.cadastrarEquipamento({ id: 'EQP-002', firmware: '1' })), 'VERSAO_OBRIGATORIA');
    assert.equal(codigoDe(() => servico.cadastrarEquipamento({ id: 'EQP-002', firmware: ' ', software: '1' })), 'VERSAO_OBRIGATORIA');
  });

  it('rejeita ID fora do formato e não cadastra nada', () => {
    assert.equal(codigoDe(() => servico.cadastrarEquipamento({ id: 'EQP-2', firmware: '1', software: '1' })), 'ID_INVALIDO');
    assert.equal(servico.listarEquipamentos().length, 1);
  });
});

describe('RF02 e RF03 - inspeção e classificação', () => {
  it('classifica pelas bordas e guarda a medição como decimal', () => {
    const esperado = [
      [9.99, 'Bloqueado'],
      [10, 'Apto'],
      [20, 'Apto'],
      [20.01, 'Bloqueado'],
    ];
    for (const [medicao, classificacao] of esperado) {
      assert.equal(inspecionar(medicao).inspecao.classificacao, classificacao, String(medicao));
    }
    assert.equal(inspecionar('12,5').inspecao.medicao, 12.5);
  });

  it('rejeita medição não numérica e não registra a inspeção', () => {
    assert.equal(codigoDe(() => inspecionar('abc')), 'MEDICAO_INVALIDA');
    assert.equal(servico.listarInspecoes('EQP-001').length, 0);
  });

  it('exige responsável', () => {
    assert.equal(
      codigoDe(() => servico.registrarInspecao('EQP-001', { medicao: 12 })),
      'RESPONSAVEL_OBRIGATORIO',
    );
  });

  it('a classificação enviada pelo usuário é ignorada', () => {
    const { inspecao } = servico.registrarInspecao('EQP-001', {
      medicao: 50,
      classificacao: 'Apto',
      responsavel: 'Ana',
    });
    assert.equal(inspecao.classificacao, 'Bloqueado');
  });

  it('equipamento inexistente', () => {
    assert.equal(codigoDe(() => inspecionar(12, false, 'EQP-999')), 'EQUIPAMENTO_NAO_ENCONTRADO');
  });

  it('a inspeção guarda as versões vigentes no momento (RN07)', () => {
    inspecionar(12, true);
    servico.alterarVersao('EQP-001', { firmware: '1.1.0', responsavel: 'Ana', justificativa: 'Nova versão estável' });
    inspecionar(13, true);
    const [primeira, segunda] = servico.listarInspecoes('EQP-001');
    assert.equal(primeira.firmware, '1.0.0');
    assert.equal(segunda.firmware, '1.1.0');
  });
});

describe('RF04 - status do equipamento', () => {
  it('fora da faixa deixa Bloqueado', () => {
    assert.equal(inspecionar(25).equipamento.status, 'Bloqueado');
  });

  it('nova inspeção dentro da faixa sem aprovação não libera', () => {
    inspecionar(25);
    assert.equal(inspecionar(15, false).equipamento.status, 'Bloqueado');
  });

  it('nova inspeção dentro da faixa e aprovada devolve a Apto', () => {
    inspecionar(25);
    inspecionar(15, false);
    assert.equal(inspecionar(15, true).equipamento.status, 'Apto');
  });

  it('um Apto volta a Bloqueado ao medir fora da faixa', () => {
    assert.equal(inspecionar(15, true).equipamento.status, 'Apto');
    assert.equal(inspecionar(9.99, true).equipamento.status, 'Bloqueado');
  });

  it('a inspeção não pode nascer aprovada', () => {
    assert.equal(
      codigoDe(() => servico.registrarInspecao('EQP-001', { medicao: 15, aprovada: true, responsavel: 'Ana' })),
      'APROVACAO_SEPARADA',
    );
  });

  it('corrigir a medição para dentro da faixa, sem aprovar, não libera', () => {
    inspecionar(15, true);
    const { inspecao } = inspecionar(25);
    const r = servico.corrigirInspecao(inspecao.id, { medicao: 15, responsavel: 'Bia', justificativa: 'Erro de digitação' });
    assert.equal(r.equipamento.status, 'Bloqueado');
  });

  it('revogar a aprovação volta a Bloqueado, mesmo com aprovação anterior', () => {
    inspecionar(15, true);
    const { inspecao } = inspecionar(16, true);
    assert.equal(aprovar(inspecao.id, false).equipamento.status, 'Bloqueado');
  });

  it('aprovar uma inspeção que não é a última não libera', () => {
    const antiga = inspecionar(15).inspecao.id;
    inspecionar(16);
    assert.equal(aprovar(antiga).equipamento.status, 'Bloqueado');
  });

  it('alterar a inspeção antiga que sustenta o Apto bloqueia', () => {
    const casos = [{ medicao: 25 }, { aprovada: false }];
    casos.forEach((mudanca, n) => {
      const eq = `EQP-10${n}`;
      servico.cadastrarEquipamento({ id: eq, firmware: '1', software: '1', cadastradoPor: 'Ana' });
      const { inspecao } = inspecionar(15, true, eq);
      assert.equal(inspecionar(16, false, eq).equipamento.status, 'Apto');
      const r = servico.corrigirInspecao(inspecao.id, { ...mudanca, responsavel: 'Bia', justificativa: 'Leitura revista depois' });
      assert.equal(r.equipamento.status, 'Bloqueado');
    });
  });

  it('alterar uma inspeção antiga não bloqueia se há aprovação válida mais nova', () => {
    const antiga = inspecionar(15, true).inspecao.id;
    inspecionar(16, true);
    inspecionar(17);
    const r = servico.corrigirInspecao(antiga, { medicao: 25, responsavel: 'Bia', justificativa: 'Leitura revista depois' });
    assert.equal(r.equipamento.status, 'Apto');
  });

  it('o status não pode ser informado no cadastro nem alterado por fora', () => {
    const eq = servico.cadastrarEquipamento({ id: 'EQP-002', firmware: '1', software: '1', cadastradoPor: 'Ana', status: 'Apto' });
    assert.equal(eq.status, 'Bloqueado');
    const copia = servico.consultarEquipamento('EQP-001');
    copia.status = 'Apto';
    assert.equal(servico.consultarEquipamento('EQP-001').status, 'Bloqueado');
  });
});

describe('RF05 - alteração de versão', () => {
  const alterar = (dados) =>
    servico.alterarVersao('EQP-001', { responsavel: 'Ana', justificativa: 'Atualização planejada', ...dados });

  it('altera e registra o histórico com anterior, novo, responsável, justificativa e data', () => {
    alterar({ firmware: '1.1.0' });
    const [cadastro, h] = servico.historicoDeVersoes('EQP-001');
    assert.equal(cadastro.firmwareAnterior, null);
    assert.equal(h.firmwareAnterior, '1.0.0');
    assert.equal(h.firmwareNovo, '1.1.0');
    assert.equal(h.softwareAnterior, '1.0.0');
    assert.equal(h.softwareNovo, '1.0.0');
    assert.equal(h.responsavel, 'Ana');
    assert.equal(h.justificativa, 'Atualização planejada');
    assert.match(h.dataHora, /^2026-01-01T/);
  });

  it('firmware e software juntos geram um único registro, como no banco', () => {
    alterar({ firmware: '2.0.0', software: '2.0.0' });
    const historico = servico.historicoDeVersoes('EQP-001');
    assert.equal(historico.length, 2); // cadastro + mudança
    assert.equal(historico[1].firmwareNovo, '2.0.0');
    assert.equal(historico[1].softwareNovo, '2.0.0');
  });

  it('rejeita sem responsável', () => {
    assert.equal(
      codigoDe(() => servico.alterarVersao('EQP-001', { firmware: '2', justificativa: 'Justificativa ok' })),
      'RESPONSAVEL_OBRIGATORIO',
    );
  });

  it('rejeita sem justificativa e com justificativa curta', () => {
    assert.equal(codigoDe(() => servico.alterarVersao('EQP-001', { firmware: '2', responsavel: 'Ana' })), 'JUSTIFICATIVA_OBRIGATORIA');
    assert.equal(codigoDe(() => alterar({ firmware: '2', justificativa: 'curta' })), 'JUSTIFICATIVA_CURTA');
  });

  it('rejeita justificativa igual à anterior', () => {
    alterar({ firmware: '1.1.0', justificativa: 'Atualização planejada' });
    assert.equal(
      codigoDe(() => alterar({ firmware: '1.2.0', justificativa: 'Atualização planejada' })),
      'JUSTIFICATIVA_REPETIDA',
    );
    alterar({ firmware: '1.2.0', justificativa: 'Correção de falha crítica' });
    assert.equal(servico.consultarEquipamento('EQP-001').firmware, '1.2.0');
  });

  it('rejeita quando nada muda ou quando a versão fica vazia', () => {
    assert.equal(codigoDe(() => alterar({ firmware: '1.0.0' })), 'SEM_ALTERACAO');
    assert.equal(codigoDe(() => alterar({})), 'SEM_ALTERACAO');
    assert.equal(codigoDe(() => alterar({ firmware: ' ' })), 'VERSAO_OBRIGATORIA');
  });

  it('operação rejeitada não altera nada nem gera histórico', () => {
    codigoDe(() => alterar({ firmware: '9.9.9', justificativa: 'curta' }));
    assert.equal(servico.consultarEquipamento('EQP-001').firmware, '1.0.0');
    assert.equal(servico.historicoDeVersoes('EQP-001').length, 1); // só o cadastro
  });
});

describe('RF05 e RN06 - correção de inspeção', () => {
  let id;
  beforeEach(() => {
    id = inspecionar(25).inspecao.id;
  });
  const corrigir = (dados) =>
    servico.corrigirInspecao(id, { responsavel: 'Bia', justificativa: 'Erro de digitação na medição', ...dados });

  it('corrige a medição, recalcula classificação e status e registra histórico', () => {
    const { inspecao, equipamento } = corrigir({ medicao: 15, aprovada: true });
    assert.equal(inspecao.classificacao, 'Apto');
    assert.equal(equipamento.status, 'Apto');
    const historico = servico.historicoDaInspecao(id);
    assert.equal(historico.length, 1);
    const [h] = historico;
    assert.deepEqual([h.medicaoAnterior, h.medicaoNova, h.aprovadaAnterior, h.aprovadaNova], [25, 15, false, true]);
    assert.ok(historico.every((h) => h.responsavel === 'Bia' && h.justificativa && h.dataHora));
  });

  it('corrigir para fora da faixa bloqueia o equipamento', () => {
    const outro = inspecionar(15, true).inspecao.id;
    assert.equal(servico.consultarEquipamento('EQP-001').status, 'Apto');
    servico.corrigirInspecao(outro, { medicao: 21, responsavel: 'Bia', justificativa: 'Leitura conferida e corrigida' });
    assert.equal(servico.consultarEquipamento('EQP-001').status, 'Bloqueado');
  });

  it('o responsável original e a data da inspeção permanecem', () => {
    corrigir({ observacao: 'Revisada' });
    const insp = servico.consultarInspecao(id);
    assert.equal(insp.responsavel, 'Ana');
    assert.match(insp.dataHora, /^2026-01-01T/);
    assert.equal(insp.observacao, 'Revisada');
  });

  it('não permite alterar equipamento, data, versões, classificação ou id', () => {
    for (const campo of ['equipamentoId', 'dataHora', 'firmware', 'software', 'classificacao', 'id']) {
      assert.equal(codigoDe(() => corrigir({ [campo]: 'x' })), 'CAMPO_FIXO', campo);
    }
    assert.equal(servico.historicoDaInspecao(id).length, 0);
  });

  it('exige responsável e justificativa válidos', () => {
    assert.equal(codigoDe(() => servico.corrigirInspecao(id, { medicao: 15, justificativa: 'Motivo suficiente' })), 'RESPONSAVEL_OBRIGATORIO');
    assert.equal(codigoDe(() => servico.corrigirInspecao(id, { medicao: 15, responsavel: 'Bia' })), 'JUSTIFICATIVA_OBRIGATORIA');
    assert.equal(codigoDe(() => corrigir({ medicao: 15, justificativa: 'curta' })), 'JUSTIFICATIVA_CURTA');
  });

  it('rejeita justificativa igual à anterior da mesma inspeção', () => {
    corrigir({ medicao: 15 });
    assert.equal(codigoDe(() => corrigir({ medicao: 16 })), 'JUSTIFICATIVA_REPETIDA');
  });

  it('rejeita correção sem mudança e medição inválida', () => {
    assert.equal(codigoDe(() => corrigir({ medicao: 25 })), 'SEM_ALTERACAO');
    assert.equal(codigoDe(() => corrigir({ medicao: 'abc' })), 'MEDICAO_INVALIDA');
    assert.equal(codigoDe(() => servico.corrigirInspecao(999, { responsavel: 'Bia' })), 'INSPECAO_NAO_ENCONTRADA');
  });
});

describe('RF06 e RNF04 - histórico preservado e imutável', () => {
  it('recusa exclusões e alterações de histórico', () => {
    assert.equal(codigoDe(() => servico.excluirEquipamento('EQP-001')), 'EXCLUSAO_PROIBIDA');
    assert.equal(codigoDe(() => servico.excluirInspecao(1)), 'EXCLUSAO_PROIBIDA');
    assert.equal(codigoDe(() => servico.excluirHistorico()), 'HISTORICO_IMUTAVEL');
    assert.equal(codigoDe(() => servico.alterarHistorico()), 'HISTORICO_IMUTAVEL');
  });

  it('mexer nas cópias devolvidas não altera o histórico', () => {
    servico.alterarVersao('EQP-001', { firmware: '2', responsavel: 'Ana', justificativa: 'Atualização planejada' });
    const copia = servico.historicoDeVersoes('EQP-001');
    copia[1].firmwareNovo = 'adulterado';
    copia.pop();
    const original = servico.historicoDeVersoes('EQP-001');
    assert.equal(original.length, 2);
    assert.equal(original[1].firmwareNovo, '2');
  });

  it('a linha do tempo reconstrói a liberação, com as versões em cada passo', () => {
    inspecionar(25, false); // Bloqueado, fw 1.0.0
    servico.alterarVersao('EQP-001', { firmware: '1.1.0', responsavel: 'Ana', justificativa: 'Correção do limite' });
    const { inspecao } = inspecionar(15, true); // Apto, fw 1.1.0
    servico.corrigirInspecao(inspecao.id, { observacao: 'Conferida', responsavel: 'Bia', justificativa: 'Registro da conferência' });

    const tipos = servico.linhaDoTempo('EQP-001').map((e) => e.tipo);
    assert.deepEqual(tipos, ['cadastro', 'inspecao', 'versao', 'inspecao', 'correcao', 'correcao']);

    const inspecoes = servico.linhaDoTempo('EQP-001').filter((e) => e.tipo === 'inspecao');
    assert.deepEqual(inspecoes.map((e) => [e.firmware, e.classificacao]), [
      ['1.0.0', 'Bloqueado'],
      ['1.1.0', 'Apto'],
    ]);
  });

  // campos que o frontend usa
  it('a linha do tempo traz os campos que o frontend mostra', () => {
    inspecionar(15, true);
    servico.alterarVersao('EQP-001', { firmware: '2', responsavel: 'Ana', justificativa: 'Atualização planejada' });
    const campos = {
      cadastro: ['id', 'firmwareNovo', 'softwareNovo', 'responsavel'],
      inspecao: ['id', 'medicao', 'classificacao', 'responsavel'],
      versao: ['id', 'firmwareAnterior', 'firmwareNovo', 'softwareAnterior', 'softwareNovo', 'justificativa'],
      correcao: ['id', 'inspecaoId', 'medicaoAnterior', 'medicaoNova', 'aprovadaAnterior', 'aprovadaNova', 'justificativa'],
    };
    const eventos = servico.linhaDoTempo('EQP-001');
    for (const [tipo, nomes] of Object.entries(campos)) {
      const evento = eventos.find((e) => e.tipo === tipo);
      for (const nome of [...nomes, 'dataHora']) assert.notEqual(evento[nome], undefined, `${tipo}.${nome}`);
    }
  });

  it('a linha do tempo está em ordem cronológica', () => {
    inspecionar(12, true);
    servico.alterarVersao('EQP-001', { software: '2', responsavel: 'Ana', justificativa: 'Atualização planejada' });
    inspecionar(13, true);
    const datas = servico.linhaDoTempo('EQP-001').map((e) => e.dataHora);
    assert.deepEqual(datas, [...datas].sort());
  });
});

describe('dados de demonstração', () => {
  it('carregam sem erros e mostram os cenários esperados', () => {
    const demo = criarServico();
    popularDemonstracao(demo);
    const porId = Object.fromEntries(demo.listarEquipamentos().map((e) => [e.id, e]));
    assert.equal(Object.keys(porId).length, 5);
    assert.equal(porId['EQP-001'].status, 'Apto');
    assert.equal(porId['EQP-002'].status, 'Apto');
    assert.equal(porId['EQP-003'].status, 'Bloqueado');
    assert.equal(porId['EQP-004'].status, 'Apto');
    assert.equal(porId['EQP-005'].software, '3.0.1');
    assert.equal(demo.historicoDeVersoes('EQP-003').length, 2); // cadastro + mudança
  });
});
