package lab.invariant.api;

import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import static org.assertj.core.api.Assertions.*;

class RenderAccessTest {
    private static final String HOST = "api-pilot.onrender.com";
    private static final String ORIGIN = "https://study-pilot.web.app";
    private static final String TOKEN = "only-the-synthetic-test-secret-value";
    private final RenderAccessFilter filter = new RenderAccessFilter(HOST, ORIGIN, TOKEN);

    @Test void normalAndRejectedCredentialsRemainReadableOnlyByTheAllowedOrigin() throws Exception {
        for (String method : new String[]{"GET", "POST"}) {
            var request = request(method);
            var ok = send(request);
            assertThat(ok.getStatus()).isEqualTo(200);
            assertThat(ok.getHeader("Access-Control-Allow-Origin")).isEqualTo(ORIGIN);
            assertThat(ok.getHeader("Access-Control-Allow-Credentials")).isNull();
            assertThat(ok.getHeader("Cache-Control")).isEqualTo("no-store");
            request.removeHeader("Authorization");
            assertThat(send(request).getStatus()).isEqualTo(401);
            request.addHeader("Authorization", "Bearer incorrect");
            var denied = send(request);
            assertThat(denied.getStatus()).isEqualTo(401);
            assertThat(denied.getHeader("Access-Control-Allow-Origin")).isEqualTo(ORIGIN);
            assertThat(denied.getContentAsString()).doesNotContain("incorrect", TOKEN);
        }
    }

    @Test void preflightAllowsOnlyContractMethodsAndHeaders() throws Exception {
        var request = request("OPTIONS");
        request.removeHeader("Authorization");
        request.addHeader("Access-Control-Request-Method", "POST");
        request.addHeader("Access-Control-Request-Headers", "content-Type, authorization");
        var ok = send(request);
        assertThat(ok.getStatus()).isEqualTo(204);
        assertThat(ok.getHeader("Access-Control-Allow-Headers")).isEqualTo("Authorization, Content-Type");
        request.removeHeader("Access-Control-Request-Headers");
        request.addHeader("Access-Control-Request-Headers", "Authorization, X-Unlisted");
        assertThat(send(request).getStatus()).isEqualTo(403);
        request.removeHeader("Access-Control-Request-Method");
        request.addHeader("Access-Control-Request-Method", "DELETE");
        assertThat(send(request).getStatus()).isEqualTo(403);
    }

    @Test void rejectsMissingForeignOrDuplicateOriginHostAndAuth() throws Exception {
        for (String origin : new String[]{null, "http://localhost:5174", "https://other.web.app", ORIGIN + "/"}) {
            var request = request("GET");
            request.removeHeader("Origin");
            if (origin != null) request.addHeader("Origin", origin);
            var denied = send(request);
            assertThat(denied.getStatus()).isEqualTo(403);
            assertThat(denied.containsHeader("Access-Control-Allow-Origin")).isFalse();
        }
        for (String header : new String[]{"Host", "Origin", "X-Forwarded-Proto", "Authorization"}) {
            var request = request("GET");
            request.addHeader(header, "another");
            assertThat(send(request).getStatus()).isEqualTo(header.equals("Authorization") ? 401 : 403);
        }
        var request = request("GET");
        request.removeHeader("X-Forwarded-Proto");
        assertThat(send(request).getStatus()).isEqualTo(403);
        assertThat(send(request("DELETE")).getStatus()).isEqualTo(403);
    }

    @Test void onlyExactGetHealthIsPublic() throws Exception {
        assertThat(send(new MockHttpServletRequest("GET","/healthz")).getStatus()).isEqualTo(200);
        for (String path : new String[]{"/", "/api/scenarios", "/healthz/", "/healthz-extra"}) {
            assertThat(send(new MockHttpServletRequest("GET", path)).getStatus()).isEqualTo(403);
        }
        assertThat(send(new MockHttpServletRequest("POST","/healthz")).getStatus()).isEqualTo(403);
    }

    @Test void renderModeRequiresExactSecureDomainsAndStrongConfiguredSecret() {
        for (String origin : new String[]{"*", "https://*.web.app", "http://study.web.app", ORIGIN + "/api", "https://web.app",
                ORIGIN + ":443", ORIGIN + "," + ORIGIN, "https://study.web.app.invalid"}) {
            assertThatThrownBy(() -> new RenderAccessFilter(HOST, origin, TOKEN)).isInstanceOf(IllegalArgumentException.class);
        }
        assertThatThrownBy(() -> new RenderAccessFilter("wrong.test", ORIGIN, TOKEN)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new RenderAccessFilter(HOST, ORIGIN, "short")).isInstanceOf(IllegalArgumentException.class);
    }

    private MockHttpServletRequest request(String method) {
        var request = new MockHttpServletRequest(method, "/api/scenarios");
        request.addHeader("Host", HOST);
        request.addHeader("Origin", ORIGIN);
        request.addHeader("X-Forwarded-Proto", "https");
        request.addHeader("Authorization", "Bearer " + TOKEN);
        return request;
    }

    private MockHttpServletResponse send(MockHttpServletRequest request) throws Exception {
        var response = new MockHttpServletResponse();
        filter.doFilter(request, response, new MockFilterChain());
        return response;
    }
}
