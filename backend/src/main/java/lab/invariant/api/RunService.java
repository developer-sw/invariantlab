package lab.invariant.api;

import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.*;
import java.util.stream.Collectors;
import lab.invariant.db.FixtureService;
import lab.invariant.engine.OracleEngine;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

@Service
class RunService {
    record Request(String scenario, String candidate, String policy, Integer approvedRequests, Boolean approved) {}
    record Accepted(UUID id, String state) {}

    private static final Logger LOG = LoggerFactory.getLogger(RunService.class);
    private final ThreadPoolExecutor pool = new ThreadPoolExecutor(2, 2, 0, TimeUnit.SECONDS,
            new ArrayBlockingQueue<>(8), Thread.ofPlatform().name("invariant-run-", 0).factory());
    private final ScheduledExecutorService timer = Executors.newSingleThreadScheduledExecutor(
            Thread.ofPlatform().name("invariant-deadlines").factory());
    private final ConcurrentMap<UUID, FutureTask<Void>> tasks = new ConcurrentHashMap<>();
    private final OracleEngine engine;
    private final FixtureService fixtures;
    private final RunStore store;
    private final int retentionDays;
    private boolean closed;

    RunService(OracleEngine engine, FixtureService fixtures, RunStore store,
               @Value("${invariantlab.history.retention-days:0}") int retentionDays) {
        if (retentionDays < 0) throw new IllegalArgumentException("Retention days must be zero or greater");
        this.engine = engine;
        this.fixtures = fixtures;
        this.store = store;
        this.retentionDays = retentionDays;
    }

    @PostConstruct
    void startTimer() {
        timer.scheduleWithFixedDelay(() -> {
            try {
                for (UUID id : store.expire()) stopTask(id);
            } catch (RuntimeException failure) {
                LOG.warn("Run deadline check failed ({})", failure.getClass().getSimpleName());
            }
        }, 1, 1, TimeUnit.SECONDS);
        if (retentionDays > 0) {
            timer.scheduleWithFixedDelay(() -> {
                try {
                    store.prune(retentionDays);
                } catch (RuntimeException failure) {
                    LOG.warn("Run retention check failed ({})", failure.getClass().getSimpleName());
                }
            }, 1, 60, TimeUnit.SECONDS);
        }
    }

    Accepted submit(Request request) {
        if (!Boolean.TRUE.equals(request.approved()) || request.approvedRequests() == null
                || request.approvedRequests() < 2 || request.approvedRequests() > 20) {
            throw new IllegalArgumentException("Approve a request count between 2 and 20");
        }
        String dsl = validateForRun(request);
        UUID id = UUID.randomUUID();
        var task = new FutureTask<Void>(() -> {
            try {
                if (store.start(id)) {
                    var observation = new LinkedHashMap<>(fixtures.run(id, request.scenario(), request.approvedRequests()));
                    String verdict = verdict(request, dsl, observation);
                    store.finish(id, verdict, observation);
                }
            } catch (Exception failure) {
                LOG.warn("Run {} failed ({})", id, failure.getClass().getSimpleName());
                store.fail(id);
            } finally {
                tasks.remove(id);
            }
            return null;
        });
        register(id, request, task);
        return new Accepted(id, "QUEUED");
    }

    // Serialize admission with the shutdown snapshot so an accepted run has a live owner.
    private synchronized void register(UUID id, Request request, FutureTask<Void> task) {
        if (closed) throw new ApiFailure(HttpStatus.SERVICE_UNAVAILABLE, "Local execution service is stopping");
        store.enqueue(id, request);
        tasks.put(id, task);
        try {
            pool.execute(task);
        } catch (RejectedExecutionException full) {
            tasks.remove(id);
            store.removeRejected(id);
            throw new ApiFailure(HttpStatus.TOO_MANY_REQUESTS, "Local execution queue is full");
        }
    }

    private String validateForRun(Request request) {
        if ("POINTS".equals(request.scenario())) {
            if (request.candidate() != null || request.policy() != null)
                throw new IllegalArgumentException("Points uses the fixed synthetic protocol");
            return null;
        }
        if (!"BOOKING".equals(request.scenario())) throw new IllegalArgumentException("Unknown scenario");
        var result = engine.validate(request.candidate(), request.policy(), request.approvedRequests());
        if (!"MATCH_IN_BOUNDED_DOMAIN".equals(result.status()))
            throw new IllegalArgumentException("Candidate did not match the approved policy");
        return result.dsl();
    }

    private String verdict(Request request, String dsl, Map<String,Object> observation) {
        if ("POINTS".equals(request.scenario())) {
            return ((Boolean) observation.get("passed")) ? "PASS" : "FAIL";
        }
        var outcome = new OracleEngine.Outcome(
                ((Number) observation.get("committed")).intValue(), ((Number) observation.get("successes")).intValue(),
                ((Number) observation.get("remaining")).intValue(), (Boolean) observation.get("slotMatch"),
                (Boolean) observation.get("winnerMatch"));
        var facts = (Collection<?>) observation.get("facts");
        Set<String> observedFacts = facts.stream().map(String.class::cast).collect(Collectors.toUnmodifiableSet());
        String actual = engine.evaluate(dsl, request.policy(), outcome, observedFacts);
        // Negative control: replay this run's acknowledgements through a faulty index conversion.
        // Neither the SQL rows nor the measured fixture verdict are modified.
        var acknowledgements = (List<?>) observation.get("successfulUsers");
        var offsets = acknowledgements.stream().map(value -> ((Number) value).intValue() - 1).toList();
        boolean winnersMatch = offsets.equals(observation.get("committedUsers"));
        var replay = new OracleEngine.Outcome(outcome.committed(), outcome.successes(), outcome.remaining(),
                outcome.slotMatch(), winnersMatch);
        observation.put("reportingControl", Map.of(
                "source", "Read-only replay of this run with a seeded zero-based user-ID conversion",
                "successfulUsers", offsets, "winnerMatch", winnersMatch,
                "verdict", engine.evaluate(dsl, request.policy(), replay, observedFacts)));
        return actual;
    }

    RunStore.Snapshot cancel(UUID id) {
        if (store.cancelQueued(id)) stopTask(id);
        var current = store.get(id);
        if (!"CANCELLED".equals(current.state()))
            throw new ApiFailure(HttpStatus.CONFLICT, "Cancellation is available while the run is queued");
        return current;
    }

    private void stopTask(UUID id) {
        var task = tasks.remove(id);
        if (task != null) {
            task.cancel(true);
            pool.remove(task);
        }
    }

    @PreDestroy
    synchronized void close() {
        if (closed) return;
        closed = true;
        timer.shutdownNow();
        var owned = List.copyOf(tasks.keySet());
        try {
            store.interruptOwned(owned);
        } finally {
            for (UUID id : owned) stopTask(id);
            pool.shutdownNow();
        }
    }
}
