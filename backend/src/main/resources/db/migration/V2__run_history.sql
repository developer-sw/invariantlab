CREATE TABLE test_run (
    id uuid PRIMARY KEY,
    scenario varchar(16) NOT NULL CHECK (scenario IN ('BOOKING','POINTS')),
    candidate text,
    policy varchar(20),
    approved_requests integer NOT NULL CHECK (approved_requests BETWEEN 2 AND 20),
    state varchar(12) NOT NULL CHECK (state IN ('QUEUED','RUNNING','SUCCEEDED','FAILED','CANCELLED')),
    verdict varchar(16) CHECK (verdict IN ('PASS','FAIL','NOT_APPLICABLE','ERROR')),
    observation jsonb,
    error text,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    started_at timestamptz,
    finished_at timestamptz,
    deadline timestamptz NOT NULL DEFAULT (clock_timestamp() + interval '60 seconds'),
    CHECK ((scenario = 'BOOKING' AND candidate IS NOT NULL AND policy IS NOT NULL)
        OR (scenario = 'POINTS' AND candidate IS NULL AND policy IS NULL))
);
CREATE INDEX test_run_pending_deadlines ON test_run(deadline) WHERE state IN ('QUEUED','RUNNING');
