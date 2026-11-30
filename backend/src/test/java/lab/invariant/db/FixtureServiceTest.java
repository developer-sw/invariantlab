package lab.invariant.db;

import org.junit.jupiter.api.RepeatedTest;
import lab.invariant.LocalPostgres;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;

import java.util.List;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

@Import(LocalPostgres.class)
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.NONE)
class FixtureServiceTest {
    @Autowired FixtureService fixtures;
    @Autowired JdbcTemplate db;

    @RepeatedTest(10)
    void concurrentRequestsCommitExactlyOneBooking() {
        UUID id = UUID.randomUUID();
        var observed = fixtures.run(id, "BOOKING", 20);
        assertEquals(1, observed.get("initialRemaining"));
        assertEquals(0, observed.get("initialCommitted"));
        assertEquals(1, observed.get("committed"));
        assertEquals(1, observed.get("successes"));
        assertEquals(0, observed.get("remaining"));
        assertEquals(true, observed.get("slotMatch"));
        assertEquals(true, observed.get("winnerMatch"));
        assertEquals(List.of("EMPTY_SLOT", "ALL_REQUESTS_VALID", "NO_EXTERNAL_FAILURE"), observed.get("facts"));
        assertEquals(db.queryForList("SELECT user_number FROM fixture_booking WHERE run_id=?", Integer.class, id),
                observed.get("successfulUsers"));
    }

    @RepeatedTest(10)
    void retryAfterRollbackReturnsOneReceiptAndRejectsChangedPayload() {
        UUID id = UUID.randomUUID();
        var observed = fixtures.run(id, "POINTS", 20);
        assertEquals(0, observed.get("rollbackCommitted"));
        assertEquals(1000, observed.get("rollbackBalance"));
        assertEquals(1, observed.get("committed"));
        assertEquals(990, observed.get("balance"));
        assertEquals(20, observed.get("returnedReceipts"));
        assertEquals(1, observed.get("distinctReceipts"));
        assertEquals(true, observed.get("receiptMatch"));
        assertEquals(true, observed.get("payloadMatch"));
        assertEquals(true, observed.get("payloadMismatchRejected"));
        assertEquals("PASS", observed.get("verdict"));
        assertEquals(10, db.queryForObject("SELECT amount FROM fixture_debit WHERE run_id=?", Integer.class, id));
    }

    @Test
    void repeatedRunIdCannotOverwriteCommittedFixture() {
        UUID id = UUID.randomUUID();
        fixtures.run(id, "BOOKING", 2);
        assertThrows(DuplicateKeyException.class, () -> fixtures.run(id, "BOOKING", 2));
        assertEquals(1, db.queryForObject("SELECT count(*) FROM fixture_booking WHERE run_id=?", Integer.class, id));
    }
}
