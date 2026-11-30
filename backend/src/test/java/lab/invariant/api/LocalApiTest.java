package lab.invariant.api;

import com.fasterxml.jackson.databind.JsonNode;
import lab.invariant.LocalPostgres;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.context.annotation.Import;
import org.springframework.http.*;
import org.springframework.jdbc.core.JdbcTemplate;
import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;
import static java.util.concurrent.TimeUnit.SECONDS;

@Import(LocalPostgres.class)
@SpringBootTest(webEnvironment=SpringBootTest.WebEnvironment.RANDOM_PORT)
class LocalApiTest {
    static final String EXACT = """
            {"status":"READY","parallelRequests":20,"assertions":[
            {"field":"COMMITTED","op":"EQ","value":"1"},{"field":"SUCCESSES","op":"EQ","value":"1"},
            {"field":"REMAINING","op":"EQ","value":"0"},{"field":"SLOT_MATCH","op":"EQ","value":"true"},
            {"field":"WINNER_MATCH","op":"EQ","value":"true"}]}
            """;
    @Autowired TestRestTemplate http;
    @Autowired JdbcTemplate db;

    @Test void bookingRoundTripIncludesRealRowsAndIndependentReplay() {
        assertThat(http.getForObject("/api/scenarios", JsonNode.class)).hasSize(2);
        var validation = post("/api/specs/validate", Map.of("candidate", EXACT, "policy", "EXACTLY_ONE", "approvedRequests", 20));
        assertThat(validation.getBody().path("status").asText()).isEqualTo("MATCH_IN_BOUNDED_DOMAIN");
        var report = complete(Map.of("scenario","BOOKING", "candidate", EXACT, "policy","EXACTLY_ONE",
                "approvedRequests",20, "approved",true));
        var observed = report.path("observation");
        assertThat(report.path("verdict").asText()).isEqualTo("PASS");
        assertThat(report.path("candidate").asText()).isEqualTo(EXACT);
        assertThat(observed.path("committed").asInt()).isOne();
        assertThat(observed.path("successfulUsers")).isEqualTo(observed.path("committedUsers"));
        assertThat(observed.path("reportingControl").path("verdict").asText()).isEqualTo("FAIL");
        assertThat(db.queryForObject("SELECT count(*) FROM fixture_booking WHERE run_id=?",
                Integer.class, UUID.fromString(report.path("id").asText()))).isOne();
    }

