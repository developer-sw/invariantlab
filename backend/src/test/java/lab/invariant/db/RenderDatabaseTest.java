package lab.invariant.db;

import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.*;

class RenderDatabaseTest {
    @Test void internalUrlUsesTlsAndKeepsCredentialsOutOfJdbcUrl() {
        var config = new RenderDatabase();
        // Synthetic credentials and a reserved .invalid hostname exercise URL parsing without a connection.
        for (String host : new String[]{"dpg-fixture.invalid", "dpg-fixture.invalid:5432"}) {
            var details = config.renderConnectionDetails("postgresql://old:encoded%2Bpw@" + host + "/fixture", "fixture_user", "a+b?");
            assertThat(details.getJdbcUrl()).isEqualTo("jdbc:postgresql://dpg-fixture.invalid:5432/fixture?sslmode=require&connectTimeout=5&socketTimeout=25");
            assertThat(details.getUsername()).isEqualTo("fixture_user");
            assertThat(details.getPassword()).isEqualTo("a+b?");
        }
    }

    @Test void malformedAndPlaintextOverridesFailWithoutEchoingSecrets() {
        for (String url : new String[]{"postgresql://user:secret@pg.invalid/db?sslmode=disable", "postgresql://user:secret@pg.invalid/db/extra",
                "postgresql://user:secret@pg.invalid:99999/db", "bad url with secret"}) {
            assertThatThrownBy(() -> new RenderDatabase().renderConnectionDetails(url, "user", "password"))
                    .isInstanceOf(IllegalArgumentException.class).hasMessage("Invalid internal PostgreSQL connection details").hasNoCause();
        }
    }
}
