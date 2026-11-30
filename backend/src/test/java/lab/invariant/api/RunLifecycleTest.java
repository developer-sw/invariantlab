package lab.invariant.api;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import lab.invariant.LocalPostgres;
import lab.invariant.db.FixtureService;
import lab.invariant.engine.OracleEngine;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

@Import(LocalPostgres.class)
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class RunLifecycleTest {
    private static final RunService.Request POINTS = new RunService.Request("POINTS", null, null, 2, true);

    @Autowired RunStore store;
    @Autowired FixtureService fixtures;
    @Autowired OracleEngine engine;
    @Autowired JdbcTemplate db;
    @Autowired PlatformTransactionManager transactions;

    @Test void retentionRemovesOnlyAgedTerminalReportsAndTheirFixtures() throws Exception {
        UUID points = completed("POINTS");
        UUID booking = completed("BOOKING");
        UUID recent = completed("POINTS");
        UUID active = UUID.randomUUID();
        store.enqueue(active, POINTS);
        // An active run is protected even if a stale finished_at value is present.
        for (UUID id : List.of(points, booking, active)) {
            db.update("UPDATE test_run SET finished_at=clock_timestamp()-interval '800 days' WHERE id=?", id);
        }
        assertThat(store.prune(0)).isZero();
        assertThat(store.prune(700)).isEqualTo(2);
        assertThat(store.prune(700)).isZero();
        for (UUID id : List.of(points, booking)) {
            assertThatThrownBy(() -> store.get(id)).isInstanceOf(ApiFailure.class);
        }
        assertThat(db.queryForObject("SELECT count(*) FROM fixture_booking WHERE run_id=?", Integer.class, booking)).isZero();
        assertThat(db.queryForObject("SELECT count(*) FROM fixture_slot WHERE run_id=?", Integer.class, booking)).isZero();
        assertThat(db.queryForObject("SELECT count(*) FROM fixture_debit WHERE run_id=?", Integer.class, points)).isZero();
        assertThat(db.queryForObject("SELECT count(*) FROM fixture_account WHERE run_id=?", Integer.class, points)).isZero();
        assertThat(store.get(recent).state()).isEqualTo("SUCCEEDED");
        assertThat(store.get(active).state()).isEqualTo("QUEUED");
        assertThat(db.queryForObject("SELECT balance FROM fixture_account WHERE run_id=?", Integer.class, recent)).isEqualTo(990);
    }

    @Test void retentionUsesBoundedBatchesAndRollsBackWithItsCaller() {
        db.update("""
                INSERT INTO test_run(id,scenario,approved_requests,state,finished_at)
                SELECT gen_random_uuid(),'POINTS',2,'CANCELLED',clock_timestamp()-interval '10000 days'
                FROM generate_series(1,101)
                """);
        new TransactionTemplate(transactions).executeWithoutResult(tx -> {
            assertThat(store.prune(9000)).isEqualTo(100);
            assertThat(store.prune(9000)).isOne();
            tx.setRollbackOnly();
        });
        assertThat(store.prune(9000)).isEqualTo(100);
        assertThat(store.prune(9000)).isOne();
        assertThat(store.prune(9000)).isZero();
    }

    @Test void saturationCancellationAndGracefulStopPreserveTerminalStates() throws Exception {
        var entered = new CountDownLatch(2);
        var halted = new CountDownLatch(1);
        var blocked = mock(FixtureService.class);
        when(blocked.run(any(), eq("POINTS"), eq(2))).thenAnswer(call -> {
            entered.countDown();
            if (!halted.await(20, TimeUnit.SECONDS)) throw new IllegalStateException("Test gate timed out");
            return Map.of("passed", true);
        });
        var service = new RunService(engine, blocked, store, 0);
        var ids = new ArrayList<UUID>();
        UUID unowned = UUID.randomUUID();
        store.enqueue(unowned, POINTS);
        try {
            for (int i = 0; i < 10; i++) ids.add(service.submit(POINTS).id());
            assertThat(entered.await(5, TimeUnit.SECONDS)).isTrue();
            int countBefore = db.queryForObject("SELECT count(*) FROM test_run", Integer.class);
            assertThatThrownBy(() -> service.submit(POINTS)).isInstanceOfSatisfying(ApiFailure.class,
                    failure -> assertThat(failure.status).isEqualTo(HttpStatus.TOO_MANY_REQUESTS));
            assertThat(db.queryForObject("SELECT count(*) FROM test_run", Integer.class)).isEqualTo(countBefore);
            assertThatThrownBy(() -> service.cancel(ids.getFirst())).isInstanceOfSatisfying(ApiFailure.class,
                    failure -> assertThat(failure.status).isEqualTo(HttpStatus.CONFLICT));
            for (int retry = 0; retry < 2; retry++) {
                assertThat(service.cancel(ids.get(2)).state()).isEqualTo("CANCELLED");
            }
            ids.add(service.submit(POINTS).id());
        } finally {
            service.close();
            halted.countDown();
        }
        assertThat(store.get(unowned).state()).isEqualTo("QUEUED");
        int afterShutdown = db.queryForObject("SELECT count(*) FROM test_run", Integer.class);
        assertThatThrownBy(() -> service.submit(POINTS)).isInstanceOfSatisfying(ApiFailure.class,
                failure -> assertThat(failure.status).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE));
        assertThat(db.queryForObject("SELECT count(*) FROM test_run", Integer.class)).isEqualTo(afterShutdown);
        assertThat(store.get(ids.remove(2)).state()).isEqualTo("CANCELLED");
        for (UUID id : ids) {
            store.finish(id, "PASS", Map.of());
            store.fail(id);
            var terminal = store.get(id);
            assertThat(terminal.state()).isEqualTo("FAILED");
            assertThat(terminal.error()).isEqualTo("Execution interrupted by service shutdown");
            assertThat(terminal.observation()).isNull();
        }
    }

    private UUID completed(String scenario) throws Exception {
        UUID id = UUID.randomUUID();
        var request = scenario.equals("POINTS") ? POINTS :
                new RunService.Request("BOOKING", LocalApiTest.EXACT, "EXACTLY_ONE", 20, true);
        store.enqueue(id, request);
        assertThat(store.start(id)).isTrue();
        store.finish(id, "PASS", fixtures.run(id, scenario, request.approvedRequests()));
        return id;
    }
}
