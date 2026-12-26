CREATE TABLE `gmail_fetch_lock` (
	`id` text PRIMARY KEY NOT NULL,
	`owner` text NOT NULL,
	`expires_at` text NOT NULL,
	`acquired_at` text NOT NULL
);
