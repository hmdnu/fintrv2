INSERT INTO `gmail_credentials` (
	`user_id`, `gmail_address`, `app_password_enc`, `created_at`, `updated_at`
)
SELECT `user_id`, `gmail_address`, `app_password_enc`, `created_at`, `updated_at`
FROM `gmail_credentials` LIMIT 1;
--> statement-breakpoint
CREATE TABLE `gmail_credentials_new` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`google_sub` text NOT NULL,
	`gmail_address` text NOT NULL,
	`refresh_token_enc` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
DROP TABLE `gmail_credentials`;
--> statement-breakpoint
ALTER TABLE `gmail_credentials_new` RENAME TO `gmail_credentials`;
--> statement-breakpoint
CREATE UNIQUE INDEX `gmail_credentials_google_sub_unique` ON `gmail_credentials` (`google_sub`);
--> statement-breakpoint
CREATE INDEX `gmail_credentials_user_idx` ON `gmail_credentials` (`user_id`);
--> statement-breakpoint
CREATE TABLE `gmail_oauth_flow_states` (
	`id` text PRIMARY KEY NOT NULL,
	`state_hash` text NOT NULL,
	`browser_hash` text NOT NULL,
	`nonce` text NOT NULL,
	`code_verifier` text NOT NULL,
	`user_id` text NOT NULL,
	`gmail_account_id` text,
	`purpose` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`gmail_account_id`) REFERENCES `gmail_credentials`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "gmail_oauth_flow_states_purpose_check" CHECK("gmail_oauth_flow_states"."purpose" in ('connect', 'reconnect')),
	CONSTRAINT "gmail_oauth_flow_states_account_check" CHECK(("gmail_oauth_flow_states"."purpose" = 'connect' and "gmail_oauth_flow_states"."gmail_account_id" is null) or ("gmail_oauth_flow_states"."purpose" = 'reconnect' and "gmail_oauth_flow_states"."gmail_account_id" is not null))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `gmail_oauth_flow_states_state_hash_unique` ON `gmail_oauth_flow_states` (`state_hash`);
--> statement-breakpoint
CREATE INDEX `gmail_oauth_flow_states_expiry_idx` ON `gmail_oauth_flow_states` (`expires_at`);
--> statement-breakpoint
CREATE INDEX `gmail_oauth_flow_states_user_idx` ON `gmail_oauth_flow_states` (`user_id`);
--> statement-breakpoint
CREATE INDEX `gmail_oauth_flow_states_account_idx` ON `gmail_oauth_flow_states` (`gmail_account_id`);
