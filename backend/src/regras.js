// Regras de negócio (RF01 a RF06), usadas pelos dois serviços

import { erroValidacao, proibido } from './erros.js';

export const FAIXA_MIN = 10; // RF02: os extremos contam
export const FAIXA_MAX = 20;
export const STATUS = Object.freeze({ APTO: 'Apto', BLOQUEADO: 'Bloqueado' });

// todo equipamento começa bloqueado
export const STATUS_INICIAL = STATUS.BLOQUEADO;

export const JUSTIFICATIVA_MIN = 10; // RF05
const VERSAO_MAX = 30; // mesmo tamanho da coluna no banco
const FORMATO_ID = /^EQP-\d{3}$/; // RF01

export function validarIdEquipamento(id) {
  const valor = typeof id === 'string' ? id.trim() : '';
  if (!FORMATO_ID.test(valor)) {
    throw erroValidacao(
      'ID_INVALIDO',
      'O identificador deve seguir o formato EQP-001 (EQP- seguido de 3 dígitos).',
    );
  }
  return valor;
}

export function validarVersao(valor, campo) {
  const texto = typeof valor === 'string' ? valor.trim() : '';
  if (!texto) {
    throw erroValidacao('VERSAO_OBRIGATORIA', `A versão de ${campo} é obrigatória.`);
  }
  if (texto.length > VERSAO_MAX) {
    throw erroValidacao('VERSAO_INVALIDA', `A versão de ${campo} deve ter no máximo ${VERSAO_MAX} caracteres.`);
  }
  return texto;
}

// RF02: aceita número ou texto ("12.5" ou "12,5")
// mais de 2 casas é erro, porque arredondar poderia mudar a classificação
export function normalizarMedicao(valor) {
  let numero;
  if (typeof valor === 'number') {
    numero = valor;
  } else if (typeof valor === 'string') {
    const texto = valor.trim().replace(',', '.');
    if (!/^[-+]?\d+(\.\d+)?$/.test(texto)) {
      throw erroValidacao('MEDICAO_INVALIDA', 'A medição deve ser um número (ex.: 12.5).');
    }
    numero = Number(texto);
  } else {
    throw erroValidacao('MEDICAO_INVALIDA', 'A medição deve ser um número (ex.: 12.5).');
  }
  if (!Number.isFinite(numero)) {
    throw erroValidacao('MEDICAO_INVALIDA', 'A medição deve ser um número finito.');
  }
  if (Math.abs(numero) >= 1_000_000) {
    throw erroValidacao('MEDICAO_INVALIDA', 'A medição excede o limite suportado (até 999999.99).');
  }
  const centesimos = numero * 100;
  if (Math.abs(centesimos - Math.round(centesimos)) > 1e-6) {
    throw erroValidacao('MEDICAO_INVALIDA', 'A medição aceita no máximo 2 casas decimais.');
  }
  return Math.round(centesimos) / 100;
}

// RF03: valor inválido também cai em Bloqueado
export function classificar(medicao) {
  return medicao >= FAIXA_MIN && medicao <= FAIXA_MAX ? STATUS.APTO : STATUS.BLOQUEADO;
}

export function validarResponsavel(valor) {
  const texto = typeof valor === 'string' ? valor.trim() : '';
  if (!texto) {
    throw erroValidacao('RESPONSAVEL_OBRIGATORIO', 'Informe o responsável pela operação.');
  }
  if (texto.length > 100) {
    throw erroValidacao('RESPONSAVEL_INVALIDO', 'O nome do responsável deve ter no máximo 100 caracteres.');
  }
  return texto;
}

const normalizarTexto = (t) => t.trim().toLowerCase();

// RF05: mínimo de 10 caracteres e diferente da anterior
export function validarJustificativa(valor, anterior = null) {
  const texto = typeof valor === 'string' ? valor.trim() : '';
  if (!texto) {
    throw erroValidacao('JUSTIFICATIVA_OBRIGATORIA', 'Informe a justificativa da alteração.');
  }
  if (texto.length < JUSTIFICATIVA_MIN) {
    throw erroValidacao(
      'JUSTIFICATIVA_CURTA',
      `A justificativa deve ter no mínimo ${JUSTIFICATIVA_MIN} caracteres.`,
    );
  }
  if (texto.length > 500) {
    throw erroValidacao('JUSTIFICATIVA_INVALIDA', 'A justificativa deve ter no máximo 500 caracteres.');
  }
  if (anterior && normalizarTexto(anterior) === normalizarTexto(texto)) {
    throw erroValidacao(
      'JUSTIFICATIVA_REPETIDA',
      'A justificativa deve ser diferente da anterior. Descreva o motivo desta alteração.',
    );
  }
  return texto;
}

