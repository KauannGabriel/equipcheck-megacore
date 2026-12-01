// Erros de regra, com código e status HTTP

export class ErroDeRegra extends Error {
  constructor(codigo, mensagem, status = 400) {
    super(mensagem);
    this.name = 'ErroDeRegra';
    this.codigo = codigo;
    this.status = status;
  }
}

export const erroValidacao = (codigo, mensagem) => new ErroDeRegra(codigo, mensagem, 400);
export const proibido = (codigo, mensagem) => new ErroDeRegra(codigo, mensagem, 403);
export const naoEncontrado = (codigo, mensagem) => new ErroDeRegra(codigo, mensagem, 404);
export const conflito = (codigo, mensagem) => new ErroDeRegra(codigo, mensagem, 409);
