-- Optional independent reread from an already-authorized internal PostgreSQL session.
-- The API verification receipt was generated separately. History expires after seven days.
BEGIN READ ONLY;
SELECT r.id, r.state, r.verdict, r.approved_requests, s.slot_number, s.remaining,
       ARRAY(SELECT b.user_number
             FROM fixture_booking b
             WHERE b.run_id = r.id AND b.slot_number = s.slot_number
             ORDER BY b.user_number) AS committed_users_on_slot,
       r.observation -> 'successfulUsers' AS recorded_acknowledgements
FROM test_run r
LEFT JOIN fixture_slot s ON s.run_id = r.id
WHERE r.id = '23f04c62-1e8f-4fc6-955e-91a511817815' AND r.scenario = 'BOOKING'
ORDER BY s.slot_number;
ROLLBACK;
