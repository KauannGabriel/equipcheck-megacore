// Testa o serviço MySQL com um pool falso
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { criarServicoMysql } from '../src/servico-mysql.js';

// devolve as respostas em ordem e guarda as consultas
function poolFalso(...respostas) {
  const chamadas = [];
  return {
    chamadas,
    query: async (sql, params) => {
      chamadas.push({ sql, params });
      return [respostas.shift() ?? []];
    },
  };
}

const equip = { id_equipamento: 'EQP-001', versao_firmware: 'FW 1', versao_software: 'SW 1', justificativa_alteracao: 'Troca anterior' };
const insp = { id_inspecao: 7, id_equipamento: 'EQP-001', medicao: '15.00', aprovada: 0, observacao: null, justificativa_alteracao: null };

test('alterar versão grava só a coluna que mudou, com responsável e justificativa', async () => {
  const pool = poolFalso([equip], [], [{ ...equip, versao_firmware: 'FW 2' }], []);
  await criarServicoMysql(pool).alterarVersao('EQP-001', {
    firmware: 'FW 2', responsavel: 'Ana', justificativa: 'Correção de falha de comunicação',
  });
  const update = pool.chamadas.find((c) => c.sql.startsWith('UPDATE equipamento'));
  assert.doesNotMatch(update.sql, /versao_software/);
  assert.deepEqual(update.params, ['FW 2', 'Ana', 'Correção de falha de comunicação', 'EQP-001']);
});

test('justificativa igual à anterior é recusada antes de chegar no banco', async () => {
  const pool = poolFalso([equip]);
  await assert.rejects(
    criarServicoMysql(pool).alterarVersao('EQP-001', { firmware: 'FW 2', responsavel: 'Ana', justificativa: 'troca anterior' }),
    { codigo: 'JUSTIFICATIVA_REPETIDA' },
  );
  assert.equal(pool.chamadas.length, 1);
});

test('aprovar usa UPDATE (o trigger não aceita inspeção que já nasce aprovada)', async () => {
  const pool = poolFalso([insp], [], [{ ...insp, aprovada: 1 }], [{ ...equip, status: 'Apto' }], []);
  const r = await criarServicoMysql(pool).corrigirInspecao(7, {
    aprovada: true, responsavel: 'Rita', justificativa: 'Medição conferida pela qualidade',
  });
  const update = pool.chamadas.find((c) => c.sql.startsWith('UPDATE inspecao'));
  // só a aprovação pode ir no UPDATE
  assert.doesNotMatch(update.sql, /medicao|observacao/);
  assert.deepEqual(update.params, [1, 'Rita', 'Medição conferida pela qualidade', 7]);
  assert.equal(r.inspecao.aprovada, true);
});

test('inspeção já aprovada no cadastro é recusada', async () => {
  const pool = poolFalso([equip]);
  await assert.rejects(
    criarServicoMysql(pool).registrarInspecao('EQP-001', { medicao: 15, aprovada: true, responsavel: 'Ana' }),
    { codigo: 'APROVACAO_SEPARADA' },
  );
});

test('listar equipamentos faz 2 consultas, não uma por equipamento', async () => {
  const equips = ['EQP-001', 'EQP-002', 'EQP-003'].map((id) => ({ ...equip, id_equipamento: id }));
  const pool = poolFalso(equips, [{ ...insp, id_equipamento: 'EQP-002', total: 4 }]);
  const lista = await criarServicoMysql(pool).listarEquipamentos();
  assert.equal(pool.chamadas.length, 2);
  assert.deepEqual(lista.map((e) => e.totalInspecoes), [0, 4, 0]);
  assert.equal(lista[1].ultimaInspecao.medicao, 15);
});
