package lab.invariant.api;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Locale;
import java.util.Set;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

@Component
@Profile("render")
class RenderAccessFilter extends OncePerRequestFilter {
    private static final String LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
    private static final Set<String> METHODS = Set.of("GET", "POST");
    private static final Set<String> HEADERS = Set.of("authorization", "content-type");
    private final String apiHost;
    private final String origin;
    private final byte[] authorization;

    RenderAccessFilter(@Value("${RENDER_EXTERNAL_HOSTNAME}") String apiHost,
                       @Value("${INVARIANTLAB_HOSTING_ORIGIN}") String origin,
                       @Value("${INVARIANTLAB_OPERATOR_TOKEN}") String token) {
        if (!apiHost.matches(LABEL + "\\.onrender\\.com")) throw new IllegalArgumentException("Invalid Render API hostname");
        if (!origin.matches("https://" + LABEL + "\\.(?:web\\.app|firebaseapp\\.com)"))
            throw new IllegalArgumentException("Set one exact Firebase Hosting HTTPS origin");
        if (!token.matches("[A-Za-z0-9._~+/=-]{32,128}")) throw new IllegalArgumentException("Invalid operator credential configuration");
        this.apiHost = apiHost;
        this.origin = origin;
        this.authorization = ("Bearer " + token).getBytes(StandardCharsets.UTF_8);
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws IOException, ServletException {
        response.setHeader("Cache-Control", "no-store");
        response.setHeader("X-Content-Type-Options", "nosniff");
        response.setHeader("Vary", "Origin, Access-Control-Request-Method, Access-Control-Request-Headers");
        String path = request.getRequestURI();
        String method = request.getMethod();
        // Render's direct health probe may use HTTP. It only needs an empty readiness response.
        if ("GET".equals(method) && "/healthz".equals(path)) {
            response.setStatus(200);
            return;
        }
        String host = single(request, "Host");
        if (!(apiHost.equals(host) || (apiHost + ":443").equals(host)) || !"https".equals(single(request, "X-Forwarded-Proto"))
                || !origin.equals(single(request, "Origin")) || !path.startsWith("/api/")) {
            reject(response, 403);
            return;
        }
        response.setHeader("Access-Control-Allow-Origin", origin);
        if ("OPTIONS".equals(method)) {
            String headers = single(request, "Access-Control-Request-Headers");
            String requestedMethod = single(request, "Access-Control-Request-Method");
            if (requestedMethod == null || !METHODS.contains(requestedMethod) || headers == null ||
                    !Arrays.stream(headers.split(",", -1)).map(value -> value.trim().toLowerCase(Locale.ROOT)).allMatch(HEADERS::contains)) {
                reject(response, 403);
                return;
            }
            response.setHeader("Access-Control-Allow-Methods", "GET, POST");
            response.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
            response.setHeader("Access-Control-Max-Age", "300");
            response.setStatus(204);
            return;
        }
        if (!METHODS.contains(method)) {
            reject(response, 403);
            return;
        }
        String supplied = single(request, "Authorization");
        if (supplied == null || !MessageDigest.isEqual(authorization, supplied.getBytes(StandardCharsets.UTF_8))) {
            response.setHeader("WWW-Authenticate", "Bearer realm=\"InvariantLab\"");
            reject(response, 401);
            return;
        }
        chain.doFilter(request, response);
    }

    private static String single(HttpServletRequest request, String name) {
        var values = request.getHeaders(name);
        if (!values.hasMoreElements()) return null;
        String value = values.nextElement();
        return values.hasMoreElements() ? null : value;
    }

    private static void reject(HttpServletResponse response, int status) throws IOException {
        response.setStatus(status);
        response.setContentType("application/json");
        response.getWriter().write(status == 401 ? "{\"error\":\"Operator authorization required\"}" : "{\"error\":\"Request not allowed\"}");
    }
}