export function validarAprovada(valor) {
  if (typeof valor !== 'boolean') {
    throw erroValidacao('APROVACAO_INVALIDA', 'A aprovação deve ser verdadeiro ou falso.');
  }
  return valor;
}

export function normalizarObservacao(valor) {
  if (valor === undefined || valor === null) return null;
  if (typeof valor !== 'string') {
    throw erroValidacao('OBSERVACAO_INVALIDA', 'A observação deve ser um texto.');
  }
  const texto = valor.trim();
  if (texto.length > 500) {
    throw erroValidacao('OBSERVACAO_INVALIDA', 'A observação deve ter no máximo 500 caracteres.');
  }
  return texto === '' ? null : texto;
}

// RF03 e RF04: mesma regra dos triggers
// dentro da faixa sem aprovação mantém o status atual
export function proximoStatus(statusAtual, inspecao, aprovadaAntes = false) {
  if (classificar(inspecao.medicao) === STATUS.BLOQUEADO) return STATUS.BLOQUEADO;
  if (inspecao.aprovada) return STATUS.APTO;
  return aprovadaAntes ? STATUS.BLOQUEADO : statusAtual;
}

// validação de cada operação

// RF01
export function validarCadastro({ id, firmware, software, cadastradoPor } = {}) {
  return {
    id: validarIdEquipamento(id),
    firmware: validarVersao(firmware, 'firmware'),
    software: validarVersao(software, 'software'),
    cadastradoPor: validarResponsavel(cadastradoPor),
  };
}

// RF02: a aprovação é feita depois
export function validarInspecao({ medicao, aprovada = false, observacao, responsavel } = {}) {
  const dados = {
    medicao: normalizarMedicao(medicao),
    responsavel: validarResponsavel(responsavel),
    observacao: normalizarObservacao(observacao),
  };
  if (validarAprovada(aprovada)) {
    throw erroValidacao('APROVACAO_SEPARADA', 'Registre a inspeção e aprove depois, informando a justificativa.');
  }
  return dados;
}

const apenasMudancas = (novos, atual) =>
  Object.fromEntries(Object.entries(novos).filter(([campo, valor]) => valor !== atual[campo]));

// RF05: devolve só as versões que mudaram
export function validarMudancaDeVersao(atual, justificativaAnterior, dados = {}) {
  const responsavel = validarResponsavel(dados.responsavel);
  const justificativa = validarJustificativa(dados.justificativa, justificativaAnterior);
  const novos = {};
  if (dados.firmware !== undefined) novos.firmware = validarVersao(dados.firmware, 'firmware');
  if (dados.software !== undefined) novos.software = validarVersao(dados.software, 'software');
  if (Object.keys(novos).length === 0) {
    throw erroValidacao('SEM_ALTERACAO', 'Informe a nova versão de firmware e/ou de software.');
  }
  const mudancas = apenasMudancas(novos, atual);
  if (Object.keys(mudancas).length === 0) {
    throw erroValidacao('SEM_ALTERACAO', 'As versões informadas são iguais às atuais. Nada foi alterado.');
  }
  return { responsavel, justificativa, mudancas };
}

// RN06: campos que não podem mudar
const CAMPOS_FIXOS_INSPECAO = ['id', 'equipamentoId', 'dataHora', 'firmware', 'software', 'classificacao'];

// RF05 e RN06: devolve só o que mudou
export function validarCorrecao(atual, justificativaAnterior, dados = {}) {
  const fixos = CAMPOS_FIXOS_INSPECAO.filter((campo) => campo in dados);
  if (fixos.length > 0) {
    throw proibido(
      'CAMPO_FIXO',
      `Não é permitido alterar ${fixos.join(', ')}. Somente medição, aprovação e observação podem ser corrigidas.`,
    );
  }
  const responsavel = validarResponsavel(dados.responsavel);
  const justificativa = validarJustificativa(dados.justificativa, justificativaAnterior);
  const novos = {};
  if (dados.medicao !== undefined) novos.medicao = normalizarMedicao(dados.medicao);
  if (dados.aprovada !== undefined) novos.aprovada = validarAprovada(dados.aprovada);
  if (dados.observacao !== undefined) novos.observacao = normalizarObservacao(dados.observacao);
  const mudancas = apenasMudancas(novos, atual);
  if (Object.keys(mudancas).length === 0) {
    throw erroValidacao('SEM_ALTERACAO', 'Nenhum dado da inspeção foi alterado.');
  }
  return { responsavel, justificativa, mudancas };
}
