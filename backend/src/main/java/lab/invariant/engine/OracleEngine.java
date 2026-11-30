package lab.invariant.engine;

import com.fasterxml.jackson.core.JsonFactory;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.StreamReadConstraints;
import com.fasterxml.jackson.core.StreamReadFeature;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.TreeSet;

import static lab.invariant.engine.BookingDsl.require;

@Service
public class OracleEngine {
    public record Outcome(int committed, int successes, int remaining, boolean slotMatch, boolean winnerMatch) {}
    public record Witness(Outcome observation, String expectedVerdict, String candidateVerdict,
                          List<String> violatedFields, List<List<String>> candidateViolationsByBranch) {}
    public record Validation(String status, int falseAccept, int falseReject, Witness witness, String dsl,
                             String policyVersion, int comparedStates) {}

    private enum Policy {
        EXACTLY_ONE, AT_MOST_ONE;

        static Policy read(String name) {
            require("EXACTLY_ONE".equals(name) || "AT_MOST_ONE".equals(name), "Unknown booking policy");
            return valueOf(name);
        }

        // These conditions are independent of the candidate's assertions.
        List<String> violations(Outcome observed) {
            var violations = new ArrayList<String>();
            boolean allowEmpty = this == AT_MOST_ONE && observed.committed() == 0;
            if (observed.committed() != (allowEmpty ? 0 : 1)) violations.add("COMMITTED");
            if (observed.successes() != (allowEmpty ? 0 : 1)) violations.add("SUCCESSES");
            if (observed.remaining() != (allowEmpty ? 1 : 0)) violations.add("REMAINING");
            if (!observed.slotMatch()) violations.add("SLOT_MATCH");
            if (!observed.winnerMatch()) violations.add("WINNER_MATCH");
            return List.copyOf(violations);
        }
    }

