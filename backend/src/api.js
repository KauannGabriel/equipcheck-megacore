// API feita só com o http do Node

import http from 'node:http';
import { ErroDeRegra, erroValidacao } from './erros.js';

const LIMITE_CORPO = 100 * 1024;

function lerCorpo(req) {
  // só aceita JSON, assim outro site não consegue gravar aqui
  if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) {
    throw new ErroDeRegra('TIPO_NAO_SUPORTADO', 'Envie o corpo com Content-Type: application/json.', 415);
  }
  return new Promise((resolve, reject) => {
    const partes = [];
    let tamanho = 0;
    req.on('data', (parte) => {
      tamanho += parte.length;
      if (tamanho > LIMITE_CORPO) {
        partes.length = 0; // lê até o fim sem guardar, senão o cliente não recebe o 413
        return;
      }
      partes.push(parte);
    });
    req.on('end', () => {
      if (tamanho > LIMITE_CORPO) {
        return reject(new ErroDeRegra('CORPO_GRANDE', 'Corpo da requisição grande demais.', 413));
      }
      const texto = Buffer.concat(partes).toString('utf8').trim();
      if (!texto) return resolve({});
      try {
        const corpo = JSON.parse(texto);
        if (corpo === null || typeof corpo !== 'object' || Array.isArray(corpo)) {
          throw new Error('não é objeto');
        }
        resolve(corpo);
      } catch {
        reject(erroValidacao('JSON_INVALIDO', 'O corpo da requisição deve ser um objeto JSON válido.'));
      }
    });
    req.on('error', reject);
  });
}

// URL inválida é erro 400, não 500
function tentarUrl(fn) {
  try {
    return fn();
  } catch {
    throw erroValidacao('URL_INVALIDA', 'URL inválida.');
  }
}

function enviar(res, status, dados) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(dados));
}

export function criarServidor(servico) {
  // [método, caminho, função]
  const rotas = [
    ['GET', /^\/api\/equipamentos$/, () => ({ status: 200, dados: servico.listarEquipamentos() })],
    ['POST', /^\/api\/equipamentos$/, (_p, corpo) => ({ status: 201, dados: servico.cadastrarEquipamento(corpo) })],
    ['GET', /^\/api\/equipamentos\/([^/]+)$/, ([id]) => ({ status: 200, dados: servico.consultarEquipamento(id) })],
    ['DELETE', /^\/api\/equipamentos\/([^/]+)$/, ([id]) => ({ status: 200, dados: servico.excluirEquipamento(id) })],
    [
      'PATCH',
      /^\/api\/equipamentos\/([^/]+)\/versoes$/,
      ([id], corpo) => ({ status: 200, dados: servico.alterarVersao(id, corpo) }),
    ],
    ['GET', /^\/api\/equipamentos\/([^/]+)\/inspecoes$/, ([id]) => ({ status: 200, dados: servico.listarInspecoes(id) })],
    [
      'POST',
      /^\/api\/equipamentos\/([^/]+)\/inspecoes$/,
      ([id], corpo) => ({ status: 201, dados: servico.registrarInspecao(id, corpo) }),
    ],
    ['GET', /^\/api\/equipamentos\/([^/]+)\/historico$/, ([id]) => ({ status: 200, dados: servico.historicoDeVersoes(id) })],
    ['DELETE', /^\/api\/equipamentos\/([^/]+)\/historico$/, () => ({ status: 200, dados: servico.excluirHistorico() })],
    [
      'PUT',
      /^\/api\/equipamentos\/([^/]+)\/historico$/,
      () => ({ status: 200, dados: servico.alterarHistorico() }),
    ],
    ['GET', /^\/api\/equipamentos\/([^/]+)\/linha-do-tempo$/, ([id]) => ({ status: 200, dados: servico.linhaDoTempo(id) })],
    ['GET', /^\/api\/inspecoes\/([^/]+)$/, ([id]) => ({ status: 200, dados: servico.consultarInspecao(id) })],
    ['PATCH', /^\/api\/inspecoes\/([^/]+)$/, ([id], corpo) => ({ status: 200, dados: servico.corrigirInspecao(id, corpo) })],
    ['DELETE', /^\/api\/inspecoes\/([^/]+)$/, ([id]) => ({ status: 200, dados: servico.excluirInspecao(id) })],
    ['GET', /^\/api\/inspecoes\/([^/]+)\/historico$/, ([id]) => ({ status: 200, dados: servico.historicoDaInspecao(id) })],
    ['DELETE', /^\/api\/inspecoes\/([^/]+)\/historico$/, () => ({ status: 200, dados: servico.excluirHistorico() })],
    ['PUT', /^\/api\/inspecoes\/([^/]+)\/historico$/, () => ({ status: 200, dados: servico.alterarHistorico() })],
  ];

  return http.createServer(async (req, res) => {
    try {
      const { pathname } = tentarUrl(() => new URL(req.url, 'http://localhost'));
      const caminho = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
      const candidatas = rotas.filter(([, expressao]) => expressao.test(caminho));
      if (candidatas.length === 0) {
        return enviar(res, 404, { erro: { codigo: 'ROTA_NAO_ENCONTRADA', mensagem: 'Rota não encontrada.' } });
      }
      const rota = candidatas.find(([metodo]) => metodo === req.method);
      if (!rota) {
        return enviar(res, 405, { erro: { codigo: 'METODO_NAO_PERMITIDO', mensagem: 'Método não permitido.' } });
      }

      const [, expressao, tratar] = rota;
      const parametros = tentarUrl(() => caminho.match(expressao).slice(1).map(decodeURIComponent));
      const corpo = req.method === 'POST' || req.method === 'PATCH' ? await lerCorpo(req) : {};
      const { status, dados } = await tratar(parametros, corpo);
      const dadosResolvidos = await dados;
      return enviar(res, status, dadosResolvidos);
    } catch (erro) {
      if (erro instanceof ErroDeRegra) {
        return enviar(res, erro.status, { erro: { codigo: erro.codigo, mensagem: erro.message } });
      }
      // erro vindo de trigger ou CHECK do banco
      if (erro.sqlState === '45000' || erro.errno === 3819) {
        return enviar(res, 400, { erro: { codigo: 'REGRA_DO_BANCO', mensagem: erro.sqlMessage } });
      }
      console.error(erro);
      return enviar(res, 500, { erro: { codigo: 'ERRO_INTERNO', mensagem: 'Erro interno do servidor.' } });
    }
  });
}
