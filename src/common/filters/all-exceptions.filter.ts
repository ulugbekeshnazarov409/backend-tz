import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { redact } from '../redaction';

interface ErrorBody {
  statusCode: number;
  error: string;
  message: string | string[];
  requestId: string;
  timestamp: string;
}

/**
 * Single place that turns any thrown error into a safe JSON response and a
 * redacted log line. Unexpected errors never expose internals (stack, driver
 * messages) to the client.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Http');

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();
    const requestId = (request.headers['x-request-id'] as string) ?? 'n/a';

    const isHttp = exception instanceof HttpException;
    const status = isHttp
      ? exception.getStatus()
      : HttpStatus.INTERNAL_SERVER_ERROR;

    let message: string | string[] = 'Internal server error';
    let error = 'InternalServerError';
    if (isHttp) {
      const res = exception.getResponse();
      if (typeof res === 'string') {
        message = res;
      } else {
        const r = res as { message?: string | string[]; error?: string };
        message = r.message ?? exception.message;
        error = r.error ?? exception.name;
      }
    }

    const body: ErrorBody = {
      statusCode: status,
      error,
      message,
      requestId,
      timestamp: new Date().toISOString(),
    };

    if (status >= 500) {
      // Log full (redacted) context for server errors only.
      this.logger.error(
        JSON.stringify({
          requestId,
          method: request.method,
          path: request.url,
          body: redact(request.body),
          err:
            exception instanceof Error ? exception.message : String(exception),
        }),
      );
    } else {
      this.logger.warn(
        JSON.stringify({
          requestId,
          method: request.method,
          path: request.url,
          status,
        }),
      );
    }

    response.status(status).json(body);
  }
}
