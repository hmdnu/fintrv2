DELETE FROM `sync_state` WHERE `source` LIKE 'gmail:%';--> statement-breakpoint
UPDATE `raw_events` SET
	`raw_email` = NULL,
	`status` = 'failed',
	`parser_version` = NULL,
	`error_reason` = 'legacy_oauth_email_discarded',
	`processed_at` = NULL
WHERE `raw_email` IS NOT NULL;
