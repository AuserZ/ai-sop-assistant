ALTER TABLE "app"."chat_messages" ADD COLUMN "reference_file_name" text;--> statement-breakpoint
ALTER TABLE "app"."chat_messages" ADD COLUMN "reference_text" text;--> statement-breakpoint
ALTER TABLE "app"."chat_messages" ADD CONSTRAINT "chat_messages_reference_user_only" CHECK (("app"."chat_messages"."reference_file_name" is null and "app"."chat_messages"."reference_text" is null) or ("app"."chat_messages"."role" = 'user' and length(btrim("app"."chat_messages"."reference_file_name")) between 1 and 200 and length(btrim("app"."chat_messages"."reference_text")) between 1 and 8000));
