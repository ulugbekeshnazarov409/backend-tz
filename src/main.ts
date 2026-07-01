import 'reflect-metadata';
import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { Logger, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { NextFunction, Request, Response } from 'express';
import { AppModule } from './app.module';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, {
    // Terse, structured logs; noisy levels off in prod would be a config knob.
    logger: ['error', 'warn', 'log'],
  });

  // Correlation id: reuse an inbound X-Request-Id or mint one, echo it back.
  // The exception filter logs this id, giving every request an end-to-end trace.
  app.use((req: Request, res: Response, next: NextFunction) => {
    const id = (req.headers['x-request-id'] as string) || randomUUID();
    req.headers['x-request-id'] = id;
    res.setHeader('x-request-id', id);
    next();
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      // Reject unknown fields outright — stops secret-bearing extras entering.
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: false },
    }),
  );
  app.useGlobalFilters(new AllExceptionsFilter());

  // Swagger UI at /docs, JSON at /docs-json. The `auth-context` security scheme
  // lets "Authorize" send the base64-JSON X-Auth-Context header on try-it-out.
  const swaggerConfig = new DocumentBuilder()
    .setTitle('approval-service')
    .setDescription(
      'Content approval requests. Send X-Auth-Context (base64 JSON of ' +
        '{ workspaceId, userId, scopes }) via the Authorize button.',
    )
    .setVersion('1.0')
    .addApiKey(
      { type: 'apiKey', in: 'header', name: 'X-Auth-Context' },
      'auth-context',
    )
    .build();
  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('docs', app, document);

  // Close the DB pool and finish in-flight work cleanly on SIGTERM/SIGINT.
  app.enableShutdownHooks();

  const port = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;
  await app.listen(port);
  new Logger('Bootstrap').log(`approval-service listening on :${port}`);
}

void bootstrap();
