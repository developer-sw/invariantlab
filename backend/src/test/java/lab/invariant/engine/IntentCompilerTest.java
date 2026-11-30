package lab.invariant.engine;

import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;

import static org.junit.jupiter.api.Assertions.*;

class IntentCompilerTest {
    private final IntentCompiler compiler = new IntentCompiler(new OracleEngine());

    private ObjectNode request(String scenario, String policy, int requests, String reference, int approvedCount, boolean approved) {
        var extraction = JsonNodeFactory.instance.objectNode().put("scenario", scenario)
                .put("policy", policy).put("requests", requests);
        return JsonNodeFactory.instance.objectNode().put("extraction", extraction.toString())
                .put("reference", reference).put("approvedRequests", approvedCount).put("approved", approved);
    }

    @ParameterizedTest
    @CsvSource({"EXACTLY_ONE,2,1","AT_MOST_ONE,100,2"})
    void compilesOnlyTheIndependentlyConfirmedBookingPolicy(String policy, int requests, int version) {
        var result = compiler.compile(request("BOOKING", policy, requests, policy, requests, true));
        assertEquals("MATCH_IN_BOUNDED_DOMAIN", result.status());
        assertEquals(policy + "/v1", result.validation().policyVersion());
        assertEquals(256, result.validation().comparedStates());
        assertEquals(result.validation(), new OracleEngine().validate(result.candidate(), policy, requests));
        var parsed = BookingDsl.parse(result.validation().dsl());
        assertEquals(requests, parsed.parallelRequests());
        assertEquals(version, parsed.alternatives().size());
        assertTrue(parsed.alternatives().stream().allMatch(branch -> branch.size() == 5));
    }

    @ParameterizedTest
    @CsvSource({
            "OTHER,UNKNOWN,0,UNSUPPORTED,0,true,UNSUPPORTED",
            "OTHER,EXACTLY_ONE,20,EXACTLY_ONE,20,true,UNSUPPORTED",
            "BOOKING,UNKNOWN,8,EXACTLY_ONE,8,true,NEEDS_CLARIFICATION",
            "BOOKING,AT_MOST_ONE,0,AT_MOST_ONE,0,true,NEEDS_CLARIFICATION",
            "BOOKING,EXACTLY_ONE,1,EXACTLY_ONE,1,true,NEEDS_CLARIFICATION",
            "BOOKING,EXACTLY_ONE,20,EXACTLY_ONE,0,true,CONFLICT",
            "BOOKING,EXACTLY_ONE,20,AT_MOST_ONE,20,true,CONFLICT",
            "BOOKING,EXACTLY_ONE,20,UNSUPPORTED,20,true,CONFLICT",
            "BOOKING,EXACTLY_ONE,20,NEEDS_CLARIFICATION,20,true,CONFLICT",
            "BOOKING,EXACTLY_ONE,20,EXACTLY_ONE,20,false,APPROVAL_REQUIRED"})
    void declinedOrConflictingDecisionsHaveNoRunnableCandidate(String scenario, String policy, int requests,
            String reference, int approvedCount, boolean approved, String expected) {
        var result = compiler.compile(request(scenario, policy, requests, reference, approvedCount, approved));
        assertEquals(expected, result.status());
        assertNull(result.candidate());
        assertNull(result.validation());
    }

    @ParameterizedTest
    @ValueSource(strings = {"null","true","\"20\"","20.0","20e0","-1","101","4294967316"})
    void requiresIntegerRequestCountsInRangeForBothDocuments(String badCount) {
        var request = request("BOOKING", "EXACTLY_ONE", 20, "EXACTLY_ONE", 20, true);
        request.put("extraction", request.get("extraction").textValue().replace(":20}", ":" + badCount + "}"));
        assertThrows(IllegalArgumentException.class, () -> compiler.compile(request));
        var outer = request("BOOKING", "EXACTLY_ONE", 20, "EXACTLY_ONE", 20, true);
        outer.set("approvedRequests", OracleEngine.parseStrict(badCount));
        assertThrows(IllegalArgumentException.class, () -> compiler.compile(outer));
    }

    @Test void rejectsInvalidExtraOrMissingFieldsEvenForBlockedInputs() {
        var request = request("OTHER", "UNKNOWN", 0, "UNSUPPORTED", 0, false);
        String json = request.get("extraction").textValue();
        for (String invalid : new String[]{"", "[]", "{}", "null", "free-form requirement", json + "{}",
                json.replace("\"OTHER\"", "\"OTHER\",\"scenario\":\"BOOKING\""),
                json.replace("\"requests\"", "\"rawRequirement\""), json.replace("\"OTHER\"", "\"unknown\""),
                json.replace("\"UNKNOWN\"", "true"), json.replace(":0}", ":0,\"other\":true}"),
                " ".repeat(4097)}) {
            request.put("extraction", invalid);
            assertThrows(IllegalArgumentException.class, () -> compiler.compile(request));
        }
        var valid = request("BOOKING", "EXACTLY_ONE", 2, "EXACTLY_ONE", 2, true);
        for (String key : new String[]{"extraction","reference","approved","approvedRequests"}) {
            var partial = valid.deepCopy();
            partial.remove(key);
            assertThrows(IllegalArgumentException.class, () -> compiler.compile(partial));
            partial.putNull(key);
            assertThrows(IllegalArgumentException.class, () -> compiler.compile(partial));
        }
        assertThrows(IllegalArgumentException.class, () -> compiler.compile(valid.deepCopy().put("approved", "true")));
        assertThrows(IllegalArgumentException.class, () -> compiler.compile(valid.deepCopy().put("reference", "UNKNOWN")));
        assertThrows(IllegalArgumentException.class, () -> compiler.compile(valid.deepCopy().put("requirement", "text")));
    }
}