    @Test void pointsRoundTripChecksRollbackMismatchAndReplay() {
        var report = complete(Map.of("scenario","POINTS","approvedRequests",20,"approved",true));
        var observed = report.path("observation");
        assertThat(report.path("verdict").asText()).isEqualTo("PASS");
        assertThat(observed.path("balance").asInt()).isEqualTo(990);
        assertThat(observed.path("rollbackBalance").asInt()).isEqualTo(1000);
        assertThat(observed.path("payloadMismatchRejected").asBoolean()).isTrue();
        assertThat(observed.path("distinctReceipts").asInt()).isOne();
        assertThat(http.postForEntity("/api/runs/"+report.path("id").asText()+"/cancel", null, JsonNode.class)
                .getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
    }

    @Test void rejectsUnapprovedAndMismatchingCandidatesBeforeWritingRows() {
        var wrong = post("/api/runs", Map.of("scenario","BOOKING","policy","AT_MOST_ONE","approved",true,
                "approvedRequests",20,"candidate",EXACT));
        assertThat(wrong.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        var unapproved = post("/api/runs", Map.of("scenario","POINTS","approved",false,"approvedRequests",2));
        assertThat(unapproved.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        var mismatch = post("/api/runs", Map.of("scenario","BOOKING","policy","EXACTLY_ONE","approved",true,
                "approvedRequests",19,"candidate",EXACT));
        assertThat(mismatch.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
    }

    @Test void rejectsAmbiguousJsonAndUnexpectedDataAtHttpBoundary() {
        for (var invalid : new String[]{
                "{\"approvedRequests\":2,\"approvedRequests\":3,\"scenario\":\"POINTS\",\"approved\":true}",
                "{\"approvedRequests\":2,\"scenario\":\"POINTS\",\"approved\":true} {}",
                "{\"approvedRequests\":2.5,\"scenario\":\"POINTS\",\"approved\":true}",
                "{\"approvedRequests\":\"2\",\"scenario\":\"POINTS\",\"approved\":true}",
                "{\"approvedRequests\":2,\"scenario\":\"POINTS\",\"approved\":true,\"requirement\":\"raw\"}"}) {
            assertThat(raw("/api/runs", invalid, null).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        }
        var nested = EXACT.replaceFirst("\"status\"", "\"status\":\"READY\",\"status\"");
        assertThat(post("/api/specs/validate",Map.of("approvedRequests",20,"policy","EXACTLY_ONE","candidate",nested))
                .getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(raw("/api/runs", " ".repeat(16_385), null).getStatusCode()).isEqualTo(HttpStatus.PAYLOAD_TOO_LARGE);
        assertThat(raw("/api/runs","{}", "https://unrelated.invalid").getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
    }

    @Test void deadlineRecoveryAndQueuedCancellationPersist() {
        UUID expired = queued();
        db.update("UPDATE test_run SET deadline=clock_timestamp()-interval '1 second' WHERE id=?",expired);
        await().atMost(6,SECONDS).untilAsserted(() ->
                assertThat(http.getForObject("/api/runs/"+expired,JsonNode.class).path("verdict").asText()).isEqualTo("ERROR"));
        UUID waiting = queued();
        for (int retry=0; retry<2; retry++) {
            var result = http.postForEntity("/api/runs/"+waiting+"/cancel",null,JsonNode.class);
            assertThat(result.getBody().path("state").asText()).isEqualTo("CANCELLED");
            assertThat(result.getBody().path("verdict").isNull()).isTrue();
        }
        assertThat(http.getForEntity("/api/runs/"+UUID.randomUUID(),JsonNode.class).getStatusCode())
                .isEqualTo(HttpStatus.NOT_FOUND);
    }

    @Test void stageFiveOriginsCanOnlyPostToValidationAndCompilation() {
        var candidate = Map.of("candidate", EXACT, "policy", "EXACTLY_ONE", "approvedRequests", 20);
        for (String origin : new String[]{"http://localhost:5174", "http://127.0.0.1:5174"}) {
            var headers = new HttpHeaders();
            headers.setOrigin(origin);
            var allowed = http.exchange("/api/specs/validate", HttpMethod.POST,
                    new HttpEntity<>(candidate, headers), JsonNode.class);
            assertThat(allowed.getStatusCode()).isEqualTo(HttpStatus.OK);
            assertThat(allowed.getBody().path("status").asText()).isEqualTo("MATCH_IN_BOUNDED_DOMAIN");
            var compact = Map.of("extraction", "{\"scenario\":\"BOOKING\",\"policy\":\"AT_MOST_ONE\",\"requests\":8}",
                    "reference", "AT_MOST_ONE", "approvedRequests", 8, "approved", true);
            var compiled = http.exchange("/api/intents/compile", HttpMethod.POST, new HttpEntity<>(compact, headers), JsonNode.class);
            assertThat(compiled.getStatusCode()).isEqualTo(HttpStatus.OK);
            var result = compiled.getBody();
            assertThat(result.path("validation").path("dsl").asText()).startsWith("version=2\n");
            var rechecked = post("/api/specs/validate", Map.of("candidate", result.path("candidate").asText(),
                    "policy", "AT_MOST_ONE", "approvedRequests", 8));
            assertThat(rechecked.getBody()).isEqualTo(result.path("validation"));
            for (String path : new String[]{"/api/runs", "/api/specs/validate/", "/api/intents/compile/"}) {
                assertThat(raw(path, "{}", origin).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
            }
            for (String path : new String[]{"/api/specs/validate", "/api/intents/compile"}) {
                var wrongMethod = http.exchange(path, HttpMethod.GET, new HttpEntity<>(headers), JsonNode.class);
                assertThat(wrongMethod.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
            }
        }
        assertThat(raw("/api/specs/validate", "{}", "http://localhost:5175").getStatusCode())
                .isEqualTo(HttpStatus.FORBIDDEN);
    }

    @Test void intentRequestRejectsAmbiguousEnvelopeAndRawProse() {
        String body = """
                {"extraction":"{\\"scenario\\":\\"OTHER\\",\\"policy\\":\\"UNKNOWN\\",\\"requests\\":0}",
                 "reference":"UNSUPPORTED", "approvedRequests":0,"approved":false}
                """;
        String path = "/api/intents/compile";
        var accepted = raw(path, body, null);
        assertThat(accepted.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(accepted.getBody().path("status").asText()).isEqualTo("UNSUPPORTED");
        assertThat(accepted.getBody().get("candidate").isNull()).isTrue();
        for (String invalid : new String[]{body + "{}", body.replace("\"approved\":false", "\"approved\":true,\"approved\":false"),
                body.replace("UNSUPPORTED","bogus"), body.replace("false", "\"false\""),
                body.replace("\"reference\":", "\"prompt\":\"sample\",\"reference\":")}) {
            assertThat(raw(path, invalid, null).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        }
        assertThat(raw(path, body, "http://localhost:5175").getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
    }

    private UUID queued() {
        UUID id = UUID.randomUUID();
        db.update("INSERT INTO test_run(id,scenario,approved_requests,state) VALUES(?,'POINTS',2,'QUEUED')",id);
        return id;
    }

    private JsonNode complete(Map<String,Object> request) {
        var accepted = post("/api/runs", request);
        assertThat(accepted.getStatusCode()).isEqualTo(HttpStatus.ACCEPTED);
        String url = "/api/runs/"+accepted.getBody().path("id").asText();
        await().atMost(30,SECONDS).untilAsserted(() ->
                assertThat(http.getForObject(url, JsonNode.class).path("state").asText()).isEqualTo("SUCCEEDED"));
        return http.getForObject(url+"/report", JsonNode.class);
    }

    private ResponseEntity<JsonNode> post(String path, Object data) {
        return http.postForEntity(path, data, JsonNode.class);
    }

    private ResponseEntity<JsonNode> raw(String path, String data, String origin) {
        var headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        if (origin != null) headers.setOrigin(origin);
        return http.postForEntity(path,new HttpEntity<>(data,headers),JsonNode.class);
    }
}
