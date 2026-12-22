package com.carenexus.api.common.migration;

import com.carenexus.api.BaseIntegrationTest;
import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.configuration.FluentConfiguration;
import org.flywaydb.core.api.output.MigrateResult;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.io.ClassPathResource;
import org.springframework.core.io.Resource;
import org.springframework.core.io.support.PathMatchingResourcePatternResolver;
import org.testcontainers.containers.PostgreSQLContainer;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.time.Duration;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.junit.jupiter.api.Assertions.*;

/**
 * Evidence for both Flyway paths:
 * <ul>
 *   <li>production: {@code classpath:db/migration} alone migrates an empty database;</li>
 *   <li>development: {@code classpath:db/migration} + {@code classpath:db/seed} migrates an empty database;</li>
 *   <li>the versions of the two folders never overlap, and no new versioned seed file was added (new dev data
 *       must be a repeatable {@code R__dev_seed_*.sql}, see db/seed/README.md);</li>
 *   <li>a logical backup restores the schema, migration history and synthetic records in a fresh database.</li>
 * </ul>
 * Each path runs against its own fresh database inside the shared test container, with the same Flyway settings
 * as application.yml.
 */
public class MigrationPathsTest extends BaseIntegrationTest {

    private static final Pattern VERSIONED = Pattern.compile("^V(\\d+(?:[._]\\d+)*)__.+\\.sql$");
    /** The versioned seed files that existed before the "repeatable only" rule. Do not extend this set. */
    private static final Set<String> LEGACY_SEED_VERSIONS = Set.of("2", "4", "5", "6", "7", "8", "20", "21");

    @Autowired
    private PostgreSQLContainer<?> postgres;

    // ==================== FILE RULES ====================

    @Test
    void migrationAndSeedVersions_areDisjoint() throws Exception {
        Set<String> schema = versions("classpath:db/migration/*.sql");
        Set<String> seed = versions("classpath:db/seed/*.sql");
        assertFalse(schema.isEmpty(), "no schema migrations found on the classpath");
        assertFalse(seed.isEmpty(), "no seed migrations found on the classpath");

        Set<String> both = new TreeSet<>(schema);
        both.retainAll(seed);
        assertTrue(both.isEmpty(), "versions used in both db/migration and db/seed: " + both);
        assertTrue(schema.contains("23"), "V23 (system id sequences) is missing from db/migration");
    }

    @Test
    void noNewVersionedSeedFiles_newDevDataIsRepeatable() throws Exception {
        Set<String> seed = versions("classpath:db/seed/*.sql");
        Set<String> unexpected = new TreeSet<>(seed);
        unexpected.removeAll(LEGACY_SEED_VERSIONS);
        assertTrue(unexpected.isEmpty(), "new versioned seed files " + unexpected
                + ": dev-only data must be a repeatable R__dev_seed_<NN>_<slice>.sql (db/seed/README.md)");

        for (Resource resource : new PathMatchingResourcePatternResolver().getResources("classpath:db/seed/*.sql")) {
            String name = resource.getFilename();
            assertTrue(name != null && (VERSIONED.matcher(name).matches() || name.startsWith("R__dev_seed_")),
                    "seed file with an unexpected name: " + name);
        }
        for (Resource resource : new PathMatchingResourcePatternResolver().getResources("classpath:db/migration/*.sql")) {
            String name = resource.getFilename();
            assertTrue(name != null && VERSIONED.matcher(name).matches(),
                    "db/migration holds versioned schema migrations only: " + name);
        }
    }

    // ==================== BOTH PATHS MIGRATE AN EMPTY DATABASE ====================

