package lab.invariant.api;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.Set;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

@Component
@Profile("!render")
class LocalRequestFilter extends OncePerRequestFilter {
    private static final Set<String> HOSTS = Set.of("localhost", "127.0.0.1", "[::1]");
    private static final Set<String> ORIGINS = Set.of(
            "http://localhost:5173", "http://127.0.0.1:5173",
            "http://localhost:8080", "http://127.0.0.1:8080");
    private static final Set<String> DIAGNOSTIC_ORIGINS = Set.of(
            "http://localhost:5174", "http://127.0.0.1:5174");
    private static final Set<String> DIAGNOSTIC_ROUTES = Set.of("/api/specs/validate", "/api/intents/compile");
    private final Set<String> privateOrigins;
    private final String httpsHost;

    LocalRequestFilter(@Value("${invariantlab.private-port:0}") int port,
                       @Value("${invariantlab.private-https-host:}") String httpsHost) {
        if (port < 0 || port > 65535 || port == 5173 || port == 5174)
            throw new IllegalArgumentException("Use an available private port distinct from the development servers");
        if (!httpsHost.isEmpty() && (httpsHost.length() > 253 || !httpsHost.matches(
                "(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?"))) {
            throw new IllegalArgumentException("Configure one lowercase HTTPS DNS hostname");
        }
        this.httpsHost = httpsHost;
        privateOrigins = port == 0 ? Set.of() : Set.of("http://localhost:" + port, "http://127.0.0.1:" + port);
    }

    private boolean allowedRequest(HttpServletRequest request) {
        String origin = request.getHeader("Origin");
        if (!httpsHost.isEmpty()) {
            // Only the authenticated TLS proxy publishes a port in this deployment.
            String host = request.getHeader("Host");
            return (httpsHost.equals(host) || (httpsHost + ":443").equals(host))
                    && "https".equals(request.getHeader("X-Forwarded-Proto"))
                    && (origin == null || ("https://" + httpsHost).equals(origin));
        }
        if (!HOSTS.contains(request.getServerName())) return false;
        if (origin == null) return true;
        if (!privateOrigins.isEmpty()) return privateOrigins.contains(origin);
        if (ORIGINS.contains(origin)) return true;
        return DIAGNOSTIC_ORIGINS.contains(origin) && "POST".equals(request.getMethod())
                && DIAGNOSTIC_ROUTES.contains(request.getRequestURI());
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws IOException, ServletException {
        if (!allowedRequest(request)) {
            response.setStatus(403);
            response.setContentType("application/json");
            response.getWriter().write("{\"error\":\"Use the local InvariantLab application\"}");
            return;
        }
        response.setHeader("Cache-Control", "no-store");
        chain.doFilter(request, response);
    }
}
