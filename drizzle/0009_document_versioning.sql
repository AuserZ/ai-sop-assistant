ALTER TABLE "app"."document_upload_intents" ADD COLUMN "replaces_document_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."sop_documents" DROP CONSTRAINT "sop_documents_status";--> statement-breakpoint
ALTER TABLE "app"."sop_documents" ADD COLUMN "version_group_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."sop_documents" ADD COLUMN "version_number" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."sop_documents" ADD COLUMN "replaces_document_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."sop_documents" ADD COLUMN "superseded_by_document_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."sop_documents" ADD COLUMN "superseded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "app"."sop_documents" DISABLE TRIGGER "sop_documents_enforce_activation";--> statement-breakpoint
UPDATE "app"."sop_documents" SET "version_group_id" = "id" WHERE "version_group_id" IS NULL;--> statement-breakpoint
ALTER TABLE "app"."sop_documents" ENABLE TRIGGER "sop_documents_enforce_activation";--> statement-breakpoint
ALTER TABLE "app"."sop_documents" ALTER COLUMN "version_group_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."document_upload_intents" ADD CONSTRAINT "document_upload_intents_replaces_document_id_sop_documents_id_fk" FOREIGN KEY ("replaces_document_id") REFERENCES "app"."sop_documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."sop_documents" ADD CONSTRAINT "sop_documents_replaces_document_id_sop_documents_id_fk" FOREIGN KEY ("replaces_document_id") REFERENCES "app"."sop_documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."sop_documents" ADD CONSTRAINT "sop_documents_superseded_by_document_id_sop_documents_id_fk" FOREIGN KEY ("superseded_by_document_id") REFERENCES "app"."sop_documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "document_upload_intents_replaces" ON "app"."document_upload_intents" USING btree ("replaces_document_id") WHERE "app"."document_upload_intents"."replaces_document_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "sop_documents_group_version" ON "app"."sop_documents" USING btree ("version_group_id","version_number");--> statement-breakpoint
CREATE UNIQUE INDEX "sop_documents_one_active_per_group" ON "app"."sop_documents" USING btree ("version_group_id") WHERE "app"."sop_documents"."status" = 'ACTIVE';--> statement-breakpoint
CREATE UNIQUE INDEX "sop_documents_one_inflight_per_group" ON "app"."sop_documents" USING btree ("version_group_id") WHERE "app"."sop_documents"."status" in ('UPLOADED','PROCESSING','PENDING_VERIFICATION');--> statement-breakpoint
CREATE INDEX "sop_documents_group_status" ON "app"."sop_documents" USING btree ("version_group_id","status","version_number" DESC);--> statement-breakpoint
ALTER TABLE "app"."sop_documents" ADD CONSTRAINT "sop_documents_status" CHECK ("app"."sop_documents"."status" in ('UPLOADED','PROCESSING','PENDING_VERIFICATION','ACTIVE','SUPERSEDED','REJECTED','FAILED','DELETED'));--> statement-breakpoint
ALTER TABLE "app"."sop_documents" ADD CONSTRAINT "sop_documents_version_lineage" CHECK (("app"."sop_documents"."version_number" = 1 and "app"."sop_documents"."replaces_document_id" is null and "app"."sop_documents"."version_group_id" = "app"."sop_documents"."id") or ("app"."sop_documents"."version_number" > 1 and "app"."sop_documents"."replaces_document_id" is not null and "app"."sop_documents"."replaces_document_id" <> "app"."sop_documents"."id"));--> statement-breakpoint
ALTER TABLE "app"."sop_documents" ADD CONSTRAINT "sop_documents_supersession_binding" CHECK (("app"."sop_documents"."status" = 'SUPERSEDED' and "app"."sop_documents"."superseded_by_document_id" is not null and "app"."sop_documents"."superseded_by_document_id" <> "app"."sop_documents"."id" and "app"."sop_documents"."superseded_at" is not null and "app"."sop_documents"."active_job_id" is null and "app"."sop_documents"."active_pipeline_version" is null and "app"."sop_documents"."active_attempt_id" is null and "app"."sop_documents"."verified_by" is not null and "app"."sop_documents"."verified_at" is not null and "app"."sop_documents"."rejection_reason" is null and "app"."sop_documents"."deleted_by" is null and "app"."sop_documents"."deleted_at" is null) or ("app"."sop_documents"."status" = 'DELETED' and (("app"."sop_documents"."superseded_by_document_id" is null and "app"."sop_documents"."superseded_at" is null) or ("app"."sop_documents"."superseded_by_document_id" is not null and "app"."sop_documents"."superseded_by_document_id" <> "app"."sop_documents"."id" and "app"."sop_documents"."superseded_at" is not null))) or ("app"."sop_documents"."status" not in ('SUPERSEDED','DELETED') and "app"."sop_documents"."superseded_by_document_id" is null and "app"."sop_documents"."superseded_at" is null));
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.keep_upload_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(OLD.id, OLD.owner_id, OLD.request_key, OLD.input_hash, OLD.title, OLD.file_name, OLD.mime_type,
    OLD.size_bytes, OLD.sha256, OLD.staging_key, OLD.final_key, OLD.reserved_bytes, OLD.upload_expires_at,
    OLD.expires_at, OLD.replaces_document_id)
    IS DISTINCT FROM ROW(NEW.id, NEW.owner_id, NEW.request_key, NEW.input_hash, NEW.title, NEW.file_name, NEW.mime_type,
    NEW.size_bytes, NEW.sha256, NEW.staging_key, NEW.final_key, NEW.reserved_bytes, NEW.upload_expires_at,
    NEW.expires_at, NEW.replaces_document_id)
    OR (OLD.state = 'ACCEPTED' AND NEW.state <> 'ACCEPTED') THEN
    RAISE EXCEPTION 'Upload identity and reservation are immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.bind_document_original() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM app.document_upload_intents u
    WHERE u.id = NEW.id
      AND u.owner_id = NEW.uploaded_by
      AND u.title = NEW.title
      AND u.file_name = NEW.file_name
      AND u.mime_type = NEW.mime_type
      AND u.size_bytes = NEW.size_bytes
      AND u.sha256 = NEW.sha256
      AND u.final_key = NEW.original_key
      AND u.replaces_document_id IS NOT DISTINCT FROM NEW.replaces_document_id
  ) THEN
    RAISE EXCEPTION 'Document original must match upload identity' USING ERRCODE = '23514';
  END IF;

  IF TG_OP = 'UPDATE' AND (
    OLD.version_group_id IS DISTINCT FROM NEW.version_group_id
    OR OLD.version_number IS DISTINCT FROM NEW.version_number
    OR OLD.replaces_document_id IS DISTINCT FROM NEW.replaces_document_id
  ) THEN
    RAISE EXCEPTION 'Document version lineage is immutable' USING ERRCODE = '23514';
  END IF;

  IF TG_OP = 'INSERT' AND NEW.replaces_document_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM app.sop_documents target
      WHERE target.id = NEW.replaces_document_id
        AND target.version_group_id = NEW.version_group_id
        AND target.status = 'ACTIVE'
        AND NEW.version_number > target.version_number
    ) THEN
      RAISE EXCEPTION 'Replacement SOP must target an ACTIVE document in the same version group with a higher version number' USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.enforce_sop_document_activation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  chunk_total integer;
  invalid_embedding_total integer;