    @Test
    void schemaOnly_migratesAnEmptyDatabase() throws Exception {
        String database = createDatabase("schema_only");
        try {
            MigrateResult result = migrate(database, "classpath:db/migration");
            assertTrue(result.success);
            assertEquals(versions("classpath:db/migration/*.sql").size(), result.migrationsExecuted);
            assertEquals(0, repeatables("classpath:db/migration/*.sql"));

            try (Connection connection = connect(database); Statement statement = connection.createStatement()) {
                // No users yet: every system id sequence hands out 1 first.
                for (String sequence : new String[]{"system_id_pat_seq", "system_id_doc_seq", "system_id_cgv_seq", "system_id_adm_seq"}) {
                    assertEquals(1L, scalarLong(statement, "SELECT nextval('" + sequence + "')"), sequence);
                }
                assertEquals(0L, scalarLong(statement, "SELECT COUNT(*) FROM users"), "schema-only path must not create users");
                assertEquals(1L, scalarLong(statement, "SELECT COUNT(*) FROM information_schema.tables "
                        + "WHERE table_schema = 'public' AND table_name = 'idempotency_keys'"));
                assertEquals(2L, scalarLong(statement, "SELECT COUNT(*) FROM information_schema.columns "
                        + "WHERE table_name = 'dependent_access' AND column_name IN ('can_view_billing', 'can_manage_billing')"));
                assertEquals(5L, scalarLong(statement, "SELECT COUNT(*) FROM information_schema.columns "
                        + "WHERE table_name = 'users' AND column_name IN ('email_verified_at', 'must_change_password', "
                        + "'password_changed_at', 'closed_at', 'closure_reason')"));
                assertEquals(6L, scalarLong(statement, "SELECT COUNT(*) FROM information_schema.columns "
                        + "WHERE table_name = 'doctors' AND column_name IN ('verification_status', 'verified_by_system_id', "
                        + "'verified_at', 'rejection_reason', 'licensing_body', 'license_country')"));
                statement.execute(releaseSchemaCheck());
            }
        } finally {
            dropDatabase(database);
        }
    }

    @Test
    void schemaPlusSeed_migratesAnEmptyDatabase_andBackfillsTheNewColumns() throws Exception {
        String database = createDatabase("with_seed");
        try {
            MigrateResult result = migrate(database, "classpath:db/migration", "classpath:db/seed");
            assertTrue(result.success);
            // every versioned file of both folders, plus the repeatable dev seeds
            assertEquals(versions("classpath:db/migration/*.sql").size() + versions("classpath:db/seed/*.sql").size()
                            + repeatables("classpath:db/seed/*.sql"),
                    result.migrationsExecuted);

            try (Connection connection = connect(database); Statement statement = connection.createStatement()) {
                assertTrue(scalarLong(statement, "SELECT COUNT(*) FROM users") > 0, "the seed creates demo users");

                // Each sequence continues after the highest seeded id of its prefix.
                for (String[] pair : new String[][]{{"PAT", "system_id_pat_seq"}, {"DOC", "system_id_doc_seq"},
                        {"CGV", "system_id_cgv_seq"}, {"ADM", "system_id_adm_seq"}}) {
                    long max = scalarLong(statement, "SELECT COALESCE(MAX(CAST(SUBSTRING(system_id FROM 5) AS BIGINT)), 0) "
                            + "FROM users WHERE system_id LIKE '" + pair[0] + "-%'");
                    assertEquals(max + 1, scalarLong(statement, "SELECT nextval('" + pair[1] + "')"), pair[1]);
                }

                // Backfills: existing accounts count as verified; doctors that were active are APPROVED, the rest PENDING.
                assertEquals(0L, scalarLong(statement, "SELECT COUNT(*) FROM users WHERE email_verified_at IS NULL"));
                assertEquals(0L, scalarLong(statement, "SELECT COUNT(*) FROM users WHERE must_change_password"));
                assertEquals(0L, scalarLong(statement,
                        "SELECT COUNT(*) FROM doctors WHERE is_active AND verification_status <> 'APPROVED'"));
                assertEquals(0L, scalarLong(statement,
                        "SELECT COUNT(*) FROM doctors WHERE NOT is_active AND verification_status <> 'PENDING'"));
                assertTrue(scalarLong(statement, "SELECT COUNT(*) FROM doctors WHERE verification_status = 'APPROVED'") > 0);
                // Billing flags are stored as false on grants that predate these columns.
                assertEquals(0L, scalarLong(statement,
                        "SELECT COUNT(*) FROM dependent_access WHERE can_view_billing OR can_manage_billing"));
                verifyProxyDemo(statement);
                SQLException gate = assertThrows(SQLException.class, () -> statement.execute(releaseSchemaCheck()));
                assertTrue(gate.getMessage().contains("development seed"));
            }
        } finally {
            dropDatabase(database);
        }
    }

