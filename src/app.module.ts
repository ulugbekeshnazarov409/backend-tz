import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { TypeOrmModule } from '@nestjs/typeorm';
import configuration from './config/configuration';
import { dataSourceOptions } from './database/data-source';
import { AuthModule } from './auth/auth.module';
import { ApprovalModule } from './approval/approval.module';
import { HealthModule } from './health/health.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, load: [configuration] }),
    // Drives the outbox relay. Only registered here (not in the e2e test module),
    // so the interval stays dormant under tests — they call drainOnce() directly.
    ScheduleModule.forRoot(),
    TypeOrmModule.forRoot(dataSourceOptions),
    AuthModule,
    ApprovalModule,
    HealthModule,
  ],
})
export class AppModule {}
