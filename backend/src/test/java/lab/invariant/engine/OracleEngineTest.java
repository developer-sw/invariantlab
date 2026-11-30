package lab.invariant.engine;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import java.util.HashSet;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.*;

class OracleEngineTest {
    private static final String EXACT = """
            {"status":"READY","parallelRequests":20,"assertions":[
              {"field":"COMMITTED","op":"EQ","value":"1"},
              {"field":"SUCCESSES","op":"EQ","value":"1"},
              {"field":"REMAINING","op":"EQ","value":"0"},
              {"field":"SLOT_MATCH","op":"EQ","value":"true"},
              {"field":"WINNER_MATCH","op":"EQ","value":"true"}]}
            """;
    private static final Set<String> FACTS = Set.copyOf(BookingDsl.REQUIRED);
    private static final OracleEngine.Outcome GOOD = new OracleEngine.Outcome(1, 1, 0, true, true);
    private final OracleEngine engine = new OracleEngine();

    private static String atMostCandidate(String secondBranch) {
        String one = EXACT.substring(EXACT.indexOf('['), EXACT.lastIndexOf(']') + 1);
        return "{\"status\":\"READY\",\"parallelRequests\":20,\"alternatives\":[" + one + "," + secondBranch + "]}";
    }

    private static final String ZERO = """
            [{"field":"COMMITTED","op":"EQ","value":"0"},
             {"field":"SUCCESSES","op":"EQ","value":"0"},
             {"field":"REMAINING","op":"EQ","value":"1"},
             {"field":"SLOT_MATCH","op":"EQ","value":"true"},
             {"field":"WINNER_MATCH","op":"EQ","value":"true"}]
            """.strip();

    @Test
    void exactCandidateAndItsDslAgreeWithTheReferenceOnTheStageFourDomain() {
        var validation = engine.validate(EXACT, "EXACTLY_ONE", 20);
        assertEquals("MATCH_IN_BOUNDED_DOMAIN", validation.status());
        assertEquals(256, validation.comparedStates());
        assertEquals(0, validation.falseAccept());
        assertEquals(0, validation.falseReject());
        assertNull(validation.witness());
        assertEquals("EXACTLY_ONE/v1", validation.policyVersion());
        assertEquals(validation.dsl(), BookingDsl.parse(validation.dsl()).render());
        assertEquals("PASS", engine.evaluate(validation.dsl(), "EXACTLY_ONE", GOOD, FACTS));
        var outsideDomain = new OracleEngine.Outcome(20, 20, -19, true, true);
        assertEquals("FAIL", engine.evaluate(validation.dsl(), "EXACTLY_ONE", outsideDomain, FACTS));
    }

    @Test
    void consistentZeroBookingIsAFalseRejectUnderAtMostOne() {
        var validation = engine.validate(EXACT, "AT_MOST_ONE", 20);
        assertEquals("REJECTED_ORACLE", validation.status());
        assertEquals(0, validation.falseAccept());
        assertEquals(1, validation.falseReject());
        assertEquals(new OracleEngine.Outcome(0, 0, 1, true, true), validation.witness().observation());
        assertEquals("PASS", validation.witness().expectedVerdict());
        assertEquals("FAIL", validation.witness().candidateVerdict());
        assertEquals(3, validation.witness().violatedFields().size());
    }

    @Test
    void disjunctionExpressesBothAtMostOneBranchesWithoutAcceptingMixedOutcomes() {
        var validation = engine.validate(atMostCandidate(ZERO), "AT_MOST_ONE", 20);
        assertEquals("MATCH_IN_BOUNDED_DOMAIN", validation.status());
        assertEquals(256, validation.comparedStates());
        assertEquals(0, validation.falseAccept());
        assertEquals(0, validation.falseReject());
        assertTrue(validation.dsl().startsWith("version=2\n"));
        assertEquals(validation.dsl(), BookingDsl.parse(validation.dsl()).render());
        for (var good : new OracleEngine.Outcome[]{GOOD, new OracleEngine.Outcome(0, 0, 1, true, true)}) {
            assertEquals("PASS", engine.evaluate(validation.dsl(), "AT_MOST_ONE", good, FACTS));
        }
        var mixed = new OracleEngine.Outcome(0, 1, 0, true, true);
        assertEquals("FAIL", engine.evaluate(validation.dsl(), "AT_MOST_ONE", mixed, FACTS));
        assertEquals(1, engine.validate(atMostCandidate(ZERO), "EXACTLY_ONE", 20).falseAccept());
    }

