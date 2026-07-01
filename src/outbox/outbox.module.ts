import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OutboxEvent } from './outbox-event.entity';
import { OutboxService } from './outbox.service';
import { OutboxRelayService } from './outbox-relay.service';
import { EVENT_PUBLISHER, LoggingEventPublisher } from './event-publisher';

@Module({
  imports: [TypeOrmModule.forFeature([OutboxEvent])],
  providers: [
    OutboxService,
    OutboxRelayService,
    // Swap LoggingEventPublisher for a Kafka/Rabbit/SNS publisher in production.
    { provide: EVENT_PUBLISHER, useClass: LoggingEventPublisher },
  ],
  // Relay is exported so tests can drive drainOnce() deterministically.
  exports: [OutboxService, OutboxRelayService],
})
export class OutboxModule {}
