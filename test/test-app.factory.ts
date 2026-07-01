import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ApprovalModule } from '../src/approval/approval.module';
import { AuthModule } from '../src/auth/auth.module';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';

/**
 * Boots the full app against a real Postgres using `synchronize` + `dropSchema`
 * so each e2e run starts from a clean schema — no migration step needed in CI.
 * DB connection comes from TEST_DB_* env (falls back to the compose defaults).
 */
export async function createTestApp(): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({
    imports: [
      TypeOrmModule.forRoot({
        type: 'postgres',
        host: process.env.TEST_DB_HOST ?? process.env.DB_HOST ?? 'localhost',
        port: parseInt(
          process.env.TEST_DB_PORT ?? process.env.DB_PORT ?? '5432',
          10,
        ),
        username:
          process.env.TEST_DB_USERNAME ?? process.env.DB_USERNAME ?? 'approval',
        password:
          process.env.TEST_DB_PASSWORD ?? process.env.DB_PASSWORD ?? 'approval',
        database:
          process.env.TEST_DB_NAME ?? process.env.DB_NAME ?? 'approval_test',
        entities: [__dirname + '/../src/**/*.entity.{ts,js}'],
        synchronize: true,
        dropSchema: true,
      }),
      AuthModule,
      ApprovalModule,
    ],
  }).compile();

  const app = moduleRef.createNestApplication();
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.useGlobalFilters(new AllExceptionsFilter());
  await app.init();
  return app;
}
