import { criarServidor } from './api.js';
import { criarPool } from './db.js';
import { popularDemonstracao } from './seed.js';
import { criarServicoMysql } from './servico-mysql.js';
import { criarServico } from './servico.js';

const porta = Number(process.env.PORT) || 3333;

let servico;
if (process.env.USE_MYSQL === '1') {
  const pool = criarPool();
  servico = criarServicoMysql(pool);
} else {
  servico = criarServico();
  if (process.env.SEED !== '0') popularDemonstracao(servico);
}

criarServidor(servico).listen(porta, () => {
  console.log(`EquipCheck Mini API em http://localhost:${porta}/api/equipamentos`);
});