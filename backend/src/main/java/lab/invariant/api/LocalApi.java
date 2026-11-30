package lab.invariant.api;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import lab.invariant.engine.OracleEngine;
import lab.invariant.engine.IntentCompiler;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api")
class LocalApi {
    record Scenario(String id, String label) {}
    record SpecRequest(String candidate, String policy, Integer approvedRequests) {}
    private final OracleEngine engine;
    private final IntentCompiler intents;
    private final RunService runs;
    private final RunStore store;
    private final ObjectMapper json;

    LocalApi(OracleEngine engine, IntentCompiler intents, RunService runs, RunStore store, ObjectMapper json) {
        this.engine = engine;
        this.intents = intents;
        this.runs = runs;
        this.store = store;
        this.json = json;
    }

    @GetMapping("/scenarios")
    List<Scenario> scenarios() {
        return List.of(new Scenario("BOOKING", "Single-slot booking"), new Scenario("POINTS", "Idempotent points debit"));
    }

    @PostMapping(value="/specs/validate", consumes=MediaType.APPLICATION_JSON_VALUE)
    OracleEngine.Validation validate(HttpServletRequest body) throws IOException {
        SpecRequest spec = read(body, SpecRequest.class);
        if (spec.approvedRequests() == null || spec.approvedRequests() < 2 || spec.approvedRequests() > 100)
            throw new IllegalArgumentException("Approve between 2 and 100 requests for validation");
        return engine.validate(spec.candidate(), spec.policy(), spec.approvedRequests());
    }

    @PostMapping(value="/intents/compile", consumes=MediaType.APPLICATION_JSON_VALUE)
    IntentCompiler.Result compile(HttpServletRequest body) throws IOException {
        return intents.compile(read(body, JsonNode.class));
    }

    @PostMapping(value="/runs", consumes=MediaType.APPLICATION_JSON_VALUE)
    @ResponseStatus(HttpStatus.ACCEPTED)
    RunService.Accepted submit(HttpServletRequest body) throws IOException {
        return runs.submit(read(body, RunService.Request.class));
    }

    @GetMapping({"/runs/{id}", "/runs/{id}/report"})
    RunStore.Snapshot report(@PathVariable UUID id) {
        return store.get(id);
    }

    @PostMapping("/runs/{id}/cancel")
    RunStore.Snapshot cancel(@PathVariable UUID id) {
        return runs.cancel(id);
    }

    private <T> T read(HttpServletRequest request, Class<T> type) throws IOException {
        byte[] bytes = request.getInputStream().readNBytes(16_385);
        if (bytes.length > 16_384) throw new ApiFailure(HttpStatus.PAYLOAD_TOO_LARGE, "Request exceeds 16 KiB");
        T result = json.readValue(bytes, type);
        if (result == null) throw new IllegalArgumentException("Expected a JSON object");
        return result;
    }

    @ExceptionHandler(IllegalArgumentException.class)
    @ResponseStatus(HttpStatus.BAD_REQUEST)
    Map<String,String> badInput(IllegalArgumentException e) {
        return Map.of("error", e.getMessage() == null ? "Invalid input" : e.getMessage());
    }

    @ExceptionHandler(JsonProcessingException.class)
    @ResponseStatus(HttpStatus.BAD_REQUEST)
    Map<String,String> malformed() {
        return Map.of("error", "Invalid JSON, duplicate key, unknown field, or incorrect field type");
    }

    @ExceptionHandler(ApiFailure.class)
    ResponseEntity<Map<String,String>> failure(ApiFailure e) {
        return ResponseEntity.status(e.status).body(Map.of("error", e.getMessage()));
    }

    @ExceptionHandler(DataAccessException.class)
    @ResponseStatus(HttpStatus.SERVICE_UNAVAILABLE)
    Map<String,String> databaseUnavailable() {
        return Map.of("error", "Local run database is unavailable");
    }
}
