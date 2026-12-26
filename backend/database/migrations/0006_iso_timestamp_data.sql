UPDATE `categories` SET
	`created_at` = CASE
		WHEN typeof(`created_at`) IN ('integer', 'real') THEN strftime('%Y-%m-%dT%H:%M:%fZ', `created_at` / 1000.0, 'unixepoch')
		WHEN typeof(`created_at`) = 'text' AND `created_at` GLOB '[0-9]*' AND `created_at` NOT GLOB '*[^0-9]*' THEN strftime('%Y-%m-%dT%H:%M:%fZ', CAST(`created_at` AS REAL) / 1000.0, 'unixepoch')
		ELSE `created_at`
	END,
	`updated_at` = CASE
		WHEN typeof(`updated_at`) IN ('integer', 'real') THEN strftime('%Y-%m-%dT%H:%M:%fZ', `updated_at` / 1000.0, 'unixepoch')
		WHEN typeof(`updated_at`) = 'text' AND `updated_at` GLOB '[0-9]*' AND `updated_at` NOT GLOB '*[^0-9]*' THEN strftime('%Y-%m-%dT%H:%M:%fZ', CAST(`updated_at` AS REAL) / 1000.0, 'unixepoch')
		ELSE `updated_at`
	END,
	`deleted_at` = CASE
		WHEN typeof(`deleted_at`) IN ('integer', 'real') THEN strftime('%Y-%m-%dT%H:%M:%fZ', `deleted_at` / 1000.0, 'unixepoch')
		WHEN typeof(`deleted_at`) = 'text' AND `deleted_at` GLOB '[0-9]*' AND `deleted_at` NOT GLOB '*[^0-9]*' THEN strftime('%Y-%m-%dT%H:%M:%fZ', CAST(`deleted_at` AS REAL) / 1000.0, 'unixepoch')
		ELSE `deleted_at`
	END;
--> statement-breakpoint
UPDATE `gmail_credentials` SET
	`created_at` = CASE
		WHEN typeof(`created_at`) IN ('integer', 'real') THEN strftime('%Y-%m-%dT%H:%M:%fZ', `created_at` / 1000.0, 'unixepoch')
		WHEN typeof(`created_at`) = 'text' AND `created_at` GLOB '[0-9]*' AND `created_at` NOT GLOB '*[^0-9]*' THEN strftime('%Y-%m-%dT%H:%M:%fZ', CAST(`created_at` AS REAL) / 1000.0, 'unixepoch')
		ELSE `created_at`
	END,
	`updated_at` = CASE
		WHEN typeof(`updated_at`) IN ('integer', 'real') THEN strftime('%Y-%m-%dT%H:%M:%fZ', `updated_at` / 1000.0, 'unixepoch')
		WHEN typeof(`updated_at`) = 'text' AND `updated_at` GLOB '[0-9]*' AND `updated_at` NOT GLOB '*[^0-9]*' THEN strftime('%Y-%m-%dT%H:%M:%fZ', CAST(`updated_at` AS REAL) / 1000.0, 'unixepoch')
		ELSE `updated_at`
	END;
--> statement-breakpoint
UPDATE `gmail_oauth_flow_states` SET
	`expires_at` = CASE
		WHEN typeof(`expires_at`) IN ('integer', 'real') THEN strftime('%Y-%m-%dT%H:%M:%fZ', `expires_at` / 1000.0, 'unixepoch')
		WHEN typeof(`expires_at`) = 'text' AND `expires_at` GLOB '[0-9]*' AND `expires_at` NOT GLOB '*[^0-9]*' THEN strftime('%Y-%m-%dT%H:%M:%fZ', CAST(`expires_at` AS REAL) / 1000.0, 'unixepoch')
		ELSE `expires_at`
	END,
	`created_at` = CASE
		WHEN typeof(`created_at`) IN ('integer', 'real') THEN strftime('%Y-%m-%dT%H:%M:%fZ', `created_at` / 1000.0, 'unixepoch')
		WHEN typeof(`created_at`) = 'text' AND `created_at` GLOB '[0-9]*' AND `created_at` NOT GLOB '*[^0-9]*' THEN strftime('%Y-%m-%dT%H:%M:%fZ', CAST(`created_at` AS REAL) / 1000.0, 'unixepoch')
		ELSE `created_at`
	END;
