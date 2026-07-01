import { Injectable, Logger } from '@nestjs/common';

/** Shape handed to a publisher — already redacted at write time. */
export interface PublishableEvent {
  id: string;
  workspaceId: string;
  aggregateType: string;
  aggregateId: string;
  eventType: string;
  payload: Record<string, unknown>;
}

/**
 * Seam for event delivery. Swap the local implementation for a Kafka/Rabbit/SNS
 * client without touching the relay or the domain — only the provider changes.
 */
export interface EventPublisher {
  publish(event: PublishableEvent): Promise<void>;
}

/** DI token (interfaces have no runtime value to inject by). */
export const EVENT_PUBLISHER = Symbol('EVENT_PUBLISHER');

/**
 * Local no-broker publisher: logs id + type only (never the payload) so nothing
 * sensitive is emitted. Good enough to run locally and to prove the relay works.
 */
@Injectable()
export class LoggingEventPublisher implements EventPublisher {
  private readonly logger = new Logger('OutboxPublisher');

  async publish(event: PublishableEvent): Promise<void> {
    this.logger.log(
      `published ${event.eventType} aggregate=${event.aggregateId} ws=${event.workspaceId}`,
    );
  }
}