BEGIN
  IF OLD.status = 'DELETED' THEN
    IF NEW.status IS DISTINCT FROM 'DELETED'
      OR NEW.deleted_by IS DISTINCT FROM OLD.deleted_by
      OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at
      OR NEW.active_job_id IS DISTINCT FROM OLD.active_job_id
      OR NEW.active_pipeline_version IS DISTINCT FROM OLD.active_pipeline_version
      OR NEW.active_attempt_id IS DISTINCT FROM OLD.active_attempt_id
      OR NEW.processed_job_id IS DISTINCT FROM OLD.processed_job_id
      OR NEW.processed_pipeline_version IS DISTINCT FROM OLD.processed_pipeline_version
      OR NEW.processed_attempt_id IS DISTINCT FROM OLD.processed_attempt_id
      OR NEW.verified_by IS DISTINCT FROM OLD.verified_by
      OR NEW.verified_at IS DISTINCT FROM OLD.verified_at
      OR NEW.rejection_reason IS DISTINCT FROM OLD.rejection_reason
      OR NEW.superseded_by_document_id IS DISTINCT FROM OLD.superseded_by_document_id
      OR NEW.superseded_at IS DISTINCT FROM OLD.superseded_at
      OR NEW.title IS DISTINCT FROM OLD.title
      OR NEW.file_name IS DISTINCT FROM OLD.file_name
      OR NEW.latest_job_id IS DISTINCT FROM OLD.latest_job_id
      OR NEW.processing_error_code IS DISTINCT FROM OLD.processing_error_code
      OR (NEW.preview_key IS NOT NULL AND NEW.preview_key IS DISTINCT FROM OLD.preview_key)
    THEN
      RAISE EXCEPTION 'DELETED SOP tombstones cannot be revived or altered outside cleanup reconciliation' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status = 'SUPERSEDED' THEN
    IF NEW.status IS DISTINCT FROM 'DELETED' THEN
      RAISE EXCEPTION 'SUPERSEDED SOP versions cannot be reactivated or modified' USING ERRCODE = '23514';
    END IF;
    IF NEW.superseded_by_document_id IS DISTINCT FROM OLD.superseded_by_document_id
      OR NEW.superseded_at IS DISTINCT FROM OLD.superseded_at
      OR NEW.verified_by IS DISTINCT FROM OLD.verified_by
      OR NEW.verified_at IS DISTINCT FROM OLD.verified_at
      OR NEW.processed_job_id IS DISTINCT FROM OLD.processed_job_id
      OR NEW.processed_pipeline_version IS DISTINCT FROM OLD.processed_pipeline_version
      OR NEW.processed_attempt_id IS DISTINCT FROM OLD.processed_attempt_id
      OR NEW.title IS DISTINCT FROM OLD.title
      OR NEW.file_name IS DISTINCT FROM OLD.file_name
    THEN
      RAISE EXCEPTION 'SUPERSEDED SOP lineage metadata cannot be altered on deletion' USING ERRCODE = '23514';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM app.auth_users u
      WHERE u.id = NEW.deleted_by
        AND u.role = 'ADMIN'
        AND u.active = true
    ) THEN
      RAISE EXCEPTION 'Deletion requires an active Admin actor' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.status = 'DELETED' THEN
    IF NEW.superseded_by_document_id IS NOT NULL OR NEW.superseded_at IS NOT NULL THEN
      RAISE EXCEPTION 'Non-superseded deletion cannot set supersession metadata' USING ERRCODE = '23514';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM app.auth_users u
      WHERE u.id = NEW.deleted_by
        AND u.role = 'ADMIN'
        AND u.active = true
    ) THEN
      RAISE EXCEPTION 'Deletion requires an active Admin actor' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status = 'ACTIVE' THEN
    IF NEW.status = 'SUPERSEDED' THEN
      IF NEW.title IS DISTINCT FROM OLD.title
        OR NEW.file_name IS DISTINCT FROM OLD.file_name
        OR NEW.latest_job_id IS DISTINCT FROM OLD.latest_job_id
        OR NEW.processed_job_id IS DISTINCT FROM OLD.processed_job_id
        OR NEW.processed_pipeline_version IS DISTINCT FROM OLD.processed_pipeline_version
        OR NEW.processed_attempt_id IS DISTINCT FROM OLD.processed_attempt_id
        OR NEW.verified_by IS DISTINCT FROM OLD.verified_by
        OR NEW.verified_at IS DISTINCT FROM OLD.verified_at
        OR NEW.preview_key IS DISTINCT FROM OLD.preview_key
        OR NEW.processing_error_code IS DISTINCT FROM OLD.processing_error_code
      THEN
        RAISE EXCEPTION 'ACTIVE SOP metadata cannot be altered during supersession' USING ERRCODE = '23514';
      END IF;

      IF NOT EXISTS (
        SELECT 1
        FROM app.sop_documents replacement
        JOIN app.sop_verification_records rec
          ON rec.document_id = replacement.id
         AND rec.source_sha256 = replacement.sha256
         AND rec.job_id = replacement.processed_job_id
         AND rec.pipeline_version = replacement.processed_pipeline_version
         AND rec.attempt_id = replacement.processed_attempt_id
         AND rec.decision = 'APPROVED'
         AND rec.after_status = 'ACTIVE'
         AND rec.created_at >= replacement.updated_at
        WHERE replacement.id = NEW.superseded_by_document_id
          AND replacement.version_group_id = OLD.version_group_id
          AND replacement.version_number > OLD.version_number
          AND replacement.status = 'PENDING_VERIFICATION'
      ) THEN
        RAISE EXCEPTION 'Superseding an ACTIVE SOP requires an approved newer version in the same group' USING ERRCODE = '23514';
      END IF;

      RETURN NEW;
    END IF;

    RAISE EXCEPTION 'ACTIVE SOP documents cannot be mutated in place; upload a new version instead' USING ERRCODE = '23514';
  END IF;

  IF NEW.status = 'SUPERSEDED' THEN
    RAISE EXCEPTION 'Only ACTIVE SOP documents may be superseded' USING ERRCODE = '23514';
  END IF;

  IF NEW.status = 'ACTIVE' THEN
    IF OLD.status <> 'PENDING_VERIFICATION' THEN
      RAISE EXCEPTION 'Only PENDING_VERIFICATION documents may be activated' USING ERRCODE = '23514';
    END IF;

    IF EXISTS (
      SELECT 1 FROM app.sop_documents newer
      WHERE newer.version_group_id = NEW.version_group_id
        AND newer.version_number > NEW.version_number
        AND newer.status IN ('ACTIVE', 'SUPERSEDED')
    ) THEN
      RAISE EXCEPTION 'Only the latest SOP version can be activated' USING ERRCODE = '23514';
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM app.auth_users u
      WHERE u.id = NEW.verified_by
        AND u.role = 'ADMIN'
        AND u.active = true
    ) THEN
      RAISE EXCEPTION 'Activation requires an active Admin verifier' USING ERRCODE = '23514';
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM app.workflow_jobs j
      WHERE j.id = NEW.active_job_id
        AND j.kind = 'document_ingestion'
        AND j.state = 'COMPLETED'
        AND j.document_id = NEW.id
        AND j.source_sha256 = NEW.sha256
        AND j.pipeline_version = NEW.active_pipeline_version
        AND j.attempt_id = NEW.active_attempt_id
    ) THEN
      RAISE EXCEPTION 'Activation requires a matching completed ingestion attempt' USING ERRCODE = '23514';
    END IF;

    SELECT
      count(*)::int,
      count(*) FILTER (WHERE embedding IS NULL OR embedding_dimensions IS DISTINCT FROM 1536)::int
    INTO chunk_total, invalid_embedding_total
    FROM app.sop_chunks c
    WHERE c.job_id = NEW.active_job_id
      AND c.document_id = NEW.id
      AND c.source_sha256 = NEW.sha256
      AND c.pipeline_version = NEW.active_pipeline_version;

    IF chunk_total < 1 OR invalid_embedding_total > 0 THEN
      RAISE EXCEPTION 'Activation requires nonempty chunks with valid 1536-dim embeddings' USING ERRCODE = '23514';
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM app.sop_verification_records r
      WHERE r.document_id = NEW.id
        AND r.source_sha256 = NEW.sha256
        AND r.job_id = NEW.active_job_id
        AND r.pipeline_version = NEW.active_pipeline_version
        AND r.attempt_id = NEW.active_attempt_id
        AND r.reviewer_id = NEW.verified_by
        AND r.decision = 'APPROVED'
        AND r.after_status = 'ACTIVE'
        AND r.created_at >= OLD.updated_at
    ) THEN
      RAISE EXCEPTION 'Activation requires a matching approved verification record' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.status = 'REJECTED' THEN
    IF OLD.status <> 'PENDING_VERIFICATION' THEN
      RAISE EXCEPTION 'Only PENDING_VERIFICATION documents may be rejected' USING ERRCODE = '23514';
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM app.auth_users u
      WHERE u.id = NEW.verified_by
        AND u.role = 'ADMIN'
        AND u.active = true
    ) THEN
      RAISE EXCEPTION 'Rejection requires an active Admin reviewer' USING ERRCODE = '23514';
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM app.sop_verification_records r
      WHERE r.document_id = NEW.id
        AND r.source_sha256 = NEW.sha256
        AND r.job_id = NEW.processed_job_id
        AND r.pipeline_version = NEW.processed_pipeline_version
        AND r.attempt_id = NEW.processed_attempt_id
        AND r.reviewer_id = NEW.verified_by
        AND r.decision = 'REJECTED'
        AND r.after_status = 'REJECTED'
        AND r.created_at >= OLD.updated_at
    ) THEN
      RAISE EXCEPTION 'Rejection requires a matching rejected verification record' USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.block_deleted_document_artifacts() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM app.sop_documents d
    WHERE d.id = NEW.document_id
      AND d.status IN ('DELETED', 'SUPERSEDED')
  ) THEN
    RAISE EXCEPTION 'Artifacts cannot be inserted or updated for a DELETED or SUPERSEDED SOP document' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.prevent_active_snapshot_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM app.sop_documents d
    WHERE d.id = OLD.document_id
      AND (
        (d.status = 'ACTIVE' AND d.active_job_id = OLD.job_id)
        OR (d.status = 'SUPERSEDED' AND d.processed_job_id = OLD.job_id)
      )
  ) THEN
    RAISE EXCEPTION 'ACTIVE and SUPERSEDED SOP snapshot chunks and extraction pages are immutable' USING ERRCODE = '23514';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;
--> statement-breakpoint
GRANT UPDATE (superseded_by_document_id, superseded_at) ON app.sop_documents TO sop_runtime;
