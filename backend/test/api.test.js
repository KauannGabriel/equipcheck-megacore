import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { criarServidor } from '../src/api.js';
import { criarServico } from '../src/servico.js';

let servidor;
let base;

before(async () => {
  servidor = criarServidor(criarServico());
  await new Promise((resolve) => servidor.listen(0, resolve));
  base = `http://127.0.0.1:${servidor.address().port}`;
});

after(() => new Promise((resolve) => servidor.close(resolve)));

async function chamar(metodo, caminho, corpo) {
  const resposta = await fetch(base + caminho, {
    method: metodo,
    headers: { 'Content-Type': 'application/json' },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  });
  const texto = await resposta.text();
  return { status: resposta.status, dados: texto ? JSON.parse(texto) : undefined };
}

describe('API EquipCheck Mini', () => {
  it('fluxo completo: cadastro, bloqueio, tentativa sem aprovação, liberação', async () => {
    let r = await chamar('POST', '/api/equipamentos', {
      id: 'EQP-001', firmware: '1.0.0', software: '1.0.0', cadastradoPor: 'Ana',
    });
    assert.equal(r.status, 201);
    assert.equal(r.dados.status, 'Bloqueado');

    r = await chamar('POST', '/api/equipamentos/EQP-001/inspecoes', { medicao: 25, responsavel: 'Ana' });
    assert.equal(r.status, 201);
    assert.equal(r.dados.inspecao.classificacao, 'Bloqueado');

    r = await chamar('POST', '/api/equipamentos/EQP-001/inspecoes', { medicao: 15, responsavel: 'Ana' });
    assert.equal(r.dados.equipamento.status, 'Bloqueado');

    r = await chamar('PATCH', `/api/inspecoes/${r.dados.inspecao.id}`, {
      aprovada: true, responsavel: 'Rita', justificativa: 'Medição conferida pela qualidade',
    });
    assert.equal(r.status, 200);
    assert.equal(r.dados.equipamento.status, 'Apto');

    r = await chamar('GET', '/api/equipamentos');
    assert.equal(r.status, 200);
    assert.equal(r.dados[0].status, 'Apto');
  });

  it('ID duplicado devolve 409 e ID inválido 400, com mensagem clara', async () => {
    let r = await chamar('POST', '/api/equipamentos', { id: 'EQP-001', firmware: '1', software: '1', cadastradoPor: 'Ana' });
    assert.equal(r.status, 409);
    assert.equal(r.dados.erro.codigo, 'ID_DUPLICADO');
    assert.ok(r.dados.erro.mensagem.length > 10);

    r = await chamar('POST', '/api/equipamentos', { id: 'abc', firmware: '1', software: '1' });
    assert.equal(r.status, 400);
    assert.equal(r.dados.erro.codigo, 'ID_INVALIDO');
  });

  it('altera versão exigindo responsável e justificativa', async () => {
    let r = await chamar('PATCH', '/api/equipamentos/EQP-001/versoes', { firmware: '1.1.0' });
    assert.equal(r.status, 400);

    r = await chamar('PATCH', '/api/equipamentos/EQP-001/versoes', {
      firmware: '1.1.0',
      responsavel: 'Ana',
      justificativa: 'Atualização planejada',
    });
    assert.equal(r.status, 200);
    assert.equal(r.dados.firmware, '1.1.0');

    r = await chamar('GET', '/api/equipamentos/EQP-001/historico');
    assert.equal(r.dados.length, 2); // cadastro + mudança
    assert.equal(r.dados[1].firmwareAnterior, '1.0.0');
  });

  it('corrige inspeção e recusa campos fixos', async () => {
    let r = await chamar('PATCH', '/api/inspecoes/1', {
      medicao: 12,
      responsavel: 'Bia',
      justificativa: 'Leitura conferida novamente',
    });
    assert.equal(r.status, 200);
    assert.equal(r.dados.inspecao.classificacao, 'Apto');

    r = await chamar('PATCH', '/api/inspecoes/1', {
      dataHora: '2020-01-01',
      responsavel: 'Bia',
      justificativa: 'Tentativa de mudar a data',
    });
    assert.equal(r.status, 403);
    assert.equal(r.dados.erro.codigo, 'CAMPO_FIXO');

    r = await chamar('GET', '/api/inspecoes/1/historico');
    assert.equal(r.dados.length, 1);
  });

  it('exclusões e alterações de histórico retornam 403', async () => {
    for (const [metodo, caminho] of [
      ['DELETE', '/api/equipamentos/EQP-001'],
      ['DELETE', '/api/inspecoes/1'],
      ['DELETE', '/api/equipamentos/EQP-001/historico'],
      ['DELETE', '/api/inspecoes/1/historico'],
      ['PUT', '/api/equipamentos/EQP-001/historico'],
    ]) {
      const r = await chamar(metodo, caminho);
      assert.equal(r.status, 403, `${metodo} ${caminho}`);
    }
    const r = await chamar('GET', '/api/equipamentos/EQP-001');
    assert.equal(r.status, 200);
  });

  it('linha do tempo reconstrói o histórico', async () => {
    const r = await chamar('GET', '/api/equipamentos/EQP-001/linha-do-tempo');
    assert.equal(r.status, 200);
    assert.equal(r.dados[0].tipo, 'cadastro');
    assert.ok(r.dados.some((e) => e.tipo === 'correcao'));
  });

  it('trata erros comuns: 404, 405, JSON inválido', async () => {
    assert.equal((await chamar('GET', '/api/equipamentos/EQP-999')).status, 404);
    assert.equal((await chamar('GET', '/api/nada')).status, 404);
    assert.equal((await chamar('PUT', '/api/equipamentos')).status, 405);

    const resposta = await fetch(`${base}/api/equipamentos`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{quebrado',
    });
    assert.equal(resposta.status, 400);
  });

  it('URL malformada devolve 400, não 500', async () => {
    assert.equal((await chamar('GET', '/api/equipamentos/%E0%A4%A')).status, 400);
    assert.equal((await chamar('GET', '//')).status, 400);
  });

  it('corpo grande recebe a resposta 413 (a conexão não cai antes)', async () => {
    const r = await chamar('POST', '/api/equipamentos', { id: 'x'.repeat(1_000_000) });
    assert.equal(r.status, 413);
    assert.equal(r.dados.erro.codigo, 'CORPO_GRANDE');
  });

  it('outros sites não conseguem gravar: sem CORS e só aceita JSON', async () => {
    const resposta = await fetch(`${base}/api/equipamentos`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify({ id: 'EQP-777', firmware: '1', software: '1', cadastradoPor: 'Ana' }),
    });
    assert.equal(resposta.status, 415);
    assert.equal(resposta.headers.get('access-control-allow-origin'), null);
  });
});
