package lab.invariant.api;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

@Repository
class RunStore {
    record Snapshot(UUID id, String scenario, String state, String verdict, JsonNode observation,
                    String error, String candidate, String policy, int approvedRequests,
                    Instant createdAt, Instant startedAt, Instant finishedAt, Instant deadline) {}

    private final JdbcTemplate db;
    private final ObjectMapper json;
    private final NamedParameterJdbcTemplate named;

    RunStore(JdbcTemplate db, ObjectMapper json) {
        this.db = db;
        this.json = json;
        this.named = new NamedParameterJdbcTemplate(db);
    }

    void enqueue(UUID id, RunService.Request request) {
        db.update("""
                INSERT INTO test_run(id,scenario,candidate,policy,approved_requests,state)
                VALUES(?,?,?,?,?,'QUEUED')
                """, id, request.scenario(), request.candidate(), request.policy(), request.approvedRequests());
    }

    void removeRejected(UUID id) {
        db.update("DELETE FROM test_run WHERE id=? AND state='QUEUED'", id);
    }

    boolean start(UUID id) {
        return db.update("""
                UPDATE test_run SET state='RUNNING', started_at=clock_timestamp()
                WHERE id=? AND state='QUEUED' AND deadline>clock_timestamp()
                """, id) == 1;
    }

    void finish(UUID id, String verdict, Map<String,Object> observation) throws JsonProcessingException {
        db.update("""
                UPDATE test_run SET state='SUCCEEDED',verdict=?,observation=CAST(? AS jsonb),
                                    finished_at=clock_timestamp()
                WHERE id=? AND state='RUNNING' AND deadline>clock_timestamp()
                """, verdict, json.writeValueAsString(observation), id);
    }

    void fail(UUID id) {
        db.update("""
                UPDATE test_run SET state='FAILED',verdict='ERROR',error='Fixture execution failed',
                    finished_at=clock_timestamp() WHERE id=? AND state IN ('QUEUED','RUNNING')
                """, id);
    }

    void interruptOwned(List<UUID> ids) {
        if (ids.isEmpty()) return;
        named.update("""
                UPDATE test_run SET state='FAILED',verdict='ERROR',error='Execution interrupted by service shutdown',
                                    finished_at=clock_timestamp()
                WHERE id IN (:ids) AND state IN ('QUEUED','RUNNING')
                """, Map.of("ids", ids));
    }

    /** Remove a bounded batch of finished reports and their private fixtures atomically. */
    @Transactional
    public int prune(int days) {
        if (days < 1) return 0;
        var ids = db.queryForList("""
                SELECT id FROM test_run
                WHERE state IN ('SUCCEEDED','FAILED','CANCELLED')
                  AND finished_at < clock_timestamp() - (? * interval '1 day')
                ORDER BY finished_at, id LIMIT 100 FOR UPDATE SKIP LOCKED
                """, UUID.class, days);
        if (ids.isEmpty()) return 0;
        var batch = Map.of("ids", ids);
        named.update("DELETE FROM fixture_booking WHERE run_id IN (:ids)", batch);
        named.update("DELETE FROM fixture_slot WHERE run_id IN (:ids)", batch);
        named.update("DELETE FROM fixture_debit WHERE run_id IN (:ids)", batch);
        named.update("DELETE FROM fixture_account WHERE run_id IN (:ids)", batch);
        return named.update("DELETE FROM test_run WHERE id IN (:ids)", batch);
    }

    boolean cancelQueued(UUID id) {
        return db.update("""
                UPDATE test_run SET state='CANCELLED',finished_at=clock_timestamp()
                WHERE id=? AND state='QUEUED'
                """, id) == 1;
    }

    List<UUID> expire() {
        return db.queryForList("""
                UPDATE test_run SET state='FAILED',verdict='ERROR',error='Execution deadline exceeded',
                                    finished_at=clock_timestamp()
                WHERE state IN ('QUEUED','RUNNING') AND deadline<=clock_timestamp() RETURNING id
                """, UUID.class);
    }

    Snapshot get(UUID id) {
        var rows = db.query("SELECT * FROM test_run WHERE id=?", (rs, row) -> new Snapshot(
            rs.getObject("id", UUID.class), rs.getString("scenario"), rs.getString("state"),
            rs.getString("verdict"), parseObservation(rs.getString("observation")), rs.getString("error"),
            rs.getString("candidate"), rs.getString("policy"), rs.getInt("approved_requests"),
            instant(rs.getTimestamp("created_at")), instant(rs.getTimestamp("started_at")),
            instant(rs.getTimestamp("finished_at")), instant(rs.getTimestamp("deadline"))), id);
        if (rows.isEmpty()) throw new ApiFailure(HttpStatus.NOT_FOUND, "Run not found");
        return rows.getFirst();
    }

    private static Instant instant(Timestamp timestamp) {
        return timestamp == null ? null : timestamp.toInstant();
    }

    private JsonNode parseObservation(String source) {
        if (source == null) return null;
        try {
            return json.readTree(source);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("Unreadable stored observation", e);
        }
    }
}