    @Test
    void schemaOnly_upgradesExistingV22ClinicalRelationships() throws Exception {
        String database = createDatabase("legacy_v22");
        try {
            assertTrue(configuration(database, "classpath:db/migration").target("22").load().migrate().success);
            try (Connection connection = connect(database); Statement statement = connection.createStatement()) {
                insertClinicalFixture(statement);
            }

            assertTrue(configuration(database, "classpath:db/migration").target("72").load().migrate().success);
            try (Connection connection = connect(database); Statement statement = connection.createStatement()) {
                SQLException gate = assertThrows(SQLException.class, () -> statement.execute(releaseSchemaCheck()));
                assertTrue(gate.getMessage().contains("Expected release migration V75"));
            }
            assertTrue(migrate(database, "classpath:db/migration").success);
            assertTrue(configuration(database, "classpath:db/migration").load().validateWithResult().validationSuccessful);
            try (Connection connection = connect(database); Statement statement = connection.createStatement()) {
                assertEquals(3L, scalarLong(statement, "SELECT COUNT(*) FROM users WHERE email_verified_at = created_at"));
                assertEquals(1L, scalarLong(statement,
                        "SELECT COUNT(*) FROM doctors WHERE system_id = 'DOC-50001' AND verification_status = 'APPROVED'"));
                assertEquals(50002L, scalarLong(statement, "SELECT nextval('system_id_pat_seq')"));
                assertEquals(1L, scalarLong(statement, """
                        SELECT COUNT(*) FROM consultations c JOIN appointments a USING (appointment_id)
                        WHERE c.patient_system_id = a.patient_system_id AND c.doctor_system_id = a.doctor_system_id
                        """));
                statement.execute(releaseSchemaCheck());
            }
        } finally {
            dropDatabase(database);
        }
    }

    @Test
    void schemaOnly_restoresSyntheticBackupIntoANewDatabase() throws Exception {
        String source = createDatabase("backup_source");
        String archive = "/tmp/" + source + ".dump";
        try {
            assertTrue(migrate(source, "classpath:db/migration").success);
            try (Connection connection = connect(source); Statement statement = connection.createStatement()) {
                insertClinicalFixture(statement);
                statement.execute("""
                        INSERT INTO dependent_access (caregiver_system_id, patient_system_id, relationship,
                                                      access_level, can_view_lab_results)
                        VALUES ('CGV-50001', 'PAT-50001', 'Parent', 'CUSTOM', TRUE);
                        SELECT setval('system_id_pat_seq', 50001);
                        """);
            }

            long dumpStarted = System.nanoTime();
            postgresCommand("pg_dump", "--username", postgres.getUsername(), "--dbname", source,
                    "--format=custom", "--no-owner", "--no-privileges", "--file", archive);
            long dumpMillis = elapsedMillis(dumpStarted);
            long bytes = Long.parseLong(postgresCommand("stat", "-c", "%s", archive).strip());
            assertTrue(bytes > 0, "backup archive is empty");

            try (Connection connection = connect(source); Statement statement = connection.createStatement()) {
                assertEquals(1, statement.executeUpdate("UPDATE users SET first_name = 'After snapshot' "
                        + "WHERE system_id = 'PAT-50001'"));
            }

            long recoveryStarted = System.nanoTime();
            String restored = createDatabase("backup_restore");
            try {
                postgresCommand("pg_restore", "--username", postgres.getUsername(), "--dbname", restored,
                        "--exit-on-error", "--single-transaction", "--no-owner", "--no-privileges", archive);
                long restoreMillis = elapsedMillis(recoveryStarted);

                var validation = configuration(restored, "classpath:db/migration").load().validateWithResult();
                assertTrue(validation.validationSuccessful, () -> String.valueOf(validation.errorDetails));
                try (Connection connection = connect(restored); Statement statement = connection.createStatement()) {
                    statement.execute(releaseSchemaCheck());
                    assertEquals(3L, scalarLong(statement, "SELECT COUNT(*) FROM users"));
                    assertEquals(1L, scalarLong(statement, """
                            SELECT COUNT(*)
                            FROM consultations c JOIN appointments a USING (appointment_id)
                            JOIN users u ON u.system_id = c.patient_system_id
                            JOIN dependent_access da ON da.patient_system_id = u.system_id
                            WHERE u.system_id = 'PAT-50001' AND u.first_name = 'Synthetic'
                                AND c.patient_system_id = a.patient_system_id AND c.doctor_system_id = a.doctor_system_id
                                AND da.caregiver_system_id = 'CGV-50001' AND da.can_view_lab_results
                                AND NOT da.can_manage_billing
                            """));
                    assertEquals(50002L, scalarLong(statement, "SELECT nextval('system_id_pat_seq')"));
                }
                System.out.printf("Recovery rehearsal archive_bytes=%d dump_ms=%d restore_ms=%d verified_recovery_ms=%d%n",
                        bytes, dumpMillis, restoreMillis, elapsedMillis(recoveryStarted));
            } finally {
                dropDatabase(restored);
            }
        } finally {
            try {
                postgresCommand("rm", "-f", archive);
            } finally {
                dropDatabase(source);
            }
        }
    }

