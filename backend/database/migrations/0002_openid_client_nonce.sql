-- Existing rows contain only nonce hashes and cannot be migrated.
DELETE FROM `oauth_flow_states`;
--> statement-breakpoint
ALTER TABLE `oauth_flow_states` ADD `nonce` text NOT NULL;--> statement-breakpoint
ALTER TABLE `oauth_flow_states` DROP COLUMN `nonce_hash`;