import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