    @Test
    void reportsIncompleteAndOverlyStrictSecondBranch() {
        String overbroad = ZERO.replace(",\n {\"field\":\"WINNER_MATCH\",\"op\":\"EQ\",\"value\":\"true\"}", "");
        var extra = engine.validate(atMostCandidate(overbroad), "AT_MOST_ONE", 20);
        assertEquals(1, extra.falseAccept());
        assertEquals("WINNER_MATCH", extra.witness().violatedFields().getFirst());
        assertTrue(extra.witness().candidateViolationsByBranch().get(1).isEmpty());
        var tooStrict = engine.validate(atMostCandidate(ZERO.replace("\"true\"", "\"false\"")), "AT_MOST_ONE", 20);
        assertEquals(1, tooStrict.falseReject());
        assertEquals(1, tooStrict.falseAccept());
    }

    @Test
    void secondBranchBeyondTheOriginalSearchRangeIsRejectedBeforeExecution() {
        String farBranch = """
                [{"field":"COMMITTED","op":"EQ","value":"99"}]
                """;
        var validation = engine.validate(atMostCandidate(farBranch), "EXACTLY_ONE", 20);
        assertEquals("REJECTED_ORACLE", validation.status());
        assertEquals(448, validation.comparedStates());
        assertEquals(64, validation.falseAccept());
        assertEquals(99, validation.witness().observation().committed());
    }

    @Test
    void rejectsMalformedOrMixedBranchSyntax() {
        for (String malformed : new String[]{
                atMostCandidate("[]"), atMostCandidate("null"),
                atMostCandidate(ZERO + "," + ZERO), atMostCandidate(ZERO).replace("\"READY\"", "\"UNSUPPORTED\""),
                atMostCandidate(ZERO).replace("\"alternatives\":", "\"assertions\":[],\"alternatives\":"),
                atMostCandidate(ZERO.replace("\"SLOT_MATCH\"", "\"WINNER_MATCH\"")),
                atMostCandidate(EXACT.substring(EXACT.indexOf('['), EXACT.lastIndexOf(']') + 1))}) {
            assertThrows(IllegalArgumentException.class, () -> engine.validate(malformed, "AT_MOST_ONE", 20));
        }
        String dsl = engine.validate(atMostCandidate(ZERO), "AT_MOST_ONE", 20).dsl();
        for (String malformed : new String[]{
                dsl.replace("version=2", "version=1"), dsl.replace("assert.1", "assert"),
                dsl.replace("assert.2", "assert.3"), dsl.replace("assert.2", "assert.1")}) {
            assertThrows(IllegalArgumentException.class, () -> BookingDsl.parse(malformed));
        }
    }

    @Test
    void reportsFalseAcceptsForIncompleteConjunctions() {
        String weak = """
                {"status":"READY","parallelRequests":20,"assertions":[{"field":"COMMITTED","op":"LE","value":"1"}]}
                """;
        var validation = engine.validate(weak, "EXACTLY_ONE", 20);
        assertEquals(127, validation.falseAccept());
        assertEquals(0, validation.falseReject());
        assertEquals(new OracleEngine.Outcome(0, 0, -1, false, false), validation.witness().observation());
        assertEquals("FAIL", validation.witness().expectedVerdict());
        assertEquals("PASS", validation.witness().candidateVerdict());
        assertEquals(63, engine.validate(weak.replace("LE", "EQ"), "EXACTLY_ONE", 20).falseAccept());
        assertEquals(1, engine.validate(EXACT.replace(",\n  {\"field\":\"WINNER_MATCH\",\"op\":\"EQ\",\"value\":\"true\"}", ""),
                "EXACTLY_ONE", 20).falseAccept());
        assertEquals(3, engine.validate(EXACT.replace("  {\"field\":\"REMAINING\",\"op\":\"EQ\",\"value\":\"0\"},\n", ""),
                "EXACTLY_ONE", 20).falseAccept());
    }

    @Test
    void absentObservedFactsPreventPassingEvenWhenTheOutcomeMatches() {
        var validation = engine.validate(EXACT, "EXACTLY_ONE", 20);
        for (String fact : FACTS) {
            var observed = new HashSet<>(FACTS);
            observed.remove(fact);
            assertEquals("NOT_APPLICABLE", engine.evaluate(validation.dsl(), "EXACTLY_ONE", GOOD, observed));
        }
    }

    @Test
    void runtimeUsesTheIndependentReferenceOnCountsOutsideTheSearchDomain() {
        String loose = EXACT.replace("\"COMMITTED\",\"op\":\"EQ\",\"value\":\"1\"",
                "\"COMMITTED\",\"op\":\"LE\",\"value\":\"100\"");
        var validation = engine.validate(loose, "EXACTLY_ONE", 20);
        var beyondSearch = new OracleEngine.Outcome(99, 1, 0, true, true);
        assertTrue(BookingDsl.parse(validation.dsl()).accepts(beyondSearch));
        assertEquals("FAIL", engine.evaluate(validation.dsl(), "EXACTLY_ONE", beyondSearch, FACTS));
    }

    @ParameterizedTest
    @ValueSource(strings = {"2.0", "2e1", "\"20\"", "true", "null", "19", "4294967316"})
    void requiresAnExactIntegralApprovedCount(String count) {
        assertThrows(IllegalArgumentException.class,
                () -> engine.validate(EXACT.replace(":20,", ":" + count + ","), "EXACTLY_ONE", 20));
    }

