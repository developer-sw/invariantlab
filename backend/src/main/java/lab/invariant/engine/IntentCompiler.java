package lab.invariant.engine;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import org.springframework.stereotype.Service;

import java.util.Set;

import static lab.invariant.engine.BookingDsl.require;

/** Expand a separately confirmed compact booking policy into the existing oracle grammar. */
@Service
public class IntentCompiler {
    public record Result(String status, String candidate, OracleEngine.Validation validation) {
        static Result blocked(String status) { return new Result(status, null, null); }
    }

    private static final Set<String> REFERENCES = Set.of("EXACTLY_ONE", "AT_MOST_ONE", "NEEDS_CLARIFICATION", "UNSUPPORTED");
    private static final Set<String> POLICIES = Set.of("EXACTLY_ONE", "AT_MOST_ONE", "UNKNOWN");
    private static final Set<String> SCENARIOS = Set.of("BOOKING", "OTHER");
    private final OracleEngine engine;

    public IntentCompiler(OracleEngine engine) {
        this.engine = engine;
    }

    public Result compile(JsonNode request) {
        requireKeys(request, Set.of("extraction", "reference", "approvedRequests", "approved"));
        JsonNode raw = request.get("extraction");
        require(raw.isTextual() && raw.textValue().length() <= BookingDsl.MAX_LENGTH, "Expected compact extraction as a JSON string");
        String reference = symbol(request, "reference", REFERENCES);
        int approvedRequests = count(request, "approvedRequests");
        require(request.get("approved").isBoolean(), "approved must be a boolean");
        JsonNode extraction = OracleEngine.parseStrict(raw.textValue());
        requireKeys(extraction, Set.of("scenario", "policy", "requests"));
        String scenario = symbol(extraction, "scenario", SCENARIOS);
        String policy = symbol(extraction, "policy", POLICIES);
        int requests = count(extraction, "requests");

        if (scenario.equals("OTHER")) return Result.blocked("UNSUPPORTED");
        if (policy.equals("UNKNOWN") || requests < 2) return Result.blocked("NEEDS_CLARIFICATION");
        if (!policy.equals(reference) || requests != approvedRequests) return Result.blocked("CONFLICT");
        if (!request.get("approved").booleanValue()) return Result.blocked("APPROVAL_REQUIRED");

        var candidate = JsonNodeFactory.instance.objectNode().put("status", "READY").put("parallelRequests", requests);
        if (policy.equals("AT_MOST_ONE")) {
            candidate.putArray("alternatives").add(branch(true)).add(branch(false));
        } else {
            candidate.set("assertions", branch(true));
        }
        String serialized = candidate.toString();
        var validation = engine.validate(serialized, reference, approvedRequests);
        if (!validation.status().equals("MATCH_IN_BOUNDED_DOMAIN"))
            throw new IllegalStateException("Compiled booking template failed independent oracle validation");
        return new Result(validation.status(), serialized, validation);
    }

    private static ArrayNode branch(boolean booked) {
        var clauses = JsonNodeFactory.instance.arrayNode();
        clause(clauses, "COMMITTED", booked ? "1" : "0");
        clause(clauses, "SUCCESSES", booked ? "1" : "0");
        clause(clauses, "REMAINING", booked ? "0" : "1");
        clause(clauses, "SLOT_MATCH", "true");
        clause(clauses, "WINNER_MATCH", "true");
        return clauses;
    }

    private static void clause(ArrayNode clauses, String field, String value) {
        clauses.addObject().put("field", field).put("op", "EQ").put("value", value);
    }

    private static void requireKeys(JsonNode node, Set<String> names) {
        require(node != null && node.isObject() && node.size() == names.size() && names.stream().allMatch(node::has),
                "Missing or unknown compact protocol fields");
    }

    private static String symbol(JsonNode node, String key, Set<String> values) {
        JsonNode value = node.get(key);
        require(value.isTextual() && values.contains(value.textValue()), "Unknown or incorrectly typed " + key);
        return value.textValue();
    }

    private static int count(JsonNode node, String key) {
        JsonNode value = node.get(key);
        require(value.isIntegralNumber() && value.canConvertToInt() && value.intValue() >= 0 && value.intValue() <= 100,
                key + " must be an integer from 0 to 100");
        return value.intValue();
    }
}
