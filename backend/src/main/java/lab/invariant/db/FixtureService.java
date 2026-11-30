package lab.invariant.db;

import jakarta.annotation.PreDestroy;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.Callable;
import java.util.concurrent.CancellationException;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Future;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.function.IntFunction;

/** Only predefined fixture operations reach JDBC. Every row belongs to one generated run. */
@Service
public class FixtureService {
    private static final int MAX_REQUESTS = 20;
    private static final int SLOT = 1;
    private static final String DEBIT_KEY = "synthetic-debit";
    private final JdbcTemplate db;
    private final TransactionTemplate transaction;
    private final ThreadPoolExecutor workers = new ThreadPoolExecutor(
            MAX_REQUESTS, MAX_REQUESTS, 0, TimeUnit.SECONDS, new ArrayBlockingQueue<>(80),
            Thread.ofPlatform().daemon().name("fixture-worker-", 1).factory());

    public FixtureService(JdbcTemplate db, PlatformTransactionManager manager) {
        this.db = db;
        transaction = new TransactionTemplate(manager);
        transaction.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
        transaction.setTimeout(8);
    }

    public Map<String, Object> run(UUID id, String scenario, int count) {
        Objects.requireNonNull(id);
        if (count < 2 || count > MAX_REQUESTS) {
            throw new IllegalArgumentException("Fixture request count must be between 2 and 20");
        }
        return switch (scenario) {
            case "BOOKING" -> booking(id, count);
            case "POINTS" -> points(id, count);
            default -> throw new IllegalArgumentException("Unknown fixture scenario");
        };
    }

    private Map<String, Object> booking(UUID id, int count) {
        db.update("INSERT INTO fixture_slot (run_id, slot_number, remaining) VALUES (?, ?, 1)", id, SLOT);
        int initialRemaining = number("SELECT remaining FROM fixture_slot WHERE run_id=? AND slot_number=1", id);
        int initialCommitted = number("SELECT count(*) FROM fixture_booking WHERE run_id=?", id);
        var responses = parallel(count, user -> transaction.execute(tx -> {
            int acquired = db.update("""
                    UPDATE fixture_slot SET remaining=remaining-1
                    WHERE run_id=? AND slot_number=? AND remaining>0
                    """, id, SLOT);
            if (acquired == 0) return 0;
            db.update("INSERT INTO fixture_booking (run_id, slot_number, user_number) VALUES (?, ?, ?)", id, SLOT, user);
            return user;
        }));
        var bookings = db.query("""
                SELECT slot_number, user_number FROM fixture_booking WHERE run_id=? ORDER BY user_number
                """, (rs, row) -> new Booking(rs.getInt(1), rs.getInt(2)), id);
        var successfulUsers = responses.stream().filter(user -> user > 0).sorted().toList();
        var committedUsers = bookings.stream().map(Booking::user).toList();
        var facts = new ArrayList<String>();
        if (initialRemaining == 1 && initialCommitted == 0) facts.add("EMPTY_SLOT");
        // Request IDs are constructed as 1..count. Worker/connection failures throw before observation.
        facts.add("ALL_REQUESTS_VALID");
        facts.add("NO_EXTERNAL_FAILURE");
        var observation = new LinkedHashMap<String, Object>();
        observation.put("initialRemaining", initialRemaining);
        observation.put("initialCommitted", initialCommitted);
        observation.put("committed", bookings.size());
        observation.put("successes", successfulUsers.size());
        observation.put("remaining", number("SELECT remaining FROM fixture_slot WHERE run_id=? AND slot_number=1", id));
        observation.put("slotMatch", bookings.stream().allMatch(booking -> booking.slot() == SLOT));
        observation.put("winnerMatch", committedUsers.equals(successfulUsers));
        observation.put("committedUsers", committedUsers);
        observation.put("successfulUsers", successfulUsers);
        observation.put("facts", List.copyOf(facts));
        return observation;
    }

    private record Booking(int slot, int user) {}

