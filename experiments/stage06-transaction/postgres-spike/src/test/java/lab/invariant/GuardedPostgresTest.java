package lab.invariant;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Objects;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.function.IntFunction;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.SpringBootConfiguration;
import org.springframework.boot.autoconfigure.EnableAutoConfiguration;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import static org.junit.jupiter.api.Assertions.*;

/** The protected cases from the Stage 6 archive, run against a disposable PostgreSQL 17 instance. */
@Testcontainers
@SpringBootTest(classes=GuardedPostgresTest.Config.class, webEnvironment=SpringBootTest.WebEnvironment.NONE)
class GuardedPostgresTest {
    @SpringBootConfiguration @EnableAutoConfiguration static class Config {}
    @Container @ServiceConnection static final PostgreSQLContainer<?> pg = new PostgreSQLContainer<>("postgres:17-alpine");
    @Autowired JdbcTemplate db;
    @Autowired PlatformTransactionManager manager;
    static final int WORKERS = 20, ROUNDS = 10;

    TransactionTemplate tx() {
        var transaction = new TransactionTemplate(manager);
        transaction.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
        transaction.setTimeout(30);
        return transaction;
    }

    int number(String query) {
        return Objects.requireNonNull(db.queryForObject(query, Integer.class));
    }

    void booking() {
        db.execute("DROP TABLE IF EXISTS booking, slot");
        db.execute("CREATE TABLE slot(id integer PRIMARY KEY, remaining integer NOT NULL CHECK (remaining >= 0))");
        db.update("INSERT INTO slot VALUES(1,1)");
        db.execute("CREATE TABLE booking(slot_id integer NOT NULL UNIQUE, user_id integer NOT NULL)");
    }

    void payment(boolean guarded) {
        assertTrue(guarded);
        db.execute("DROP TABLE IF EXISTS payment, account");
        db.execute("CREATE TABLE account(id integer PRIMARY KEY, balance integer NOT NULL)");
        db.update("INSERT INTO account VALUES(1,1000)");
        db.execute("CREATE TABLE payment(request_key text NOT NULL UNIQUE, amount integer NOT NULL, receipt text NOT NULL)");
    }

    <T> List<T> parallel(IntFunction<T> operation) throws Exception {
        var pool = Executors.newFixedThreadPool(WORKERS);
        var ready = new CyclicBarrier(WORKERS);
        List<Future<T>> futures = new ArrayList<>();
        try {
            for (int i = 0; i < WORKERS; i++) {
                int user = i;
                futures.add(pool.submit(() -> {
                    ready.await(25, TimeUnit.SECONDS);
                    return operation.apply(user);
                }));
            }
            List<T> responses = new ArrayList<>();
            for (var result : futures) responses.add(result.get(45, TimeUnit.SECONDS));
            return responses;
        } finally {
            pool.shutdownNow();
            assertTrue(pool.awaitTermination(40, TimeUnit.SECONDS), "All fixture workers should stop");
        }
    }

    @Test void bookingConcurrency() throws Exception {
        var spec = InvariantDslSpike.parse(InvariantDslSpike.HEADER + InvariantDslSpike.EXACT);
        for (int round = 0; round < ROUNDS; round++) {
            booking();
            assertEquals(1, number("SELECT remaining FROM slot"));
            assertEquals(0, number("SELECT count(*) FROM booking"));
            List<Integer> responses = parallel(user -> tx().execute(status -> {
                if (db.update("UPDATE slot SET remaining=remaining-1 WHERE id=1 AND remaining>0") != 1) return null;
                db.update("INSERT INTO booking VALUES(1,?)", user);
                return user;
            }));
            var users = db.queryForList("SELECT user_id FROM booking ORDER BY user_id", Integer.class);
            var successes = responses.stream().filter(Objects::nonNull).sorted().toList();
            var observation = new InvariantDslSpike.Outcome(users.size(), successes.size(), number("SELECT remaining FROM slot"),
                number("SELECT count(*) FROM booking WHERE slot_id<>1") == 0, users.equals(successes));
            assertEquals(InvariantDslSpike.Verdict.PASS, spec.evaluate(observation, InvariantDslSpike.REQUIRED));
            assertEquals(1, users.size());
        }
    }

    String fixedPayment(String key, int amount, String proposed, boolean fail) {
        return tx().execute(status -> {
            int inserted = db.update("INSERT INTO payment VALUES(?,?,?) ON CONFLICT (request_key) DO NOTHING", key, amount, proposed);
            if (inserted == 1) {
                db.update("UPDATE account SET balance=balance-? WHERE id=1", amount);
                if (fail) throw new IllegalStateException("fixture rollback");
                return proposed;
            }
            var existing = db.queryForMap("SELECT amount,receipt FROM payment WHERE request_key=?",key);
            if (((Number)existing.get("amount")).intValue() != amount) throw new IllegalArgumentException("payload mismatch");
            return (String)existing.get("receipt");
        });
    }

    @Test void paymentIdempotency() throws Exception {
        for (int round = 0; round < ROUNDS; round++) {
            payment(true);
            var receipts = parallel(user -> fixedPayment("demo-key",10,"receipt-"+user,false));
            assertEquals(1, number("SELECT count(*) FROM payment"));
            assertEquals(990, number("SELECT balance FROM account"));
            assertEquals(1, new HashSet<>(receipts).size());
            assertEquals(db.queryForObject("SELECT receipt FROM payment",String.class),receipts.getFirst());
            assertThrows(IllegalArgumentException.class, () -> fixedPayment("demo-key",11,"mismatch",false));
            assertEquals(990, number("SELECT balance FROM account"));
        }
    }

    @Test void rollbackThenRetry(){
        payment(true); assertThrows(IllegalStateException.class,()->fixedPayment("rollback",10,"r",true));
        assertEquals(0,number("SELECT count(*) FROM payment")); assertEquals(1000,number("SELECT balance FROM account"));
        assertEquals("retry",fixedPayment("rollback",10,"retry",false));
        assertEquals(1,number("SELECT count(*) FROM payment")); assertEquals(990,number("SELECT balance FROM account"));
    }
}
