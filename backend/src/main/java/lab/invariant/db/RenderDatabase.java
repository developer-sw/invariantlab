package lab.invariant.db;

import java.net.URI;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.jdbc.JdbcConnectionDetails;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;

@Configuration(proxyBeanMethods = false)
@Profile("render")
class RenderDatabase {
    @Bean
    JdbcConnectionDetails renderConnectionDetails(@Value("${INVARIANTLAB_PG_URL}") String url,
            @Value("${INVARIANTLAB_PG_USER}") String user, @Value("${INVARIANTLAB_PG_PASSWORD}") String password) {
        final URI uri;
        try {
            uri = URI.create(url);
        } catch (IllegalArgumentException ignored) {
            // URI exception messages can include embedded credentials.
            throw new IllegalArgumentException("Invalid internal PostgreSQL connection details");
        }
        if (!"postgresql".equals(uri.getScheme()) || uri.getHost() == null || uri.getPort() > 65535 || uri.getPort() == 0
                || uri.getRawQuery() != null || uri.getRawFragment() != null || !uri.getRawPath().matches("/[A-Za-z0-9_]+")
                || user.isBlank() || password.isBlank()) throw new IllegalArgumentException("Invalid internal PostgreSQL connection details");
        int port = uri.getPort() < 0 ? 5432 : uri.getPort();
        String jdbc = "jdbc:postgresql://" + uri.getHost() + ":" + port + uri.getRawPath()
                + "?sslmode=require&connectTimeout=5&socketTimeout=25";
        return new JdbcConnectionDetails() {
            @Override public String getJdbcUrl() { return jdbc; }
            @Override public String getUsername() { return user; }
            @Override public String getPassword() { return password; }
        };
    }
}
