# LibreTube parser-execution harness

Executes LibreTube's **real** subscription-import parser against this repo's
generated fixtures, in CI and locally. This is parser execution, not a
reimplementation: the test invokes upstream LibreTube code directly.

## Files

- `ImportHelperFixtureExecTest.java.txt` — the test (Kotlin source kept as a
  `.java.txt` template, following the `newpipe/` harness convention, so it is
  never compiled in this repo). Copy it into a LibreTube clone as
  `app/src/test/java/com/github/libretube/ImportHelperFixtureExecTest.kt`.
  The body is the locally proven test verbatim; only the header comment was
  added. No CI path adjustments were needed (fixtures are read from the test
  classpath).
- CI job: `libretube` in `.github/workflows/verify-clients.yml` (weekly /
  manual; modeled on `freetube-newpipe`).

## Upstream pin

`libre-tube/LibreTube` @ **`fdaac35017df039df00f74571d5375d9e0d9c6e8`**
(2026-12-16, "Translated using Weblate (Catalan)"). CI fetches exactly this
commit by SHA and fails loudly if HEAD differs. Bump the pin deliberately:
update the SHA in the workflow job, then re-prove locally (below) before
merging.

## How it works

1. CI's `fixtures` job generates `verification-out/`; the `libretube` job
   downloads it and copies four fixtures into the clone at
   `app/src/test/resources/fixtures/` (`subscriptions.csv`,
   `newpipe-subscriptions.json`, `freetube-subscriptions.db`,
   `youtube-subscriptions.opml`).
2. The test template is copied to
   `app/src/test/java/com/github/libretube/ImportHelperFixtureExecTest.kt`,
   and one clone-only line is added to `app/build.gradle.kts`:
   `testImplementation("org.mockito:mockito-core:5.11.0")` directly after
   `testImplementation(libs.junit)` (upstream test deps are JUnit only).
3. Run: `./gradlew :app:testDebugUnitTest --tests "*ImportHelperFixtureExecTest*"`
   with JDK 21 (temurin; upstream targets JVM 17) and an Android SDK
   (`platforms;android-36`, `build-tools;36.0.0`, licenses accepted —
   `compileSdk = 36`) via `android-actions/setup-android@v3`, which exports
   `ANDROID_HOME` to later steps.
4. The test Mockito-mocks `Context`/`ContentResolver`/`Uri` (the stub
   `openInputStream` serves a fresh stream over the fixture bytes per call)
   and calls the **private** `ImportHelper.getChannelsFromUri(...)` via
   reflection on the real `ImportHelper` object. The public
   `importSubscriptions()` entry is bypassed on purpose — it continues into
   network/DB writes and cannot run in a plain unit test.

## What it proves

Against the generated 10-channel fixtures (executed locally 2026-12-23,
`BUILD SUCCESSFUL`, 4/4 tests — see `preview-mockup/libretube-exec/REPORT.md`):

| Fixture | LibreTube format | Result |
| --- | --- | --- |
| `subscriptions.csv` | `YOUTUBECSV` | parsed 10/10 IDs |
| `newpipe-subscriptions.json` | `NEWPIPE` | parsed 10/10 IDs |
| `freetube-subscriptions.db` | `FREETUBE` | parsed 10/10 IDs |
| `youtube-subscriptions.opml` | *(none — no `OPML` enum)* | **rejected** (`IllegalArgumentException`; 0 IDs as CSV) |

The OPML rejection is asserted, not tolerated: LibreTube cannot import our
OPML export, and CI should keep saying so until upstream adds OPML support
(then update the pin and this table together).

## Local reproduction

Clone LibreTube at the pin above, apply steps 1–2 by hand, set
`ANDROID_HOME`, then run the Gradle command from step 3. First run downloads
Gradle 9.4.1 + dependencies and takes a few minutes (locally 3m31s warm SDK).
