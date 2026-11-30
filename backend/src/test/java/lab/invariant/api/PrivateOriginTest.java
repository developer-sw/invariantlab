package lab.invariant.api;

import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class PrivateOriginTest {
    @Test void deploymentAllowsOnlyItsConfiguredLoopbackOriginAndHost() throws Exception {
        var filter = new LocalRequestFilter(18080, "");
        assertThat(status(filter, "localhost", "http://localhost:18080")).isEqualTo(200);
        assertThat(status(filter, "127.0.0.1", "http://127.0.0.1:18080")).isEqualTo(200);
        assertThat(status(filter, "localhost", null)).isEqualTo(200);
        for (String origin : new String[]{"http://localhost:5173", "http://localhost:5174", "http://localhost:8080",
                "http://localhost:18081", "https://localhost:18080", "http://example.invalid:18080", "null"}) {
            assertThat(status(filter, "localhost", origin)).isEqualTo(403);
        }
        assertThat(status(filter, "example.invalid", null)).isEqualTo(403);
    }

    @Test void productionPortCannotReuseADevelopmentOrigin() {
        for (int port : new int[]{-1, 65536, 5173, 5174}) {
            assertThatThrownBy(() -> new LocalRequestFilter(port, "")).isInstanceOf(IllegalArgumentException.class);
        }
    }

    @Test void tlsGatewayRequiresExactlyItsHostTlsSchemeAndBrowserOrigin() throws Exception {
        var filter = new LocalRequestFilter(18080, "pilot.example.test");
        assertThat(gateway(filter, "pilot.example.test", "https", null)).isEqualTo(200);
        assertThat(gateway(filter, "pilot.example.test:443", "https", "https://pilot.example.test")).isEqualTo(200);
        for (String host : new String[]{"localhost", "other.example.test", "pilot.example.test:8080", "pilot.example.test."}) {
            assertThat(gateway(filter, host, "https", null)).isEqualTo(403);
        }
        for (String origin : new String[]{"http://localhost:5174", "https://other.example.test", "http://pilot.example.test", "null"}) {
            assertThat(gateway(filter, "pilot.example.test", "https", origin)).isEqualTo(403);
        }
        assertThat(gateway(filter, "pilot.example.test", "http", null)).isEqualTo(403);
        assertThat(gateway(filter, "pilot.example.test", null, null)).isEqualTo(403);
        assertThat(gateway(new LocalRequestFilter(0, ""), "pilot.example.test", "https", null)).isEqualTo(403);
    }

    @Test void gatewayConfigurationRejectsWildcardsIpAddressesListsAndUrls() {
        for (String host : new String[]{"*.example.test", "example.test,other.test", "https://example.test",
                "example.test/path", "example.test:443", "localhost", "127.0.0.1", "EXAMPLE.TEST", "x".repeat(64) + ".test"}) {
            assertThatThrownBy(() -> new LocalRequestFilter(0, host)).isInstanceOf(IllegalArgumentException.class);
        }
    }

    private int gateway(LocalRequestFilter filter, String host, String scheme, String origin) throws Exception {
        var request = new MockHttpServletRequest("POST", "/api/runs");
        request.setServerName(host);
        request.addHeader("Host", host);
        if (scheme != null) request.addHeader("X-Forwarded-Proto", scheme);
        if (origin != null) request.addHeader("Origin", origin);
        var response = new MockHttpServletResponse();
        filter.doFilter(request, response, new MockFilterChain());
        return response.getStatus();
    }

    private int status(LocalRequestFilter filter, String host, String origin) throws Exception {
        var request = new MockHttpServletRequest("POST", "/api/runs");
        request.setServerName(host);
        if (origin != null) request.addHeader("Origin", origin);
        var response = new MockHttpServletResponse();
        filter.doFilter(request, response, new MockFilterChain());
        return response.getStatus();
    }
}