    private static final ObjectMapper JSON = new ObjectMapper(JsonFactory.builder()
            .enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION)
            .streamReadConstraints(StreamReadConstraints.builder().maxNestingDepth(5).build())
            .build()).enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS);
    private static final Set<String> SPEC_KEYS = Set.of("status", "parallelRequests", "assertions");
    private static final Set<String> V2_KEYS = Set.of("status", "parallelRequests", "alternatives");
    private static final Set<String> CLAUSE_KEYS = Set.of("field", "op", "value");
    private static final List<Integer> COUNTS = List.of(0, 1, 2, 3);
    private static final List<Integer> CAPACITIES = List.of(-1, 0, 1, 2);
    private static final List<Outcome> DOMAIN = buildDomain(COUNTS, COUNTS, CAPACITIES);

    public Validation validate(String candidate, String policy, int approvedRequests) {
        Policy reference = Policy.read(policy);
        require(approvedRequests >= 2 && approvedRequests <= 100, "Booking validation supports 2–100 requests");
        require(candidate != null && candidate.length() <= BookingDsl.MAX_LENGTH, "Missing or oversized candidate");
        JsonNode root = parseStrict(candidate);
        return validateCandidate(root, reference, approvedRequests);
    }

    static JsonNode parseStrict(String source) {
        try {
            return JSON.readTree(source);
        } catch (JsonProcessingException invalid) {
            throw new IllegalArgumentException("Malformed candidate JSON, duplicate key or trailing content");
        }
    }

    private Validation validateCandidate(JsonNode root, Policy reference, int approvedRequests) {
        boolean hasAlternatives = root != null && root.has("alternatives");
        checkKeys(root, hasAlternatives ? V2_KEYS : SPEC_KEYS);
        String status = text(root, "status");
        JsonNode count = root.get("parallelRequests");
        require(count.isIntegralNumber() && count.canConvertToInt(), "parallelRequests must be an integer");
        if ("NEEDS_CLARIFICATION".equals(status) || "UNSUPPORTED".equals(status)) {
            require(!hasAlternatives && count.intValue() == 0 && root.get("assertions").isArray()
                    && root.get("assertions").isEmpty(), "A blocked candidate must have zero requests and no assertions");
            return new Validation(status, 0, 0, null, null, reference.name() + "/v1", 0);
        }
        require("READY".equals(status), "Unknown candidate status");
        require(count.intValue() == approvedRequests, "Candidate request count differs from approval");
        var branches = new ArrayList<List<BookingDsl.Clause>>();
        if (hasAlternatives) {
            JsonNode alternatives = root.get("alternatives");
            require(alternatives.isArray() && alternatives.size() == 2, "v2 requires two alternative branches");
            for (JsonNode branch : alternatives) branches.add(readBranch(branch));
        } else {
            branches.add(readBranch(root.get("assertions")));
        }
        return compare(new BookingDsl(approvedRequests, branches), reference);
    }

    private static List<BookingDsl.Clause> readBranch(JsonNode assertions) {
        require(assertions.isArray() && assertions.size() >= 1 && assertions.size() <= 5,
                "Each branch requires one to five assertions");
        var clauses = new ArrayList<BookingDsl.Clause>();
        for (JsonNode item : assertions) {
            checkKeys(item, CLAUSE_KEYS);
            clauses.add(BookingDsl.Clause.parse(text(item, "field"), text(item, "op"), text(item, "value")));
        }
        return clauses;
    }

    /** Evaluate the approved rule and independent policy on the full, unclamped DB observation. */
    public String evaluate(String dsl, String policy, Outcome outcome, Set<String> observedFacts) {
        var spec = BookingDsl.parse(dsl);
        var reference = Policy.read(policy);
        Objects.requireNonNull(outcome, "Outcome required");
        Objects.requireNonNull(observedFacts, "Observed facts required");
        if (!observedFacts.containsAll(BookingDsl.REQUIRED)) return "NOT_APPLICABLE";
        return spec.accepts(outcome) && reference.violations(outcome).isEmpty() ? "PASS" : "FAIL";
    }

    private static Validation compare(BookingDsl spec, Policy reference) {
        int falseAccept = 0;
        int falseReject = 0;
        Witness first = null;
        List<Outcome> domain = comparisonDomain(spec);
        for (Outcome observation : domain) {
            List<String> violations = reference.violations(observation);
            boolean expected = violations.isEmpty();
            boolean actual = spec.accepts(observation);
            if (expected == actual) continue;
            if (actual) falseAccept++;
            else falseReject++;
            if (first == null) {
                var branchViolations = spec.alternatives().stream().map(branch -> branch.stream()
                            .filter(clause -> !clause.matches(observation))
                            .map(clause -> clause.field().name()).toList()).toList();
                List<String> fields = actual ? violations : branchViolations.stream().flatMap(List::stream).distinct().toList();
                first = new Witness(observation, expected ? "PASS" : "FAIL", actual ? "PASS" : "FAIL", fields, branchViolations);
            }
        }
        String status = first == null ? "MATCH_IN_BOUNDED_DOMAIN" : "REJECTED_ORACLE";
        return new Validation(status, falseAccept, falseReject, first, spec.render(), reference.name() + "/v1", domain.size());
    }

    private static String text(JsonNode node, String key) {
        require(node.get(key).isTextual(), "Expected a string for " + key);
        return node.get(key).textValue();
    }

    private static void checkKeys(JsonNode node, Set<String> required) {
        require(node != null && node.isObject() && node.size() == required.size()
                && required.stream().allMatch(node::has), "Missing or unexpected candidate fields");
    }

    // v2 can hide a whole extra branch behind a threshold outside the Stage 4 domain.
    // Include each threshold and its adjacent integer representatives. Row and response counts are nonnegative.
    private static List<Outcome> comparisonDomain(BookingDsl spec) {
        if (spec.alternatives().size() == 1) return DOMAIN;
        var committed = new TreeSet<>(COUNTS);
        var successes = new TreeSet<>(COUNTS);
        var remaining = new TreeSet<>(CAPACITIES);
        for (var branch : spec.alternatives()) {
            for (var clause : branch) {
                if (clause.field().isBoolean()) continue;
                var values = switch (clause.field()) {
                    case COMMITTED -> committed;
                    case SUCCESSES -> successes;
                    case REMAINING -> remaining;
                    default -> throw new IllegalStateException("Expected a numeric field");
                };
                for (int value = clause.threshold() - 1; value <= clause.threshold() + 1; value++) {
                    if (value >= 0 || clause.field() == BookingDsl.Field.REMAINING) values.add(value);
                }
            }
        }
        return buildDomain(committed, successes, remaining);
    }

    private static List<Outcome> buildDomain(Iterable<Integer> counts, Iterable<Integer> responses,
                                             Iterable<Integer> capacities) {
        var states = new ArrayList<Outcome>(256);
        for (int committed : counts) {
            for (int successes : responses) {
                for (int remaining : capacities) {
                    for (boolean slot : List.of(false, true)) {
                        for (boolean winner : List.of(false, true)) {
                            states.add(new Outcome(committed, successes, remaining, slot, winner));
                        }
                    }
                }
            }
        }
        return List.copyOf(states);
    }
}
