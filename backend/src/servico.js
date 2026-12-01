// Serviço em memória, para testar sem banco
// Segue as regras dos triggers e devolve o mesmo formato do MySQL

import { conflito, naoEncontrado, proibido } from './erros.js';
import {
  STATUS,
  STATUS_INICIAL,
  classificar,
  proximoStatus,
  validarCadastro,
  validarCorrecao,
  validarInspecao,
  validarMudancaDeVersao,
} from './regras.js';

const clonar = (valor) => structuredClone(valor);

export function criarServico({ agora = () => new Date() } = {}) {
  const equipamentos = new Map();
  const inspecoes = [];
  const versoes = []; // a primeira de cada equipamento é o cadastro
  const correcoes = [];
  const eventos = []; // usado na linha do tempo

  const carimbo = () => agora().toISOString();

  function guardar(lista, tipo, equipamentoId, dados) {
    const registro = { id: lista.length + 1, ...dados };
    lista.push(registro);
    eventos.push({ tipo, equipamentoId, registro });
    return registro;
  }

  function obterEquipamento(id) {
    const equipamento = equipamentos.get(typeof id === 'string' ? id.trim() : id);
    if (!equipamento) {
      throw naoEncontrado('EQUIPAMENTO_NAO_ENCONTRADO', `Equipamento ${id} não encontrado.`);
    }
    return equipamento;
  }

  function obterInspecao(id) {
    const inspecao = inspecoes.find((i) => i.id === Number(id));
    if (!inspecao) {
      throw naoEncontrado('INSPECAO_NAO_ENCONTRADA', `Inspeção ${id} não encontrada.`);
    }
    return inspecao;
  }

  const inspecoesDe = (equipamentoId) => inspecoes.filter((i) => i.equipamentoId === equipamentoId);
  const versoesDe = (equipamentoId) => versoes.filter((h) => h.equipamentoId === equipamentoId);
  const correcoesDe = (inspecaoId) => correcoes.filter((h) => h.inspecaoId === inspecaoId);

  function apresentarEquipamento(equipamento) {
    const lista = inspecoesDe(equipamento.id);
    return clonar({ ...equipamento, totalInspecoes: lista.length, ultimaInspecao: lista.at(-1) ?? null });
  }

  // RF01
  function cadastrarEquipamento(dados) {
    const { id, firmware, software, cadastradoPor } = validarCadastro(dados);
    if (equipamentos.has(id)) {
      throw conflito('ID_DUPLICADO', `Já existe um equipamento com o identificador ${id}.`);
    }
    const criadoEm = carimbo();
    const equipamento = { id, firmware, software, status: STATUS_INICIAL, cadastradoPor, criadoEm };
    equipamentos.set(id, equipamento);
    guardar(versoes, 'cadastro', id, {
      equipamentoId: id,
      firmwareAnterior: null,
      firmwareNovo: firmware,
      softwareAnterior: null,
      softwareNovo: software,
      responsavel: cadastradoPor,
      justificativa: 'Cadastro inicial do equipamento',
      dataHora: criadoEm,
    });
    return apresentarEquipamento(equipamento);
  }

  // RF02 a RF04
  function registrarInspecao(equipamentoId, dados) {
    const equipamento = obterEquipamento(equipamentoId);
    const { medicao, responsavel, observacao } = validarInspecao(dados);
    const inspecao = guardar(inspecoes, 'inspecao', equipamento.id, {
      equipamentoId: equipamento.id,
      medicao,
      classificacao: classificar(medicao),
      aprovada: false,
      observacao,
      responsavel,
      dataHora: carimbo(),
      // RN07: versões da época
      firmware: equipamento.firmware,
      software: equipamento.software,
    });
    equipamento.status = proximoStatus(equipamento.status, inspecao);
    return { inspecao: clonar(inspecao), equipamento: apresentarEquipamento(equipamento) };
  }

  // RF05 e RF06
  function alterarVersao(equipamentoId, dados) {
    const equipamento = obterEquipamento(equipamentoId);
    // ignora o cadastro
    const anterior = versoesDe(equipamento.id).slice(1).at(-1)?.justificativa;
    const { responsavel, justificativa, mudancas } = validarMudancaDeVersao(equipamento, anterior, dados);

    const antes = { ...equipamento };
    Object.assign(equipamento, mudancas);
    guardar(versoes, 'versao', equipamento.id, {
      equipamentoId: equipamento.id,
      firmwareAnterior: antes.firmware,
      firmwareNovo: equipamento.firmware,
      softwareAnterior: antes.software,
      softwareNovo: equipamento.software,
      responsavel,
      justificativa,
      dataHora: carimbo(),
    });
    return apresentarEquipamento(equipamento);
  }

  // RF04 a RF06: corrige ou aprova
  function corrigirInspecao(inspecaoId, dados) {
    const inspecao = obterInspecao(inspecaoId);
    const anterior = correcoesDe(inspecao.id).at(-1)?.justificativa;
    const { responsavel, justificativa, mudancas } = validarCorrecao(inspecao, anterior, dados);

    const antes = { ...inspecao };
    Object.assign(inspecao, mudancas);
    inspecao.classificacao = classificar(inspecao.medicao);
    guardar(correcoes, 'correcao', inspecao.equipamentoId, {
      inspecaoId: inspecao.id,
      medicaoAnterior: antes.medicao,
      medicaoNova: inspecao.medicao,
      aprovadaAnterior: antes.aprovada,
      aprovadaNova: inspecao.aprovada,
      observacaoNova: inspecao.observacao,
      responsavel,
      justificativa,
      dataHora: carimbo(),
    });

    // só a última inspeção libera; uma antiga pode bloquear,
    // se não tiver outra mais nova aprovada
    const equipamento = obterEquipamento(inspecao.equipamentoId);
    const maisNovas = inspecoesDe(equipamento.id).filter((i) => i.id > inspecao.id);
    const novoStatus = proximoStatus(equipamento.status, inspecao, antes.aprovada);
    const sustentado = maisNovas.some((i) => i.aprovada && i.classificacao === STATUS.APTO);
    if (novoStatus === STATUS.BLOQUEADO ? !sustentado : maisNovas.length === 0) {
      equipamento.status = novoStatus;
    }
    return { inspecao: clonar(inspecao), equipamento: apresentarEquipamento(equipamento) };
  }

  // consultas

  const listarEquipamentos = () =>
    [...equipamentos.values()].sort((a, b) => a.id.localeCompare(b.id)).map(apresentarEquipamento);
  const consultarEquipamento = (id) => apresentarEquipamento(obterEquipamento(id));
  const listarInspecoes = (equipamentoId) => clonar(inspecoesDe(obterEquipamento(equipamentoId).id));
  const consultarInspecao = (id) => clonar(obterInspecao(id));
  const historicoDeVersoes = (equipamentoId) => clonar(versoesDe(obterEquipamento(equipamentoId).id));
  const historicoDaInspecao = (inspecaoId) => clonar(correcoesDe(obterInspecao(inspecaoId).id));

  // RF06
  function linhaDoTempo(equipamentoId) {
    const { id } = obterEquipamento(equipamentoId);
    return clonar(eventos.filter((e) => e.equipamentoId === id).map(({ tipo, registro }) => ({ ...registro, tipo })));
  }

  // RN05: nada pode ser excluído
  const recusar = (codigo, mensagem) => () => {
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