--> statement-breakpoint
UPDATE `income_schedules` SET
	`created_at` = CASE
		WHEN typeof(`created_at`) IN ('integer', 'real') THEN strftime('%Y-%m-%dT%H:%M:%fZ', `created_at` / 1000.0, 'unixepoch')
		WHEN typeof(`created_at`) = 'text' AND `created_at` GLOB '[0-9]*' AND `created_at` NOT GLOB '*[^0-9]*' THEN strftime('%Y-%m-%dT%H:%M:%fZ', CAST(`created_at` AS REAL) / 1000.0, 'unixepoch')
		ELSE `created_at`
	END,
	`updated_at` = CASE
		WHEN typeof(`updated_at`) IN ('integer', 'real') THEN strftime('%Y-%m-%dT%H:%M:%fZ', `updated_at` / 1000.0, 'unixepoch')
		WHEN typeof(`updated_at`) = 'text' AND `updated_at` GLOB '[0-9]*' AND `updated_at` NOT GLOB '*[^0-9]*' THEN strftime('%Y-%m-%dT%H:%M:%fZ', CAST(`updated_at` AS REAL) / 1000.0, 'unixepoch')
		ELSE `updated_at`
	END;
--> statement-breakpoint
UPDATE `oauth_flow_states` SET
	`expires_at` = CASE
		WHEN typeof(`expires_at`) IN ('integer', 'real') THEN strftime('%Y-%m-%dT%H:%M:%fZ', `expires_at` / 1000.0, 'unixepoch')
		WHEN typeof(`expires_at`) = 'text' AND `expires_at` GLOB '[0-9]*' AND `expires_at` NOT GLOB '*[^0-9]*' THEN strftime('%Y-%m-%dT%H:%M:%fZ', CAST(`expires_at` AS REAL) / 1000.0, 'unixepoch')
		ELSE `expires_at`
	END,
	`created_at` = CASE
		WHEN typeof(`created_at`) IN ('integer', 'real') THEN strftime('%Y-%m-%dT%H:%M:%fZ', `created_at` / 1000.0, 'unixepoch')
		WHEN typeof(`created_at`) = 'text' AND `created_at` GLOB '[0-9]*' AND `created_at` NOT GLOB '*[^0-9]*' THEN strftime('%Y-%m-%dT%H:%M:%fZ', CAST(`created_at` AS REAL) / 1000.0, 'unixepoch')
		ELSE `created_at`
	END;
--> statement-breakpoint
UPDATE `raw_events` SET
	`received_at` = CASE
		WHEN typeof(`received_at`) IN ('integer', 'real') THEN strftime('%Y-%m-%dT%H:%M:%fZ', `received_at` / 1000.0, 'unixepoch')
		WHEN typeof(`received_at`) = 'text' AND `received_at` GLOB '[0-9]*' AND `received_at` NOT GLOB '*[^0-9]*' THEN strftime('%Y-%m-%dT%H:%M:%fZ', CAST(`received_at` AS REAL) / 1000.0, 'unixepoch')
		ELSE `received_at`
	END,
	`processed_at` = CASE
		WHEN typeof(`processed_at`) IN ('integer', 'real') THEN strftime('%Y-%m-%dT%H:%M:%fZ', `processed_at` / 1000.0, 'unixepoch')
		WHEN typeof(`processed_at`) = 'text' AND `processed_at` GLOB '[0-9]*' AND `processed_at` NOT GLOB '*[^0-9]*' THEN strftime('%Y-%m-%dT%H:%M:%fZ', CAST(`processed_at` AS REAL) / 1000.0, 'unixepoch')
		ELSE `processed_at`
	END,
	`created_at` = CASE
		WHEN typeof(`created_at`) IN ('integer', 'real') THEN strftime('%Y-%m-%dT%H:%M:%fZ', `created_at` / 1000.0, 'unixepoch')
		WHEN typeof(`created_at`) = 'text' AND `created_at` GLOB '[0-9]*' AND `created_at` NOT GLOB '*[^0-9]*' THEN strftime('%Y-%m-%dT%H:%M:%fZ', CAST(`created_at` AS REAL) / 1000.0, 'unixepoch')
		ELSE `created_at`
	END;
--> statement-breakpoint
UPDATE `sessions` SET
	`expires_at` = CASE
		WHEN typeof(`expires_at`) IN ('integer', 'real') THEN strftime('%Y-%m-%dT%H:%M:%fZ', `expires_at` / 1000.0, 'unixepoch')
		WHEN typeof(`expires_at`) = 'text' AND `expires_at` GLOB '[0-9]*' AND `expires_at` NOT GLOB '*[^0-9]*' THEN strftime('%Y-%m-%dT%H:%M:%fZ', CAST(`expires_at` AS REAL) / 1000.0, 'unixepoch')
		ELSE `expires_at`
	END,
	`created_at` = CASE
		WHEN typeof(`created_at`) IN ('integer', 'real') THEN strftime('%Y-%m-%dT%H:%M:%fZ', `created_at` / 1000.0, 'unixepoch')
		WHEN typeof(`created_at`) = 'text' AND `created_at` GLOB '[0-9]*' AND `created_at` NOT GLOB '*[^0-9]*' THEN strftime('%Y-%m-%dT%H:%M:%fZ', CAST(`created_at` AS REAL) / 1000.0, 'unixepoch')
		ELSE `created_at`
	END;
