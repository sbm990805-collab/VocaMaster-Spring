ALTER TABLE users
    ADD COLUMN planner_subject VARCHAR(43) CHARACTER SET ascii COLLATE ascii_bin NULL,
    ADD UNIQUE KEY uk_users_planner_subject (planner_subject);
