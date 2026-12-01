import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, mkdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

for (const exitCode of [0, 65]) {
  test(`native runner retains output and exit status ${exitCode}`, (context) => {
    const fixture = mkdtempSync(join(tmpdir(), "itssb-native-runner-"));
    context.after(() => rmSync(fixture, { recursive: true, force: true }));
    mkdirSync(join(fixture, "scripts"));
    mkdirSync(join(fixture, "bin"));
    copyFileSync(new URL("../apps/ios/scripts/test.sh", import.meta.url), join(fixture, "scripts/test.sh"));
    writeFileSync(join(fixture, "bin/xcodebuild"), `#!/bin/bash
printf '%s\\n' 'Test Case fixture started'
printf '%s\\n' 'fixture diagnostic' >&2
exit ${exitCode}
`, { mode: 0o755 });
    const result = spawnSync("bash", [join(fixture, "scripts/test.sh")], {
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${join(fixture, "bin")}:${process.env.PATH}`,
        ITSSB_SIMULATOR: "00000000-0000-0000-0000-000000000001",
        ITSSB_TEST_RESULTS: "build/fixture.xcresult",
      },
    });
    assert.equal(result.error, undefined);
    assert.equal(result.status, exitCode, "Output capture must preserve the native test failure.");
    const log = readFileSync(join(fixture, "build/fixture.log"), "utf8");
    assert.match(log, /Test Case fixture started/);
    assert.match(log, /fixture diagnostic/);
    assert.match(result.stdout, /Test Case fixture started/);
    assert.match(result.stdout, /fixture diagnostic/);
  });
}

test("native archive preserves results and dangling diagnostics without reading external links", (context) => {
  const fixture = mkdtempSync(join(tmpdir(), "itssb-native-archive-"));
  context.after(() => rmSync(fixture, { recursive: true, force: true }));
  mkdirSync(join(fixture, "scripts"));
  copyFileSync(new URL("../apps/ios/scripts/archive-test-results.sh", import.meta.url), join(fixture, "scripts/archive-test-results.sh"));
  const bundle = join(fixture, "build/Results with spaces.xcresult");
  mkdirSync(join(bundle, "Staging"), { recursive: true });
  writeFileSync(join(bundle, "Info.plist"), "fixture result metadata");
  writeFileSync(join(fixture, "external.log"), "outside bundle contents");
  symlinkSync(join(fixture, "external.log"), join(bundle, "Staging/external.log"));
  symlinkSync(join(fixture, "missing.log"), join(bundle, "Staging/missing.log"));

  const result = spawnSync("bash", [join(fixture, "scripts/archive-test-results.sh")], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  const archive = join(fixture, "build/ios-test-results.tar.gz");
  mkdirSync(join(fixture, "extracted"));
  const extracted = spawnSync("tar", ["-xzf", archive, "-C", join(fixture, "extracted")], { encoding: "utf8" });
  assert.equal(extracted.status, 0, extracted.stderr);
  const saved = join(fixture, "extracted/Results with spaces.xcresult");
  assert.equal(readFileSync(join(saved, "Info.plist"), "utf8"), "fixture result metadata");
  assert.equal(readlinkSync(join(saved, "Staging/external.log")), join(fixture, "external.log"));
  assert.equal(readlinkSync(join(saved, "Staging/missing.log")), join(fixture, "missing.log"));
});

test("native archive handles failures before a result bundle exists", (context) => {
  const fixture = mkdtempSync(join(tmpdir(), "itssb-native-no-results-"));
  context.after(() => rmSync(fixture, { recursive: true, force: true }));
  mkdirSync(join(fixture, "scripts"));
  copyFileSync(new URL("../apps/ios/scripts/archive-test-results.sh", import.meta.url), join(fixture, "scripts/archive-test-results.sh"));
  for (const hasBuildDirectory of [false, true]) {
    if (hasBuildDirectory) mkdirSync(join(fixture, "build"));
    const result = spawnSync("bash", [join(fixture, "scripts/archive-test-results.sh")], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(existsSync(join(fixture, "build/ios-test-results.tar.gz")), false);
  }
});