--> statement-breakpoint
UPDATE `sync_state` SET
	`updated_at` = CASE
		WHEN typeof(`updated_at`) IN ('integer', 'real') THEN strftime('%Y-%m-%dT%H:%M:%fZ', `updated_at` / 1000.0, 'unixepoch')
		WHEN typeof(`updated_at`) = 'text' AND `updated_at` GLOB '[0-9]*' AND `updated_at` NOT GLOB '*[^0-9]*' THEN strftime('%Y-%m-%dT%H:%M:%fZ', CAST(`updated_at` AS REAL) / 1000.0, 'unixepoch')
		ELSE `updated_at`
	END;
--> statement-breakpoint
UPDATE `transactions` SET
	`posted_at` = CASE
		WHEN typeof(`posted_at`) IN ('integer', 'real') THEN strftime('%Y-%m-%dT%H:%M:%fZ', `posted_at` / 1000.0, 'unixepoch')
		WHEN typeof(`posted_at`) = 'text' AND `posted_at` GLOB '[0-9]*' AND `posted_at` NOT GLOB '*[^0-9]*' THEN strftime('%Y-%m-%dT%H:%M:%fZ', CAST(`posted_at` AS REAL) / 1000.0, 'unixepoch')
		ELSE `posted_at`
	END,
	`scheduled_for` = CASE
		WHEN `scheduled_for` GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' THEN `scheduled_for` || 'T00:00:00.000Z'
		ELSE `scheduled_for`
	END,
	`created_at` = CASE
		WHEN typeof(`created_at`) IN ('integer', 'real') THEN strftime('%Y-%m-%dT%H:%M:%fZ', `created_at` / 1000.0, 'unixepoch')
		WHEN typeof(`created_at`) = 'text' AND `created_at` GLOB '[0-9]*' AND `created_at` NOT GLOB '*[^0-9]*' THEN strftime('%Y-%m-%dT%H:%M:%fZ', CAST(`created_at` AS REAL) / 1000.0, 'unixepoch')
		ELSE `created_at`
	END,
	`updated_at` = CASE
		WHEN typeof(`updated_at`) IN ('integer', 'real') THEN strftime('%Y-%m-%dT%H:%M:%fZ', `updated_at` / 1000.0, 'unixepoch')
		WHEN typeof(`updated_at`) = 'text' AND `updated_at` GLOB '[0-9]*' AND `updated_at` NOT GLOB '*[^0-9]*' THEN strftime('%Y-%m-%dT%H:%M:%fZ', CAST(`updated_at` AS REAL) / 1000.0, 'unixepoch')
		ELSE `updated_at`
	END,
	`deleted_at` = CASE
		WHEN typeof(`deleted_at`) IN ('integer', 'real') THEN strftime('%Y-%m-%dT%H:%M:%fZ', `deleted_at` / 1000.0, 'unixepoch')
		WHEN typeof(`deleted_at`) = 'text' AND `deleted_at` GLOB '[0-9]*' AND `deleted_at` NOT GLOB '*[^0-9]*' THEN strftime('%Y-%m-%dT%H:%M:%fZ', CAST(`deleted_at` AS REAL) / 1000.0, 'unixepoch')
		ELSE `deleted_at`
	END;
--> statement-breakpoint
UPDATE `users` SET
	`created_at` = CASE
		WHEN typeof(`created_at`) IN ('integer', 'real') THEN strftime('%Y-%m-%dT%H:%M:%fZ', `created_at` / 1000.0, 'unixepoch')
		WHEN typeof(`created_at`) = 'text' AND `created_at` GLOB '[0-9]*' AND `created_at` NOT GLOB '*[^0-9]*' THEN strftime('%Y-%m-%dT%H:%M:%fZ', CAST(`created_at` AS REAL) / 1000.0, 'unixepoch')
		ELSE `created_at`
	END,
	`updated_at` = CASE
		WHEN typeof(`updated_at`) IN ('integer', 'real') THEN strftime('%Y-%m-%dT%H:%M:%fZ', `updated_at` / 1000.0, 'unixepoch')
		WHEN typeof(`updated_at`) = 'text' AND `updated_at` GLOB '[0-9]*' AND `updated_at` NOT GLOB '*[^0-9]*' THEN strftime('%Y-%m-%dT%H:%M:%fZ', CAST(`updated_at` AS REAL) / 1000.0, 'unixepoch')
		ELSE `updated_at`
	END;
