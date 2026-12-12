ALTER TABLE missions
  ADD COLUMN IF NOT EXISTS is_private boolean NOT NULL DEFAULT false;

ALTER TABLE missions
  DROP CONSTRAINT IF EXISTS missions_reward_mode_check;

ALTER TABLE missions
  ADD CONSTRAINT missions_reward_mode_check
  CHECK (reward_mode = ANY (ARRAY['everyone'::text, 'first'::text, 'individual'::text, 'assignee'::text]));
