// Serviço com MySQL: aqui só valida, os triggers cuidam do status e do histórico

import { conflito, naoEncontrado, proibido } from './erros.js';
import { validarCadastro, validarCorrecao, validarInspecao, validarMudancaDeVersao } from './regras.js';

const paraInspecao = (r) => ({
  id: r.id_inspecao,
  equipamentoId: r.id_equipamento,
  medicao: Number(r.medicao),
  classificacao: r.classificacao,
  aprovada: Boolean(r.aprovada),
  observacao: r.observacao ?? null,
  responsavel: r.responsavel,
  dataHora: r.data_hora,
  firmware: r.versao_firmware,
  software: r.versao_software,
});

const paraVersao = (r) => ({
  id: r.id_historico,
  equipamentoId: r.id_equipamento,
  firmwareAnterior: r.firmware_anterior,
  firmwareNovo: r.firmware_novo,
  softwareAnterior: r.software_anterior,
  softwareNovo: r.software_novo,
  responsavel: r.responsavel,
  justificativa: r.justificativa,
  dataHora: r.data_hora,
});

const paraCorrecao = (r) => ({
  id: r.id_historico,
  inspecaoId: r.id_inspecao,
  medicaoAnterior: Number(r.medicao_anterior),
  medicaoNova: Number(r.medicao_nova),
  aprovadaAnterior: Boolean(r.aprovada_anterior),
  aprovadaNova: Boolean(r.aprovada_nova),
  observacaoNova: r.observacao_nova ?? null,
  responsavel: r.responsavel,
  justificativa: r.justificativa,
  dataHora: r.data_hora,
});

