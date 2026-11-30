CREATE TABLE fixture_slot (
    run_id UUID NOT NULL,
    slot_number INTEGER NOT NULL,
    remaining INTEGER NOT NULL CHECK (remaining BETWEEN 0 AND 1),
    PRIMARY KEY (run_id, slot_number)
);

CREATE TABLE fixture_booking (
    run_id UUID NOT NULL,
    slot_number INTEGER NOT NULL,
    user_number INTEGER NOT NULL CHECK (user_number >= 1),
    PRIMARY KEY (run_id, slot_number),
    FOREIGN KEY (run_id, slot_number) REFERENCES fixture_slot (run_id, slot_number)
);

CREATE TABLE fixture_account (
    run_id UUID PRIMARY KEY,
    balance INTEGER NOT NULL CHECK (balance >= 0)
);

CREATE TABLE fixture_debit (
    run_id UUID NOT NULL REFERENCES fixture_account,
    request_key VARCHAR(40) NOT NULL,
    amount INTEGER NOT NULL CHECK (amount > 0),
    receipt UUID NOT NULL UNIQUE,
    PRIMARY KEY (run_id, request_key)
);
