import { MigrationInterface, QueryRunner } from 'typeorm';

export class InitSchema1735000000000 implements MigrationInterface {
  name = 'InitSchema1735000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // gen_random_uuid() lives in pgcrypto (bundled with modern Postgres).
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS "pgcrypto"`);

    await queryRunner.query(`
      CREATE TABLE "approval_requests" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "workspace_id" varchar(128) NOT NULL,
        "source_type" varchar(32) NOT NULL,
        "source_id" varchar(256) NOT NULL,
        "title" varchar(512) NOT NULL,
        "description" text,
        "reviewer_user_ids" jsonb NOT NULL DEFAULT '[]',
        "status" varchar(16) NOT NULL DEFAULT 'pending',
        "created_by" varchar(128) NOT NULL,
        "decided_by" varchar(128),
        "decided_at" timestamptz,
        "decision_comment" text,
        "decision_reason" text,
        "idempotency_key" varchar(256),
        "version" integer NOT NULL DEFAULT 1,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_approval_requests" PRIMARY KEY ("id")
      )
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_approval_ws_idempotency"
        ON "approval_requests" ("workspace_id", "idempotency_key")
        WHERE "idempotency_key" IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX "ix_approval_ws_created"
        ON "approval_requests" ("workspace_id", "created_at")
    `);

    await queryRunner.query(`
      CREATE TABLE "audit_logs" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "workspace_id" varchar(128) NOT NULL,
        "request_id" uuid NOT NULL,
        "action" varchar(32) NOT NULL,
        "actor_user_id" varchar(128) NOT NULL,
        "changes" jsonb,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_audit_logs" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`
      CREATE INDEX "ix_audit_ws_request"
        ON "audit_logs" ("workspace_id", "request_id")
    `);

    await queryRunner.query(`
      CREATE TABLE "outbox_events" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "workspace_id" varchar(128) NOT NULL,
        "aggregate_type" varchar(64) NOT NULL,
        "aggregate_id" uuid NOT NULL,
        "event_type" varchar(64) NOT NULL,
        "payload" jsonb NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "published_at" timestamptz,
        CONSTRAINT "pk_outbox_events" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`
      CREATE INDEX "ix_outbox_unpublished"
        ON "outbox_events" ("published_at")
        WHERE "published_at" IS NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "outbox_events"`);
    await queryRunner.query(`DROP TABLE "audit_logs"`);
    await queryRunner.query(`DROP TABLE "approval_requests"`);
  }
}
