import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';

export class RouteError extends Error {
  readonly statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

export class ValidationError extends RouteError {
  constructor(message: string) { super(400, message); }
}

export class NotFoundError extends RouteError {
  constructor(message: string) { super(404, message); }
}

export class ConflictError extends RouteError {
  constructor(message: string) { super(409, message); }
}

export class ProviderError extends RouteError {
  constructor(message: string) { super(502, message); }
}

export function sendRouteError(error: FastifyError, request: FastifyRequest, reply: FastifyReply) {
  if (error instanceof RouteError) {
    return reply.code(error.statusCode).send({ message: error.message });
  }
  if ((error.statusCode ?? 500) >= 500) request.log.error(error);
  return reply.send(error);
}
