import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { OutboxEvent } from './outbox-event.entity';
import { redact } from '../common/redaction';

export interface EmitInput {
  workspaceId: string;
  aggregateType: string;
  aggregateId: string;
  eventType: string;
  payload: Record<string, unknown>;
}

@Injectable()
export class OutboxService {
  /**
   * Appends a domain event to the outbox in the same transaction as the state
   * change. Payload is passed through the redactor as a last line of defence
   * so no secret can ever reach a downstream consumer.
   */
  async emit(manager: EntityManager, input: EmitInput): Promise<void> {
    const event = manager.create(OutboxEvent, {
      workspaceId: input.workspaceId,
      aggregateType: input.aggregateType,
      aggregateId: input.aggregateId,
      eventType: input.eventType,
      payload: redact(input.payload) as Record<string, unknown>,
      publishedAt: null,
    });
    await manager.save(event);
  }
}
