CREATE TABLE `starter_balances` (
	`user_id` text NOT NULL,
	`currency` text NOT NULL,
	`starter_balance` integer NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`user_id`, `currency`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict
);