    // ==================== HELPERS ====================

    private static void verifyProxyDemo(Statement statement) throws Exception {
        assertEquals(4L, scalarLong(statement, """
                WITH expected(email, complaint, diagnosis) AS (VALUES
                    ('nyasha.moyo@example.test', 'Cancer care follow-up', 'Breast cancer'),
                    ('mavis.ncube@example.test', 'Vision loss with cataracts', 'Bilateral cataracts'),
                    ('tendai.dube@example.test', 'Stomach upset', 'Abdominal discomfort'),
                    ('thomas.dube@carenexus.com', 'Recurring headaches', 'Headache'))
                SELECT COUNT(DISTINCT u.system_id)
                  FROM expected e JOIN users u USING (email)
                  JOIN dependent_access g ON g.patient_system_id = u.system_id
                  JOIN users caregiver ON caregiver.system_id = g.caregiver_system_id
                  JOIN appointments a ON a.patient_system_id = u.system_id
                  JOIN consultations c ON c.appointment_id = a.appointment_id
                    AND c.patient_system_id = a.patient_system_id AND c.doctor_system_id = a.doctor_system_id
                  JOIN medical_records r ON r.consultation_id = c.consultation_id
                 WHERE caregiver.email = 'sarah.dube@carenexus.com'
                   AND g.is_active AND g.can_view_records AND g.can_view_consultations
                   AND g.can_view_appointments AND g.can_schedule_appointments
                   AND c.chief_complaint = e.complaint AND c.diagnosis = e.diagnosis
                   AND a.status = 'COMPLETED' AND c.status = 'COMPLETED'
                   AND c.created_at >= CURRENT_DATE - 5 AND c.completed_at < LOCALTIMESTAMP
                   AND r.patient_system_id = u.system_id AND r.doctor_system_id = c.doctor_system_id
                   AND r.source = 'CONSULTATION' AND r.record_type = 'CONSULT' AND NOT r.is_deleted
                   AND r.title = c.chief_complaint AND r.description = c.clinical_notes
                """));
        assertEquals(3L, scalarLong(statement, """
                SELECT COUNT(*) FROM users u
                  JOIN dependent_access g ON g.patient_system_id = u.system_id
                  JOIN consent_records s ON s.access_id = g.access_id AND s.patient_system_id = u.system_id
                 WHERE u.email IN ('nyasha.moyo@example.test', 'mavis.ncube@example.test', 'tendai.dube@example.test')
                   AND u.password_hash IS NULL AND g.authorized_by_system_id = u.system_id
                   AND g.access_level = 'CUSTOM' AND NOT g.can_join_calls AND NOT g.can_message_care_team
                   AND s.event_kind = 'GRANTED' AND s.granted_by_system_id = u.system_id
                """));

        // A repeat cannot re-enable access or attach another history to an existing account.
        assertEquals(1, statement.executeUpdate("""
                UPDATE dependent_access SET is_active = FALSE, revoked_at = LOCALTIMESTAMP
                 WHERE patient_system_id = (SELECT system_id FROM users WHERE email = 'nyasha.moyo@example.test')
                """));
        String totalRows = """
                SELECT (SELECT COUNT(*) FROM users) + (SELECT COUNT(*) FROM patients)
                     + (SELECT COUNT(*) FROM dependent_access) + (SELECT COUNT(*) FROM consent_records)
                     + (SELECT COUNT(*) FROM appointments) + (SELECT COUNT(*) FROM consultations)
                     + (SELECT COUNT(*) FROM medical_records)
                """;
        long before = scalarLong(statement, totalRows);
        statement.execute(new ClassPathResource("db/seed/R__dev_seed_44_proxy_patients.sql")
                .getContentAsString(StandardCharsets.UTF_8));
        assertEquals(before, scalarLong(statement, totalRows));
        assertEquals(1L, scalarLong(statement, """
                SELECT COUNT(*) FROM dependent_access
                 WHERE patient_system_id = (SELECT system_id FROM users WHERE email = 'nyasha.moyo@example.test')
                   AND NOT is_active AND revoked_at IS NOT NULL
                """));
    }

