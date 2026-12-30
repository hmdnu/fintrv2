ALTER TABLE `oauth_flow_states` ADD `stay_logged_in` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `sessions` ADD `stay_logged_in` integer DEFAULT false NOT NULL;