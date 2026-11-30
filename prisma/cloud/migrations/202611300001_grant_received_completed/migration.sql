-- Standardise the "Received" grant status into "Completed"; the two meant
-- the same thing. GrantApplication has no uniqueness constraint (only
-- indexes on status/nextReviewDate and personId), so a person holding both
-- a "Received" and a "Completed" grant for the same scheme cannot collide:
-- both rows simply become "Completed" and are kept.
UPDATE "GrantApplication" SET "status" = 'Completed' WHERE "status" = 'Received';
