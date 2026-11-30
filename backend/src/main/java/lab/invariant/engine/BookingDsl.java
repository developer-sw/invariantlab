package lab.invariant.engine;

import java.util.ArrayList;
import java.util.EnumSet;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/** v1 is the Stage 4 conjunction. v2 accepts either of two conjunctions. */
record BookingDsl(int parallelRequests, List<List<Clause>> alternatives) {
    static final int MAX_LENGTH = 4096;
    static final List<String> REQUIRED = List.of("EMPTY_SLOT", "ALL_REQUESTS_VALID", "NO_EXTERNAL_FAILURE");
    private static final Set<String> METADATA = Set.of("version", "scenario", "parallelRequests", "requires");

    enum Field {
        COMMITTED, SUCCESSES, REMAINING, SLOT_MATCH, WINNER_MATCH;

        boolean isBoolean() {
            return this == SLOT_MATCH || this == WINNER_MATCH;
        }
    }

    enum Op { EQ, LE, GE }

    record Clause(Field field, Op op, int threshold) {
        static Clause parse(String fieldName, String operator, String literal) {
            Field field;
            Op op;
            try {
                field = Field.valueOf(fieldName);
                op = Op.valueOf(operator);
            } catch (IllegalArgumentException unknown) {
                throw new IllegalArgumentException("Unsupported assertion field or operator");
            }
            if (field.isBoolean()) {
                require(op == Op.EQ && (literal.equals("true") || literal.equals("false")),
                        "Boolean fields require EQ and true or false");
                return new Clause(field, op, literal.equals("true") ? 1 : 0);
            }
            int threshold = parseInteger(literal);
            require(threshold <= 100, "Threshold exceeds 100");
            return new Clause(field, op, threshold);
        }

        boolean matches(OracleEngine.Outcome outcome) {
            int observed = switch (field) {
                case COMMITTED -> outcome.committed();
                case SUCCESSES -> outcome.successes();
                case REMAINING -> outcome.remaining();
                case SLOT_MATCH -> outcome.slotMatch() ? 1 : 0;
                case WINNER_MATCH -> outcome.winnerMatch() ? 1 : 0;
            };
            return switch (op) {
                case EQ -> observed == threshold;
                case LE -> observed <= threshold;
                case GE -> observed >= threshold;
            };
        }

        String render() {
            String value = field.isBoolean() ? Boolean.toString(threshold == 1) : Integer.toString(threshold);
            return field + " " + op + " " + value;
        }
    }

    BookingDsl {
        require(parallelRequests >= 2 && parallelRequests <= 100, "DSL request count must be 2–100");
        require(alternatives.size() == 1 || alternatives.size() == 2, "Expected one or two branches");
        alternatives = alternatives.stream().map(List::copyOf).toList();
        var uniqueBranches = new HashSet<Set<Clause>>();
        for (var branch : alternatives) {
            require(!branch.isEmpty(), "Every branch needs at least one assertion");
            var fields = EnumSet.noneOf(Field.class);
            for (Clause clause : branch) {
                require(fields.add(clause.field()), "Duplicate assertion field in a branch");
            }
            require(uniqueBranches.add(Set.copyOf(branch)), "Duplicate alternative");
        }
    }

    static BookingDsl parse(String source) {
        require(source != null && source.length() <= MAX_LENGTH, "Missing or oversized DSL");
        var metadata = new HashMap<String, String>();
        var branches = new HashMap<String, List<Clause>>();
        for (String line : source.lines().toList()) {
            if (line.isBlank()) continue;
            String[] pair = line.split("=", 2);
            require(pair.length == 2, "Expected key=value");
            String key = pair[0].strip();
            String value = pair[1].strip();
            if (Set.of("assert", "assert.1", "assert.2").contains(key)) {
                String[] parts = value.split(" +");
                require(parts.length == 3, "Expected FIELD OP VALUE");
                branches.computeIfAbsent(key, ignored -> new ArrayList<>())
                        .add(Clause.parse(parts[0], parts[1], parts[2]));
            } else {
                require(METADATA.contains(key), "Unknown DSL key");
                require(metadata.putIfAbsent(key, value) == null, "Duplicate DSL key");
            }
        }
        require(metadata.keySet().equals(METADATA), "Required metadata missing");
        require(metadata.get("scenario").equals("BOOKING"), "Unsupported scenario");
        var facts = new HashSet<String>();
        for (String fact : metadata.get("requires").split(",", -1)) {
            require(facts.add(fact.strip()), "Duplicate precondition");
        }
        require(facts.equals(Set.copyOf(REQUIRED)), "Booking requires all three declared preconditions");
        List<String> groups = switch (metadata.get("version")) {
            case "1" -> List.of("assert");
            case "2" -> List.of("assert.1", "assert.2");
            default -> throw new IllegalArgumentException("Unsupported DSL version");
        };
        require(branches.keySet().equals(Set.copyOf(groups)), "Missing or unexpected assertion group for version");
        return new BookingDsl(parseInteger(metadata.get("parallelRequests")), groups.stream().map(branches::get).toList());
    }

    String render() {
        var text = new StringBuilder("version=").append(alternatives.size()).append("\nscenario=BOOKING\nparallelRequests=");
        text.append(parallelRequests).append("\nrequires=").append(String.join(",", REQUIRED)).append('\n');
        for (int i = 0; i < alternatives.size(); i++) {
            String key = alternatives.size() == 1 ? "assert" : "assert." + (i + 1);
            for (Clause clause : alternatives.get(i)) {
                text.append(key).append('=').append(clause.render()).append('\n');
            }
        }
        return text.toString();
    }

    boolean accepts(OracleEngine.Outcome outcome) {
        return alternatives.stream().anyMatch(branch -> branch.stream().allMatch(clause -> clause.matches(outcome)));
    }

    private static int parseInteger(String value) {
        require(value.matches("0|[1-9][0-9]{0,2}"), "Expected unsigned decimal integer");
        return Integer.parseInt(value);
    }

    static void require(boolean condition, String message) {
        if (!condition) throw new IllegalArgumentException(message);
    }
}
