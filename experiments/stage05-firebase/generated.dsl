version=1
scenario=BOOKING
parallelRequests=20
requires=EMPTY_SLOT,ALL_REQUESTS_VALID,NO_EXTERNAL_FAILURE
assert=COMMITTED EQ 1
assert=SUCCESSES EQ 1
assert=REMAINING EQ 0
assert=SLOT_MATCH EQ true
assert=WINNER_MATCH EQ true