    private Map<String, Object> points(UUID id, int count) {
        db.update("INSERT INTO fixture_account (run_id, balance) VALUES (?, 1000)", id);
        try {
            debit(id, 10, true);
            throw new IllegalStateException("Expected fixture rollback was missing");
        } catch (FixtureRollback expected) {
            // Read from a new transaction boundary below to verify what survived.
        }
        int rollbackBalance = balance(id);
        int rollbackCommitted = debitCount(id);
        var receipts = parallel(count, ignored -> debit(id, 10, false));
        boolean mismatchRejected = false;
        try {
            debit(id, 11, false);
        } catch (PayloadMismatch expected) {
            mismatchRejected = true;
        }
        var stored = db.query("""
                SELECT request_key, amount, receipt FROM fixture_debit WHERE run_id=?
                """, (rs, row) -> new Debit(rs.getString(1), rs.getInt(2), rs.getObject(3, UUID.class)), id);
        int balance = balance(id);
        int distinctReceipts = new HashSet<>(receipts).size();
        boolean receiptMatch = stored.size() == 1 && receipts.stream().allMatch(stored.getFirst().receipt()::equals);
        boolean payloadMatch = stored.size() == 1 && DEBIT_KEY.equals(stored.getFirst().key()) && stored.getFirst().amount() == 10;
        boolean passed = rollbackCommitted == 0 && rollbackBalance == 1000 && balance == 990
                && distinctReceipts == 1 && receiptMatch && payloadMatch && mismatchRejected;
        var observation = new LinkedHashMap<String, Object>();
        observation.put("rollbackBalance", rollbackBalance);
        observation.put("rollbackCommitted", rollbackCommitted);
        observation.put("committed", stored.size());
        observation.put("balance", balance);
        observation.put("returnedReceipts", receipts.size());
        observation.put("distinctReceipts", distinctReceipts);
        observation.put("receiptMatch", receiptMatch);
        observation.put("payloadMatch", payloadMatch);
        observation.put("payloadMismatchRejected", mismatchRejected);
        observation.put("passed", passed);
        observation.put("verdict", passed ? "PASS" : "FAIL");
        return observation;
    }

    private record Debit(String key, int amount, UUID receipt) {}
    private static final class FixtureRollback extends RuntimeException {}
    private static final class PayloadMismatch extends RuntimeException {}

    private UUID debit(UUID id, int amount, boolean rollback) {
        return transaction.execute(tx -> {
            UUID proposed = UUID.randomUUID();
            int inserted = db.update("""
                    INSERT INTO fixture_debit (run_id, request_key, amount, receipt) VALUES (?, ?, ?, ?)
                    ON CONFLICT (run_id, request_key) DO NOTHING
                    """, id, DEBIT_KEY, amount, proposed);
            if (inserted == 1) {
                if (db.update("UPDATE fixture_account SET balance=balance-? WHERE run_id=? AND balance>=?", amount, id, amount) != 1) {
                    throw new IllegalStateException("Insufficient fixture funds");
                }
                if (rollback) throw new FixtureRollback();
                return proposed;
            }
            // READ COMMITTED takes a fresh snapshot for this statement after ON CONFLICT waits.
            return db.queryForObject("SELECT amount, receipt FROM fixture_debit WHERE run_id=? AND request_key=?",
                    (rs, row) -> {
                        if (rs.getInt(1) != amount) throw new PayloadMismatch();
                        return rs.getObject(2, UUID.class);
                    }, id, DEBIT_KEY);
        });
    }

    private int number(String sql, UUID id) {
        return Objects.requireNonNull(db.queryForObject(sql, Integer.class, id));
    }

    private int balance(UUID id) {
        return number("SELECT balance FROM fixture_account WHERE run_id=?", id);
    }

    private int debitCount(UUID id) {
        return number("SELECT count(*) FROM fixture_debit WHERE run_id=?", id);
    }

    private <T> List<T> parallel(int count, IntFunction<T> operation) {
        var jobs = new ArrayList<Callable<T>>(count);
        for (int request = 1; request <= count; request++) {
            int requestId = request;
            jobs.add(() -> operation.apply(requestId));
        }
        try {
            List<Future<T>> futures = workers.invokeAll(jobs, 20, TimeUnit.SECONDS);
            var responses = new ArrayList<T>(count);
            for (var future : futures) responses.add(future.get());
            return responses;
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("Fixture execution interrupted", interrupted);
        } catch (CancellationException expired) {
            throw new IllegalStateException("Fixture operation deadline exceeded", expired);
        } catch (ExecutionException failed) {
            throw new IllegalStateException("Fixture transaction failed", failed.getCause());
        }
    }

    @PreDestroy
    public void close() {
        workers.shutdownNow();
    }
}
