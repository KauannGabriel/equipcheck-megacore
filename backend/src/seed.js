// Dados de exemplo para rodar sem banco

export function popularDemonstracao(servico) {
  // a aprovação é uma etapa separada
  const inspecionarEAprovar = (id, dados) => {
    const { inspecao } = servico.registrarInspecao(id, dados);
    servico.corrigirInspecao(inspecao.id, {
      aprovada: true,
      responsavel: 'Thays Durães',
      justificativa: 'Medição conferida e aprovada pela qualidade.',
    });
    return inspecao;
  };

  servico.cadastrarEquipamento({ id: 'EQP-001', firmware: '1.0.0', software: '1.0.0', cadastradoPor: 'Kauan Gabriel' });
  servico.cadastrarEquipamento({ id: 'EQP-002', firmware: '1.2.0', software: '1.1.0', cadastradoPor: 'Kauan Gabriel' });
  servico.cadastrarEquipamento({ id: 'EQP-003', firmware: '2.0.1', software: '1.4.2', cadastradoPor: 'Kauan Gabriel' });
  servico.cadastrarEquipamento({ id: 'EQP-004', firmware: '1.0.0', software: '2.0.0', cadastradoPor: 'Kauan Gabriel' });
  servico.cadastrarEquipamento({ id: 'EQP-005', firmware: '3.1.0', software: '3.0.0', cadastradoPor: 'Kauan Gabriel' });

  // EQP-001: aprovado
  inspecionarEAprovar('EQP-001', { medicao: 15.2, responsavel: 'Rafaela Oliveira' });

  // EQP-002: bloqueia e só volta com aprovação
  servico.registrarInspecao('EQP-002', { medicao: 22.4, responsavel: 'Eric Braga', observacao: 'Acima do limite.' });
  servico.registrarInspecao('EQP-002', { medicao: 14.8, responsavel: 'Eric Braga' });
  inspecionarEAprovar('EQP-002', { medicao: 15, responsavel: 'Thays Durães' });

  // EQP-003: logo abaixo do limite, depois troca o firmware
  servico.registrarInspecao('EQP-003', { medicao: 9.99, responsavel: 'Lucas' });
  servico.alterarVersao('EQP-003', {
    firmware: '2.1.0',
    responsavel: 'Kauan Gabriel',
    justificativa: 'Atualização para corrigir a leitura no limite inferior.',
  });

  // EQP-004: os dois extremos da faixa
  inspecionarEAprovar('EQP-004', { medicao: 10, responsavel: 'Rafaela Oliveira' });
  const inspecao = inspecionarEAprovar('EQP-004', { medicao: 20, responsavel: 'Rafaela Oliveira' });
  servico.corrigirInspecao(inspecao.id, {
    observacao: 'Medição no limite superior, conferida duas vezes.',
    responsavel: 'Thays Durães',
    justificativa: 'Registrar a conferência feita pela qualidade.',
  });

  // EQP-005: aprovado, depois troca o software
  inspecionarEAprovar('EQP-005', { medicao: 12.5, responsavel: 'Eric Braga' });
  servico.alterarVersao('EQP-005', {
    software: '3.0.1',
    responsavel: 'Kauan Gabriel',
    justificativa: 'Correção de falha na tela de configuração.',
  });
}