    private static void insertClinicalFixture(Statement statement) throws SQLException {
        statement.execute("""
                INSERT INTO users (first_name, last_name, system_id, email, role) VALUES
                    ('Synthetic', 'Patient', 'PAT-50001', 'legacy-patient@example.test', 'PATIENT'),
                    ('Synthetic', 'Clinician', 'DOC-50001', 'legacy-clinician@example.test', 'DOCTOR'),
                    ('Synthetic', 'Caregiver', 'CGV-50001', 'legacy-caregiver@example.test', 'CAREGIVER');
                INSERT INTO patients (system_id) VALUES ('PAT-50001');
                INSERT INTO doctors (system_id, license_no) VALUES ('DOC-50001', 'SYNTHETIC-LICENCE');
                INSERT INTO caregivers (system_id) VALUES ('CGV-50001');
                INSERT INTO appointments (appointment_id, patient_system_id, doctor_system_id, scheduled_at)
                    VALUES (100, 'PAT-50001', 'DOC-50001', TIMESTAMP '2026-11-18 09:00:00');
                INSERT INTO consultations (appointment_id, patient_system_id, doctor_system_id)
                    VALUES (100, 'PAT-50001', 'DOC-50001');
                """);
    }

    private String postgresCommand(String... command) throws Exception {
        var result = postgres.execInContainer(command);
        assertEquals(0, result.getExitCode(), () -> command[0] + " failed: " + result.getStderr());
        return result.getStdout();
    }

    private static long elapsedMillis(long started) {
        return Duration.ofNanos(System.nanoTime() - started).toMillis();
    }

    private static String releaseSchemaCheck() throws Exception {
        Path fromRoot = Path.of("scripts", "check-release-schema.sql");
        return Files.readString(Files.isRegularFile(fromRoot) ? fromRoot : Path.of("../..").resolve(fromRoot));
    }

    private static Set<String> versions(String locationPattern) throws Exception {
        Set<String> versions = new TreeSet<>();
        for (Resource resource : new PathMatchingResourcePatternResolver().getResources(locationPattern)) {
            String name = resource.getFilename();
            Matcher matcher = name == null ? null : VERSIONED.matcher(name);
            if (matcher != null && matcher.matches()) {
                // "23_1" and "23.1" are the same Flyway version
                assertTrue(versions.add(matcher.group(1).replace('_', '.')),
                        "duplicate version " + matcher.group(1) + " in " + locationPattern);
            }
        }
        return versions;
    }

    private static int repeatables(String locationPattern) throws Exception {
        int count = 0;
        for (Resource resource : new PathMatchingResourcePatternResolver().getResources(locationPattern)) {
            if (resource.getFilename() != null && resource.getFilename().startsWith("R__")) {
                count++;
            }
        }
        return count;
    }

    /** Same settings as spring.flyway in application.yml. */
    private MigrateResult migrate(String database, String... locations) {
        return configuration(database, locations).load().migrate();
    }

    private FluentConfiguration configuration(String database, String... locations) {
        return Flyway.configure()
                .dataSource(jdbcUrl(database), postgres.getUsername(), postgres.getPassword())
                .locations(locations)
                .baselineOnMigrate(true)
                .baselineVersion("0");
    }

    private String createDatabase(String label) throws Exception {
        String database = "migration_" + label + "_" + UUID.randomUUID().toString().replace("-", "").substring(0, 12);
        try (Connection connection = connect(postgres.getDatabaseName()); Statement statement = connection.createStatement()) {
            statement.execute("CREATE DATABASE " + database);
        }
        return database;
    }

    private void dropDatabase(String database) throws Exception {
        try (Connection connection = connect(postgres.getDatabaseName()); Statement statement = connection.createStatement()) {
            statement.execute("DROP DATABASE IF EXISTS " + database + " WITH (FORCE)");
        }
    }

    private Connection connect(String database) throws Exception {
        return DriverManager.getConnection(jdbcUrl(database), postgres.getUsername(), postgres.getPassword());
    }

    private String jdbcUrl(String database) {
        return "jdbc:postgresql://" + postgres.getHost() + ":" + postgres.getMappedPort(PostgreSQLContainer.POSTGRESQL_PORT)
                + "/" + database;
    }

    private static long scalarLong(Statement statement, String sql) throws Exception {
        try (ResultSet rs = statement.executeQuery(sql)) {
            assertTrue(rs.next());
            return rs.getLong(1);
        }
    }
}