export function criarServicoMysql(pool) {
  const consultar = async (sql, params = []) => (await pool.query(sql, params))[0];

  async function obterEquipamento(id) {
    const [row] = await consultar('SELECT * FROM equipamento WHERE id_equipamento = ?', [
      typeof id === 'string' ? id.trim() : id,
    ]);
    if (!row) throw naoEncontrado('EQUIPAMENTO_NAO_ENCONTRADO', `Equipamento ${id} não encontrado.`);
    return row;
  }

  async function obterInspecao(id) {
    const numero = Number(id);
    const [row] = Number.isInteger(numero)
      ? await consultar('SELECT * FROM inspecao WHERE id_inspecao = ?', [numero])
      : [];
    if (!row) throw naoEncontrado('INSPECAO_NAO_ENCONTRADA', `Inspeção ${id} não encontrada.`);
    return row;
  }

  const inspecoesDe = (idEquipamento) =>
    consultar('SELECT * FROM inspecao WHERE id_equipamento = ? ORDER BY id_inspecao', [idEquipamento]);

  // última inspeção e total (de um ou de todos)
  const ultimasInspecoes = (idEquipamento) =>
    consultar(
      `SELECT i.*, u.total FROM inspecao i JOIN (
         SELECT MAX(id_inspecao) AS id_ultima, COUNT(*) AS total FROM inspecao
         ${idEquipamento ? 'WHERE id_equipamento = ?' : ''} GROUP BY id_equipamento
       ) u ON u.id_ultima = i.id_inspecao`,
      idEquipamento ? [idEquipamento] : [],
    );

  const paraEquipamento = (equip, ultima) => ({
    id: equip.id_equipamento,
    firmware: equip.versao_firmware,
    software: equip.versao_software,
    status: equip.status,
    cadastradoPor: equip.cadastrado_por,
    totalInspecoes: ultima?.total ?? 0,
    ultimaInspecao: ultima ? paraInspecao(ultima) : null,
    criadoEm: equip.cadastrado_em,
  });

  async function consultarEquipamento(id) {
    const equip = await obterEquipamento(id);
    const [ultima] = await ultimasInspecoes(equip.id_equipamento);
    return paraEquipamento(equip, ultima);
  }

  // grava só o que mudou, para não desfazer a alteração de outra pessoa
  function atualizar(tabela, chave, id, { responsavel, justificativa, mudancas }, colunas) {
    const campos = Object.keys(mudancas);
    const sets = [...campos.map((c) => colunas[c]), 'responsavel_alteracao', 'justificativa_alteracao'];
    return consultar(`UPDATE ${tabela} SET ${sets.map((s) => `${s} = ?`).join(', ')} WHERE ${chave} = ?`, [
      ...campos.map((c) => (typeof mudancas[c] === 'boolean' ? Number(mudancas[c]) : mudancas[c])),
      responsavel,
      justificativa,
      id,
    ]);
  }

  // RF01
  async function cadastrarEquipamento(dados) {
    const { id, firmware, software, cadastradoPor } = validarCadastro(dados);
    try {
      await consultar(
        'INSERT INTO equipamento (id_equipamento, versao_firmware, versao_software, cadastrado_por) VALUES (?, ?, ?, ?)',
        [id, firmware, software, cadastradoPor],
      );
    } catch (erro) {
      if (erro.code === 'ER_DUP_ENTRY') {
        throw conflito('ID_DUPLICADO', `Já existe um equipamento com o identificador ${id}.`);
      }
      throw erro;
    }
    return consultarEquipamento(id);
  }

  // RF02 e RF03: o banco classifica e define o status
  async function registrarInspecao(equipamentoId, dados) {
    const { id_equipamento: idEquipamento } = await obterEquipamento(equipamentoId);
    const { medicao, responsavel, observacao } = validarInspecao(dados);
    const { insertId } = await consultar(
      'INSERT INTO inspecao (id_equipamento, medicao, responsavel, observacao) VALUES (?, ?, ?, ?)',
      [idEquipamento, medicao, responsavel, observacao],
    );
    return {
      inspecao: await consultarInspecao(insertId),
      equipamento: await consultarEquipamento(idEquipamento),
    };
  }

  // RF05 e RF06: o trigger grava o histórico
  async function alterarVersao(equipamentoId, dados) {
    const equip = await obterEquipamento(equipamentoId);
    const alteracao = validarMudancaDeVersao(
      { firmware: equip.versao_firmware, software: equip.versao_software },
      // justificativa da última alteração
      equip.justificativa_alteracao,
      dados,
    );
    await atualizar('equipamento', 'id_equipamento', equip.id_equipamento, alteracao, {
      firmware: 'versao_firmware',
      software: 'versao_software',
    });
    return consultarEquipamento(equip.id_equipamento);
  }

  // RF04 a RF06: corrige ou aprova
  async function corrigirInspecao(inspecaoId, dados) {
    const insp = await obterInspecao(inspecaoId);
    const alteracao = validarCorrecao(paraInspecao(insp), insp.justificativa_alteracao, dados);
    await atualizar('inspecao', 'id_inspecao', insp.id_inspecao, alteracao, {
      medicao: 'medicao',
      aprovada: 'aprovada',
      observacao: 'observacao',
    });
    return {
      inspecao: await consultarInspecao(insp.id_inspecao),
      equipamento: await consultarEquipamento(insp.id_equipamento),
    };
  }

  async function listarEquipamentos() {
    const equips = await consultar('SELECT * FROM equipamento ORDER BY id_equipamento');
    const ultimas = new Map((await ultimasInspecoes()).map((u) => [u.id_equipamento, u]));
    return equips.map((e) => paraEquipamento(e, ultimas.get(e.id_equipamento)));
  }

  async function listarInspecoes(equipamentoId) {
    const equip = await obterEquipamento(equipamentoId);
    return (await inspecoesDe(equip.id_equipamento)).map(paraInspecao);
  }

  const consultarInspecao = async (id) => paraInspecao(await obterInspecao(id));

  const versoesDe = (idEquipamento) =>
    consultar('SELECT * FROM historico_equipamento WHERE id_equipamento = ? ORDER BY id_historico', [idEquipamento]);

  const correcoesDe = (idEquipamento) =>
    consultar(
      `SELECT h.* FROM historico_inspecao h JOIN inspecao i ON i.id_inspecao = h.id_inspecao
        WHERE i.id_equipamento = ? ORDER BY h.id_historico`,
      [idEquipamento],
    );

  async function historicoDeVersoes(equipamentoId) {
    const equip = await obterEquipamento(equipamentoId);
    return (await versoesDe(equip.id_equipamento)).map(paraVersao);
  }

  async function historicoDaInspecao(inspecaoId) {
    const insp = await obterInspecao(inspecaoId);
    const rows = await consultar(
      'SELECT * FROM historico_inspecao WHERE id_inspecao = ? ORDER BY id_historico',
      [insp.id_inspecao],
    );
    return rows.map(paraCorrecao);
  }

  // RF06: o cadastro é a linha sem versão anterior
  async function linhaDoTempo(equipamentoId) {
    const { id_equipamento: id } = await obterEquipamento(equipamentoId);
    const [insps, versoes, correcoes] = await Promise.all([inspecoesDe(id), versoesDe(id), correcoesDe(id)]);
    const eventos = [
      ...versoes.map((h) => ({ ...paraVersao(h), tipo: h.firmware_anterior === null ? 'cadastro' : 'versao' })),
      ...insps.map((i) => ({ ...paraInspecao(i), tipo: 'inspecao' })),
      ...correcoes.map((h) => ({ ...paraCorrecao(h), tipo: 'correcao' })),
    ];
    return eventos.sort((a, b) => new Date(a.dataHora) - new Date(b.dataHora));
  }

  // RN05: nada pode ser excluído
  const recusar = (codigo, mensagem) => async () => {
    throw proibido(codigo, mensagem);
  };

  return {
    cadastrarEquipamento,
    registrarInspecao,
    alterarVersao,
    corrigirInspecao,
    listarEquipamentos,
    consultarEquipamento,
    listarInspecoes,
    consultarInspecao,
    historicoDeVersoes,
    historicoDaInspecao,
    linhaDoTempo,
    excluirEquipamento: recusar('EXCLUSAO_PROIBIDA', 'Equipamentos não podem ser excluídos.'),
    excluirInspecao: recusar('EXCLUSAO_PROIBIDA', 'Inspeções não podem ser excluídas.'),
    excluirHistorico: recusar('HISTORICO_IMUTAVEL', 'Registros de histórico não podem ser excluídos.'),
    alterarHistorico: recusar('HISTORICO_IMUTAVEL', 'Registros de histórico não podem ser alterados.'),
  };
}
