# CareNexus release and recovery runbook

The release lead uses this runbook with operations, QA, clinical and privacy owners to stage one candidate, decide whether to promote it, and recover if a release or provider fails. The repository has [Fly API staging](../../backend/carenexus-api/fly.toml), [Fly web staging](../../frontend/fly.toml) and [Vercel web packaging](../../frontend/vercel.json). Production app names, regions, secrets and DNS come from the approved launch configuration. Use the [launch checklist](../../TODO.md) for acceptance decisions.

## Prepare the release record

1. Record the release lead, deployer, data owner, clinical and privacy escalation contacts, support owner and next update time. Record the approved recovery time objective (RTO), recovery point objective (RPO), maximum rollout downtime and escalation thresholds. Keep unapproved values open.
2. Select one reviewed, committed source SHA and a successful [CI run](../../.github/workflows/ci.yml) for that SHA. Review the backend, web, selected browser suites, migration guard, secret and dependency checks, and native bundle checks where relevant. Confirm that the release build has the intended environment's API and web origins, associated-domain identifiers, and enabled providers. Inlined Expo values differ by environment, so verify the artifact built for each target.
3. Record the previous known-good API and web image digests or Vercel deployment ID, configuration revision, Flyway schema head, exposed mobile versions and rollback decision. Bind each new image digest or deployment ID to the candidate SHA. Retain the associated reports and prior artifacts for the agreed rollback window.
4. Follow [environment and provider configuration](../../README.md#environments-and-profiles). Verify the direct TLS PostgreSQL connection, approved production provider modes, dedicated scrape credential and the pre-change database and file recovery points. Stage with separate databases, buckets or volumes and credentials. Review CORS, CSP, account-link origins and LiveKit URLs together.

Export `RELEASE_COMMIT_SHA` as the full commit SHA from the approved release record. Run this from the intended release checkout before creating artifacts.

```bash
(
  set -eu
  test -z "$(git status --porcelain)"
  test "$(git rev-parse --verify HEAD)" = "${RELEASE_COMMIT_SHA:?}"
  bash scripts/check-migrations.sh origin/main
)
```

## Stage immutable artifacts

Build the API and web images from the selected SHA using [the API Dockerfile](../../backend/carenexus-api/Dockerfile) and [the web Dockerfile](../../frontend/Dockerfile). The checked-in Fly API staging manifest uses the `volume-owner` target with one API machine and the volume mounted at `/data`. Keep that topology while staging uses local storage. For the Fly build, set the approved image repositories, Fly machine platform such as `linux/amd64`, and the public arguments for the same target. Set `RELEASE_ARTIFACT_RECORD_DIR` to a protected absolute path for this candidate and environment. Use `RELEASE_API_IMAGE_TARGET=runtime` for a deployment that starts the API as an unprivileged user without the volume ownership step. Sign in to the approved registry before running the build and preserve the returned digests. Vercel uses `frontend` as the project root and `npm run vercel-build`. Review its environment and deployment ID before assigning a domain.

```bash
(
  set -eu
  test -z "$(git status --porcelain)"
  release_sha=${RELEASE_COMMIT_SHA:?}
  test "$(git rev-parse --verify HEAD)" = "$release_sha"
  mkdir -p "${RELEASE_ARTIFACT_RECORD_DIR:?}"
  docker buildx build --push --platform "${RELEASE_IMAGE_PLATFORM:?}" --target "${RELEASE_API_IMAGE_TARGET:-volume-owner}" \
    --label "org.opencontainers.image.revision=$release_sha" \
    --metadata-file "$RELEASE_ARTIFACT_RECORD_DIR/api-build.json" \
    --tag "${RELEASE_API_IMAGE_REPO:?}:$release_sha" backend/carenexus-api
  docker buildx build --push --platform "${RELEASE_IMAGE_PLATFORM:?}" \
    --label "org.opencontainers.image.revision=$release_sha" \
    --build-arg "EXPO_PUBLIC_API_URL=${RELEASE_API_ORIGIN:?}" \
    --build-arg "EXPO_PUBLIC_SUPPORT_EMAIL=${RELEASE_SUPPORT_EMAIL:-}" \
    --build-arg "CARENEXUS_IOS_LINK_APP_ID=${CARENEXUS_IOS_LINK_APP_ID:-}" \
    --build-arg "CARENEXUS_ANDROID_PACKAGE=${CARENEXUS_ANDROID_PACKAGE:-}" \
    --build-arg "CARENEXUS_ANDROID_LINK_FINGERPRINTS=${CARENEXUS_ANDROID_LINK_FINGERPRINTS:-}" \
    --metadata-file "$RELEASE_ARTIFACT_RECORD_DIR/web-build.json" \
    --tag "${RELEASE_WEB_IMAGE_REPO:?}:$release_sha" frontend
  api_digest=$(jq -er '."containerimage.digest" | select(test("^sha256:[a-f0-9]{64}$"))' "$RELEASE_ARTIFACT_RECORD_DIR/api-build.json")
  web_digest=$(jq -er '."containerimage.digest" | select(test("^sha256:[a-f0-9]{64}$"))' "$RELEASE_ARTIFACT_RECORD_DIR/web-build.json")
  printf '%s@%s\n' "$RELEASE_API_IMAGE_REPO" "$api_digest"
  printf '%s@%s\n' "$RELEASE_WEB_IMAGE_REPO" "$web_digest"
)
```

Once the backup and change approvals are recorded, deploy the approved API image first so Flyway can migrate and Hibernate can validate the schema. Use the retained digest and explicit application and config paths. The variables below must point to the selected environment's approved files and apps. Run the second command after the API is healthy and the schema check passes.

```bash
fly deploy --config "${RELEASE_API_FLY_CONFIG:?}" --app "${RELEASE_API_APP:?}" --image "${RELEASE_API_IMAGE_DIGEST:?}"
fly checks list --app "${RELEASE_API_APP:?}"
fly releases --app "${RELEASE_API_APP:?}" --image
psql -X -v ON_ERROR_STOP=1 -f scripts/check-release-schema.sql
```

```bash
fly deploy --config "${RELEASE_WEB_FLY_CONFIG:?}" --app "${RELEASE_WEB_APP:?}" --image "${RELEASE_WEB_IMAGE_DIGEST:?}"
fly checks list --app "${RELEASE_WEB_APP:?}"
fly releases --app "${RELEASE_WEB_APP:?}" --image
```

Point `psql` at the approved read-only service for the same target before running the schema check. On Vercel, use the retained production-target deployment with reviewed build-time configuration when promoting the web app. Verify the linked team and project first, and monitor the promotion until the production domain resolves to that deployment. [Fly deploy reference](https://docs.fly.io/flyctl/cmd/fly_deploy) · [Vercel promotion reference](https://vercel.com/docs/cli/promote)

```bash
vercel inspect "${RELEASE_VERCEL_DEPLOYMENT:?}" --wait --scope "${RELEASE_VERCEL_TEAM:?}"
vercel promote "${RELEASE_VERCEL_DEPLOYMENT:?}" --scope "${RELEASE_VERCEL_TEAM:?}"
```

## Record signed mobile builds

Use the checkout of the approved release SHA and the release team's linked Expo project with provisioned Apple and Android signing credentials. Export the approved `CARENEXUS_EAS_PROJECT_ID`, `CARENEXUS_IOS_BUNDLE_ID`, `CARENEXUS_ANDROID_PACKAGE`, `EXPO_PUBLIC_API_URL` and `EXPO_PUBLIC_WEB_URL` for the selected environment. Configure the same values in the corresponding Expo environment used by remote builders. Use `staging` for the internal device builds and `production` for store binaries. Trigger the build with the release team's authenticated EAS CLI after the first interactive setup. [Expo build CI setup](https://docs.expo.dev/build/building-on-ci/) · [EAS CLI reference](https://docs.expo.dev/eas/cli/)

Both profiles pin the official SDK 56 native template. SDK upgrades need a matching template and a fresh prebuild check of the generated iOS entitlements and Android app links. [EAS build profiles](https://docs.expo.dev/eas/json/) · [Expo native generation](https://docs.expo.dev/workflow/continuous-native-generation/#templates)

```bash
(
  set -eu
  cd frontend
  test -z "$(git status --porcelain)"
  test "$(git rev-parse --verify HEAD)" = "${RELEASE_COMMIT_SHA:?}"
  : "${CARENEXUS_EAS_PROJECT_ID:?}" "${CARENEXUS_IOS_BUNDLE_ID:?}" "${CARENEXUS_ANDROID_PACKAGE:?}"
  : "${EXPO_PUBLIC_API_URL:?}" "${EXPO_PUBLIC_WEB_URL:?}"
  export CARENEXUS_MOBILE_ENVIRONMENT="${RELEASE_MOBILE_PROFILE:?}"
  eas build --platform all --profile "$CARENEXUS_MOBILE_ENVIRONMENT" --non-interactive --wait --freeze-credentials
)
```

Set `RELEASE_IOS_BUILD_ID` and `RELEASE_ANDROID_BUILD_ID` from the associated successful EAS builds. The metadata receipt checks both build records against the approved identifiers and commit and omits temporary archive and log links. Download the corresponding binaries from Expo and retain their SHA-256 hashes with this receipt. Install the staging binaries on the approved devices and attach the mobile pilot evidence before promotion. [EAS build view](https://docs.expo.dev/eas/cli/#eas-buildview-build_id)

```bash
(
  set -eu
  umask 077
  cd frontend
  test -z "$(git status --porcelain)"
  export CARENEXUS_MOBILE_ENVIRONMENT="${RELEASE_MOBILE_PROFILE:?}"
  source_sha=${RELEASE_COMMIT_SHA:?}
  test "$(git rev-parse --verify HEAD)" = "$source_sha"
  build_records=$(mktemp -d)
  trap 'rm -rf -- "$build_records"' EXIT
  eas build:view "${RELEASE_IOS_BUILD_ID:?}" --json > "$build_records/ios.json"
  eas build:view "${RELEASE_ANDROID_BUILD_ID:?}" --json > "$build_records/android.json"
  node scripts/record-eas-release.mjs "$CARENEXUS_MOBILE_ENVIRONMENT" "$source_sha" \
    "$build_records/ios.json" "$build_records/android.json" > "$build_records/receipt.json"
  ios_id=$(jq -er '.builds.ios.id' "$build_records/receipt.json")
  android_id=$(jq -er '.builds.android.id' "$build_records/receipt.json")
  mkdir -p "${RELEASE_ARTIFACT_RECORD_DIR:?}"
  receipt="$RELEASE_ARTIFACT_RECORD_DIR/mobile-$CARENEXUS_MOBILE_ENVIRONMENT-$source_sha-$ios_id-$android_id.json"
  set -C
  cat "$build_records/receipt.json" > "$receipt"
)
```

## Verify the deployed pair

Use the configured HTTPS origins as `RELEASE_API_ORIGIN` and `RELEASE_WEB_ORIGIN` without trailing slashes. For staged web on Fly, also check `/healthz` on the Nginx service. Capture HTTP status, timing, release IDs and any correlation IDs in the evidence record.

Check both the clean account-deletion URL and its explicit `.html` export. Expo can serve the same HTML shell for multiple routes, and the clean URL can return HTTP 200 through the fallback. The explicit export must return HTTP 200 directly. In a fresh, signed-out browser session, open `/legal/account-deletion` directly and record that the page displays **Delete your CareNexus account** and **Sign in to manage your account**.

```bash
(
  set -euo pipefail
  web_probe=$(mktemp -d)
  trap 'rm -rf -- "$web_probe"' EXIT

  check_web_page() {
    local route=$1 headers=$2 result
    result=$(curl --silent --show-error --proto '=https' --max-time 15 \
      --output /dev/null --dump-header "$headers" --write-out '%{http_code} %{time_total}' \
      "${RELEASE_WEB_ORIGIN:?}$route")
    printf '%s %s\n' "$route" "$result"
    [[ "$result" == '200 '* ]]
  }

  for endpoint in /actuator/health /actuator/health/liveness /actuator/health/readiness; do
    curl --fail --silent --show-error --proto '=https' --max-time 15 "${RELEASE_API_ORIGIN:?}$endpoint" |
      jq -e '.status == "UP"'
  done
  check_web_page / "$web_probe/home.headers"
  check_web_page /legal/account-deletion "$web_probe/account-deletion.headers"
  check_web_page /legal/account-deletion.html "$web_probe/account-deletion-export.headers"
  tr -d '\r' < "$web_probe/account-deletion.headers" | grep -iFx 'referrer-policy: no-referrer'
  node --input-type=commonjs - "$web_probe/home.headers" "$web_probe/account-deletion.headers" <<'NODE'
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');

for (const file of process.argv.slice(2)) {
  const policies = readFileSync(file, 'utf8').split(/\r?\n/)
    .filter(line => /^content-security-policy:/i.test(line))
    .flatMap(line => line.slice(line.indexOf(':') + 1).split(','));
  assert.equal(policies.length, 1, 'Expected one enforced Content-Security-Policy for ' + file);
  const scriptDirectives = policies[0].split(';').map(directive => directive.trim().split(/\s+/))
    .filter(([name]) => /^script-src(?:-elem|-attr)?$/i.test(name));
  assert.equal(scriptDirectives.length, 1, 'Expected the build script policy for ' + file);
  const [directive, ...sources] = scriptDirectives[0];
  assert.equal(directive.toLowerCase(), 'script-src', 'Expected script-src for ' + file);
  assert.match(sources.join(' '), /^'self'(?: 'sha256-[A-Za-z0-9+/]{43}=')*$/,
    'Expected only same-origin scripts and build hashes for ' + file);
}
NODE
  curl --fail --silent --show-error --proto '=https' --max-time 15 --output /dev/null --dump-header - -X OPTIONS \
    -H "Origin: $RELEASE_WEB_ORIGIN" -H 'Access-Control-Request-Method: GET' \
    -H 'Access-Control-Request-Headers: authorization' "$RELEASE_API_ORIGIN/api/settings/public" |
    tr -d '\r' | grep -iFx "access-control-allow-origin: $RELEASE_WEB_ORIGIN"
)
```

When native distribution is in scope, run this check from the repository root with the approved `CARENEXUS_IOS_LINK_APP_ID`, `CARENEXUS_ANDROID_PACKAGE` and `CARENEXUS_ANDROID_LINK_FINGERPRINTS` for the signed builds under test. Both association URLs must return JSON directly over HTTPS. Record the signed-device results for the account links and their browser fallback as well.

```bash
(
  set -euo pipefail
  links_probe=$(mktemp -d)
  trap 'rm -rf -- "$links_probe"' EXIT

  fetch_association() {
    local route=$1 file=$2 result
    result=$(curl --silent --show-error --proto '=https' --max-time 15 \
      --output "$file" --write-out '%{http_code} %{content_type}' \
      "${RELEASE_WEB_ORIGIN:?}$route")
    printf '%s %s\n' "$route" "$result"
    case "$result" in
      '200 application/json'|'200 application/json;'*) ;;
      *) return 1 ;;
    esac
  }

  fetch_association /.well-known/apple-app-site-association "$links_probe/apple.json"
  jq -e --arg id "${CARENEXUS_IOS_LINK_APP_ID:?}" \
    --slurpfile accountPaths frontend/config/mobile-account-paths.json \
    '. == {applinks: {details: [{appIDs: [$id], components: ($accountPaths[0] | map({"/": .}))}]}}' \
    "$links_probe/apple.json"

  fetch_association /.well-known/assetlinks.json "$links_probe/android.json"
  jq -e --arg package "${CARENEXUS_ANDROID_PACKAGE:?}" \
    --arg fingerprints "${CARENEXUS_ANDROID_LINK_FINGERPRINTS:?}" '
      ($fingerprints | split(",") | map(gsub("^[[:space:]]+|[[:space:]]+$"; "") | ascii_upcase)
        | map(select(length > 0)) | unique) as $expected
      | ($expected | length > 0 and all(test("^([A-F0-9]{2}:){31}[A-F0-9]{2}$")))
        and length == 1
        and .[0].relation == ["delegate_permission/common.handle_all_urls"]
        and .[0].target.namespace == "android_app"
        and .[0].target.package_name == $package
        and (.[0].target.sha256_cert_fingerprints | sort) == $expected
    ' "$links_probe/android.json"
)
```

Try verified email, clinician approval, role permission changes and the scoped booking and billing journeys with synthetic staging accounts. Include browser and signed-device evidence when those surfaces are part of the release.

Run the [read-only smoke](../../frontend/scripts/staging-smoke.mjs) to check the public API contract, direct responses for the homepage and account-deletion export, and HSTS on both HTTPS pages. It needs no test accounts or browser.

```bash
(
  cd frontend
  SMOKE_API="${RELEASE_API_ORIGIN:?}" SMOKE_WEB="${RELEASE_WEB_ORIGIN:?}" npm run smoke:staging -- --public-only
)
```

The full staging smoke creates accounts and assumes the checked-in Fly staging email-verification setting. Use it on an approved isolated test stage whose configuration matches that contract. Supply `SMOKE_ADMIN_EMAIL`, `SMOKE_ADMIN_PASSWORD` and `SMOKE_ADMIN_TOTP_SECRET` for its dedicated test administrator via the approved secret store, or provide `SMOKE_ENV_FILE` with that restricted fixture configuration. The smoke stops before creating accounts if a public preflight check fails. Use the final origins so their checks receive direct responses. The test cancels its booking and revokes its grant. Schedule cleanup of the synthetic accounts and retain redacted results. On production-like staging, keep verified email enabled and exercise the real relay, controlled inbox and recovery flows separately. Confirm each required flow passed and review skipped checks as well as the process exit status.

```bash
(
  cd frontend
  SMOKE_API="${RELEASE_API_ORIGIN:?}" SMOKE_WEB="${RELEASE_WEB_ORIGIN:?}" npm run smoke:staging
)
```

Promote once the evidence and scope meet the approved launch gates. During the controlled pilot, watch errors, booking, reminders, delivery and enabled payment or video operations. Pause promotion if the release fails its smoke checks, loses permission or audit integrity, risks missed clinical follow-up, or exceeds agreed downtime or error thresholds. Clinical and support owners switch to the approved continuity process for affected appointments, reminders and messages.

## Roll back or recover forward

1. Record the incident start in UTC, affected versions and capabilities, and the last known-good artifact. Pause further rollout and coordinate writes with the data owner before a data recovery decision.
2. On the migrated staging database, confirm the prior API starts and supports authentication, booking and data reads with the current schema and the providers that will stay in use. Compare the API contracts for installed mobile clients. If the prior artifact cannot run with the migrated schema or providers, use a tested forward fix or approve recovery to a consistent database and storage point with a plan for writes after that point.
3. A web-only issue can use the prior compatible web digest or Vercel deployment. For an API or paired rollback, apply the rehearsed order for the versions in the release record. On Fly deploy the known-good digest with its compatible config. On Vercel select the recorded prior deployment and confirm that the project's rollback policy supports it. Then re-run health, scoped roles and validation checks on the restored pair. [Fly deploy reference](https://docs.fly.io/flyctl/cmd/fly_deploy) · [Vercel rollback reference](https://vercel.com/docs/cli/rollback)

```bash
fly deploy --config "${ROLLBACK_API_FLY_CONFIG:?}" --app "${RELEASE_API_APP:?}" --image "${ROLLBACK_API_IMAGE_DIGEST:?}"
fly deploy --config "${ROLLBACK_WEB_FLY_CONFIG:?}" --app "${RELEASE_WEB_APP:?}" --image "${ROLLBACK_WEB_IMAGE_DIGEST:?}"
```

```bash
vercel rollback "${ROLLBACK_VERCEL_DEPLOYMENT:?}" --scope "${RELEASE_VERCEL_TEAM:?}"
```

4. Treat migrations as forward-only. Restore PostgreSQL and the corresponding file object versions or volume into an isolated target with the API stopped. Confirm [schema invariants](../../scripts/check-release-schema.sql), representative linked record counts and object checksums. Test Flyway validation, authorized downloads and the MFA key recovery path on a disposable copy of that restore with provider credentials and egress isolated. Preserve the source and the verified recovery point for reconciliation.
5. Measure elapsed outage and verified recovery time. Record the oldest unrecovered write and the recoverable database and storage timestamps against the approved RPO. Reconcile payments, outbound deliveries, bookings and call state before resuming writes or jobs. Device rollout can be halted on the distribution platform while the impact on installed versions is managed through tested API compatibility.

For a local synthetic rehearsal, run the migration backup and restore test with PostgreSQL 16 in Testcontainers. Use its timings and resulting checks as local evidence. For hosted acceptance, record the encrypted snapshot and object recovery IDs, tier and retention, restore duration, actual recovery point, result and verifier in the release record.

```bash
(
  cd backend/carenexus-api
  ./mvnw -B -ntp '-Dtest=MigrationPathsTest#schemaOnly_restoresSyntheticBackupIntoANewDatabase' test
)
```

### Verify restored document and export files

Use this check for a restored private volume, or for restored objects made available at that path in the isolated rehearsal. Keep the restored data offline while it runs. Point `psql` at the isolated restored database with a read-only credential. Set `RESTORE_RECOVERY_AT` to the approved recovery timestamp in RFC 3339 form, such as `2026-11-23T15:30:00Z`. Set `SCHEDULING_TIME_ZONE` to the clinic time zone in that database and `RESTORED_STORAGE_DIR` to the restored file root.

```bash
(
  set -euo pipefail
  psql -Xq -v ON_ERROR_STOP=1 -v recovery_at="${RESTORE_RECOVERY_AT:?}" \
    -v clinic_timezone="${SCHEDULING_TIME_ZONE:?}" -f scripts/list-restored-files.sql |
    python3 scripts/check-restored-files.py "${RESTORED_STORAGE_DIR:?}"
)
```

The check verifies the byte counts and SHA-256 values for active and retained soft-deleted documents with managed file keys. It reads each nonempty export that was ready at the recovery point and counts legacy document locators without printing their values. Verify the export backup checksums and check legacy document locations separately. Retain the aggregate result and compare its counts to the expected snapshot inventory. Follow with authorized download tests on the disposable restore.

## Scrape, alert and triage

Configure Prometheus with the API's `/actuator/prometheus` over HTTPS. Keep the dedicated `METRICS_SCRAPE_TOKEN` in the API's secret store and mount its value as a credentials file on the scraper. Configure an external HTTP check for API readiness and the actual serving web origin. Use approved alert and log destinations with scoped access. [Prometheus scrape configuration](https://prometheus.io/docs/prometheus/latest/configuration/configuration/)

```yaml
rule_files:
  - /etc/prometheus/rules/carenexus-alerts.yml
scrape_configs:
  - job_name: carenexus-api
    scheme: https
    metrics_path: /actuator/prometheus
    honor_labels: false
    authorization:
      type: Bearer
      credentials_file: /run/secrets/carenexus_metrics_token
    static_configs:
      - targets: [api.example.com]
```

Copy [the example alert rules](prometheus-alerts.yml) into the scraper's rule path and tune them for the approved topology and limits. Scope the scrape and alert rules to each environment. With `honor_labels: false`, an application `job` tag is scraped as `exported_job` and target selection still uses `job="carenexus-api"`. Newly observed failure series are included for one lookback window, so compare with current status if the scraper recently recovered. Validate the deployed config with `promtool check config`. Run `promtool check rules docs/operations/prometheus-alerts.yml` and `promtool test rules docs/operations/prometheus-alerts.test.yml` to validate the examples and simulate the first observed job and delivery failures and a scrape outage. [Prometheus label conflict behavior](https://prometheus.io/docs/prometheus/latest/configuration/configuration/#scrape_config)

With the release credential obtained through the secret store, run an anonymous and authenticated probe. `RELEASE_METRICS_CURL_CONFIG` is a protected, temporary config containing the `Authorization` header and kept out of release logs. Expect HTTP 401 anonymously and HTTP 200 on the authenticated probe. Use the application integration test for the explicit patient, doctor and caregiver refusals and to verify metric changes under a synthetic job issue.

```bash
curl --silent --show-error --max-time 15 --output /dev/null --write-out '%{http_code}\n' \
  "${RELEASE_API_ORIGIN:?}/actuator/prometheus"
curl --fail --silent --show-error --max-time 15 --output /dev/null --write-out '%{http_code}\n' \
  --config "${RELEASE_METRICS_CURL_CONFIG:?}" "${RELEASE_API_ORIGIN:?}/actuator/prometheus"
```

```bash
(
  cd backend/carenexus-api
  ./mvnw -B -ntp '-Dtest=ObservabilityIntegrationTest,MetricsScrapeAuthenticationFilterTest,JobSupportTest,OutboundMessageWorkerTest' test
)
```

| Signal | First action |
| --- | --- |
| External availability or scrape failure | Check API health/readiness, web response and Fly service checks. Compare from inside and outside the hosting boundary. Check scraper credentials if public health still passes. |
| `carenexus_jobs_runs_total` with `outcome="failure"` | Identify `exported_job`, last successful run, pool pressure and dependency errors. Use `carenexus_jobs_duration_seconds` to distinguish slower runs. |
| `carenexus_outbound_messages_total` with `outcome="failed"` | Check the provider for availability, then age and volume of pending work. Confirm actual inbox or device delivery with a controlled account. A provider's acceptance and end delivery are separate checkpoints. |
| Stalled payments, calls or outbox | Run the [read-only queue checks](check-queues.sql) with the correct clinic time zone. Compare findings with the previous window, signed provider events and the scoped administrative view. Reconcile with billing or clinical owners before resending or adjusting state. |

```bash
psql -X -v ON_ERROR_STOP=1 -v clinic_timezone="${SCHEDULING_TIME_ZONE:-Africa/Harare}" \
  -f docs/operations/check-queues.sql
```

Have the on-call owner trigger and clear a representative alert on an isolated staging stack for each applicable signal. Use a controlled synthetic job and delivery failure and a dedicated sandbox recipient. Capture the page, recipient role, acknowledgement and recovery times. The queue check reports aggregate counts. A scheduled queue alert requires the hosting team's chosen monitor. Review log excerpts for tokens, message bodies, clinical content and other personal data before retaining evidence. Correlate with `X-Request-Id` and keep restricted originals under the approved retention policy.

## Incident and continuity exercise

1. Open an incident record. Name the incident lead, technical responder, privacy and clinical contacts and support owner. Record UTC timestamps, release identifiers, symptoms, affected capabilities and approved escalation contacts.
2. Contain impact with the smallest tested action. Keep authorization and audit controls active. For suspected privacy exposure, involve the privacy owner immediately and preserve restricted evidence. The owner applies the approved jurisdiction-specific notification procedure and records its decision.
3. Keep support informed at the agreed cadence. Use the clinical continuity process for affected appointments, critical results and planned follow-up. Validate service recovery with a synthetic role journey and reconcile any duplicated or missed operations before closure.
4. Record the final blast radius, timeline, patient or clinician follow-up, measurement against RTO and RPO, residual actions, owners and review dates. Exercise the notification and continuity process with synthetic data before the launch decision.

## Evidence record for each rehearsal

Copy these fields into the restricted release record. Attach redacted outputs or approved evidence links.

| Field | Record |
| --- | --- |
| Identity and scope | Source SHA, environment, UTC start/end, operator, approver, deployment IDs, storage region, features in scope |
| Evidence class | Local synthetic, hosted staging synthetic, production-like staging with approved providers, or approved pilot |
| Baseline and rollback | Previous and candidate image digests or deployment IDs, config revisions, schemas, migration and compatibility results |
| Backups and recovery | Database and storage recovery points, encryption and retention evidence, restored checksums, approved and measured RTO/RPO and downtime |
| Acceptance checks | CI run, health and smoke results, expected provider settings, real relay or device result if in scope, browser and accessibility coverage |
| Monitoring and incident | Alert fired/cleared, routing, acknowledgement, recovery time, support and privacy exercise outcomes, restricted request IDs |
| Decision | Pass, fail, blocked or pending for each gate, evidence and residual owner, and the release lead's go/no-go |