    @Test
    void rejectsDuplicateKeysIncludingNestedKeysAndEscapedSpellings() {
        for (String candidate : new String[]{
                EXACT.replace("\"status\":", "\"status\":\"READY\",\"status\":"),
                EXACT.replace("\"op\":", "\"op\":\"LE\",\"op\":"),
                EXACT.replace("\"field\":", "\"f" + "\\" + "u0069eld\":\"REMAINING\",\"field\":")}) {
            assertThrows(IllegalArgumentException.class, () -> engine.validate(candidate, "EXACTLY_ONE", 20));
        }
    }

    @Test
    void rejectsInvalidJsonShapesOperatorsTypesAndUnapprovedFields() {
        for (String candidate : new String[]{
                "", "null", "[]", "{", EXACT + "{}", EXACT.repeat(25),
                EXACT.replace("\"READY\"", "null"), EXACT.replace("\"status\"", "\"unknown\""),
                EXACT.replace("\"status\":", "\"other\":true,\"status\":"),
                EXACT.replace("\"op\":", "\"extra\":0,\"op\":"),
                EXACT.replace("\"value\":\"1\"", "\"value\":1"),
                EXACT.replace("\"value\":\"1\"", "\"value\":\"101\""),
                EXACT.replace("\"value\":\"1\"", "\"value\":\"-1\""),
                EXACT.replace("\"value\":\"1\"", "\"value\":\"01\""),
                EXACT.replace("\"value\":\"1\"", "\"value\":\"1\\nassert=REMAINING EQ 0\""),
                EXACT.replace("\"true\"", "\"1\""), EXACT.replace("\"EQ\"", "\"NE\""),
                EXACT.replace("\"EQ\"", "\"GE\""), EXACT.replace("\"WINNER_MATCH\"", "\"SUCCESSES\""),
                EXACT.replace("\"WINNER_MATCH\"", "\"UNKNOWN\"")}) {
            assertThrows(IllegalArgumentException.class, () -> engine.validate(candidate, "EXACTLY_ONE", 20));
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {"UNSUPPORTED", "NEEDS_CLARIFICATION"})
    void nonReadyStatusesCarryNoExecutableAssertions(String status) {
        String candidate = "{\"status\":\"" + status + "\",\"parallelRequests\":0,\"assertions\":[]}";
        var validation = engine.validate(candidate, "EXACTLY_ONE", 20);
        assertEquals(status, validation.status());
        assertEquals(0, validation.comparedStates());
        assertNull(validation.dsl());
        assertThrows(IllegalArgumentException.class,
                () -> engine.validate(EXACT.replace("READY", status), "EXACTLY_ONE", 20));
    }

    @Test
    void rejectsInvalidApprovals() {
        for (int count : new int[]{0, 1, 101}) {
            assertThrows(IllegalArgumentException.class, () -> engine.validate(EXACT, "EXACTLY_ONE", count));
        }
        assertThrows(IllegalArgumentException.class, () -> engine.validate(EXACT, "UNKNOWN", 20));
        assertThrows(IllegalArgumentException.class, () -> engine.validate(EXACT, null, 20));
    }

    @Test
    void manualRuleCanBeValidatedAcrossAll99DslRequestCounts() {
        for (int count = 2; count <= 100; count++) {
            var validation = engine.validate(EXACT.replace(":20,", ":" + count + ","), "EXACTLY_ONE", count);
            assertEquals("MATCH_IN_BOUNDED_DOMAIN", validation.status());
        }
    }

    @Test
    void dslParserRejectsMissingDuplicateUnknownAndOutOfRangeTokens() {
        String dsl = engine.validate(EXACT, "EXACTLY_ONE", 20).dsl();
        for (String malformed : new String[]{
                dsl + "version=1", dsl + "bad=value", dsl + "assert=REMAINING EQ 1",
                dsl.replace("version=1", ""), dsl.replace("version=1", "version=2"),
                dsl.replace("BOOKING", "POINTS"), dsl.replace("=20", "=101"),
                dsl.replace(",NO_EXTERNAL_FAILURE", ""), dsl.replace(",NO_EXTERNAL_FAILURE", ",EMPTY_SLOT"),
                dsl.replace("SLOT_MATCH EQ true", "SLOT_MATCH LE true"),
                dsl.replace("SLOT_MATCH EQ true", "SLOT_MATCH EQ 1"),
                dsl.replace("COMMITTED EQ 1", "COMMITTED EQ 101"), dsl.replace("REMAINING EQ 0", "REMAINING EQ -1"),
                dsl.split("assert=")[0], dsl + " ".repeat(4096)}) {
            assertThrows(IllegalArgumentException.class, () -> BookingDsl.parse(malformed));
        }
    }
}
