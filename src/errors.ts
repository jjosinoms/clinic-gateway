export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

export const badRequest = (message = "Requisição inválida") =>
  new HttpError(400, "bad_request", message);
export const unauthorized = (message = "Não autenticado") =>
  new HttpError(401, "unauthorized", message);
export const forbidden = (message = "Sem permissão para esta ação") =>
  new HttpError(403, "forbidden", message);
export const notFound = (message = "Recurso não encontrado") =>
  new HttpError(404, "not_found", message);
export const conflict = (message = "Conflito de dados") =>
  new HttpError(409, "conflict", message);
