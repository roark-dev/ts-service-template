-- PostgreSQL keeps references intact on rename. Rename constraints in place
-- instead of rebuilding the unique index and validating the same FKs again.
ALTER TABLE "user" RENAME TO "member";--> statement-breakpoint
ALTER TABLE "member" RENAME CONSTRAINT "user_pkey" TO "member_pkey";--> statement-breakpoint
ALTER TABLE "member" RENAME CONSTRAINT "user_email_unique" TO "member_email_unique";--> statement-breakpoint
ALTER TABLE "account" RENAME CONSTRAINT "account_user_id_user_id_fk" TO "account_user_id_member_id_fk";--> statement-breakpoint
ALTER TABLE "session" RENAME CONSTRAINT "session_user_id_user_id_fk" TO "session_user_id_member_id_fk";--> statement-breakpoint
ALTER TABLE "tasks" RENAME CONSTRAINT "tasks_user_id_user_id_fk" TO "tasks_user_id_member_id_fk";
