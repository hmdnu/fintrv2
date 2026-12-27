PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_income_schedules` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`category_id` text,
	`amount` integer NOT NULL,
	`currency` text DEFAULT 'IDR' NOT NULL,
	`description` text NOT NULL,
	`day_of_month` integer NOT NULL,
	`time_of_day` text DEFAULT '00:00' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "income_schedules_amount_check" CHECK("__new_income_schedules"."amount" > 0),
	CONSTRAINT "income_schedules_day_of_month_check" CHECK("__new_income_schedules"."day_of_month" between 1 and 31),
	CONSTRAINT "income_schedules_time_of_day_check" CHECK(("__new_income_schedules"."time_of_day" GLOB '[01][0-9]:[0-5][0-9]' OR "__new_income_schedules"."time_of_day" GLOB '2[0-3]:[0-5][0-9]'))
);
--> statement-breakpoint
INSERT INTO `__new_income_schedules`("id", "user_id", "category_id", "amount", "currency", "description", "day_of_month", "time_of_day", "created_at", "updated_at", "deleted_at") SELECT "id", "user_id", "category_id", "amount", "currency", "description", "day_of_month", '00:00', "created_at", "updated_at", NULL FROM `income_schedules`;--> statement-breakpoint
DROP TABLE `income_schedules`;--> statement-breakpoint
ALTER TABLE `__new_income_schedules` RENAME TO `income_schedules`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `income_schedules_user_idx` ON `income_schedules` (`user_id`);--> statement-breakpoint
CREATE INDEX `income_schedules_day_idx` ON `income_schedules` (`day_of_month`);