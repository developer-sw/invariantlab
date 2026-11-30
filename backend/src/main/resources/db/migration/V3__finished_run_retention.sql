CREATE INDEX test_run_finished_at ON test_run(finished_at, id)
    WHERE state IN ('SUCCEEDED', 'FAILED', 'CANCELLED');
