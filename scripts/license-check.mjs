// License check: vie-stack is dual licensed, AGPL-3.0-only or a commercial license
// (COMMERCIAL-LICENSE.md). It fails when:
//
// - the root LICENSE is missing or is not the GNU AGPL version 3 text;
// - a package.json of the workspace (the root, packages/* and examples/*) has a "license" other
//   than "AGPL-3.0-only";
// - the Rust package of an example's desktop or phone app (examples/*/desktop/src-tauri/Cargo.toml,
//   examples/*/mobile/src-tauri/Cargo.toml) or a package's Rust plugin (packages/*/tauri/*/Cargo.toml)
//   has no license = "AGPL-3.0-only";
// - a package in packages/* has no LICENSE file, or one that differs from the root LICENSE (npm
//   packs the LICENSE of the package's own folder, not the repo's).
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const LICENSE = "AGPL-3.0-only";
const errors = [];

const licensePath = join(root, "LICENSE");
const licenseText = existsSync(licensePath) ? readFileSync(licensePath, "utf8") : "";
if (!/GNU AFFERO GENERAL PUBLIC LICENSE\s+Version 3, 19 November 2007/.test(licenseText)) {
  errors.push("LICENSE: missing, or not the GNU AGPL version 3 text");
}

const dirs = (parent) =>
  readdirSync(join(root, parent), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(root, parent, entry.name, "package.json")))
    .map((entry) => `${parent}/${entry.name}`);
const packages = dirs("packages");

for (const dir of [".", ...packages, ...dirs("examples")]) {
  const pkg = JSON.parse(readFileSync(join(root, dir, "package.json"), "utf8"));
  if (pkg.license !== LICENSE) {
    errors.push(`${dir}/package.json: "license" is ${JSON.stringify(pkg.license)}, expected "${LICENSE}"`);
  }
}
const cargos = [
  ...dirs("examples").flatMap((dir) => [`${dir}/desktop/src-tauri/Cargo.toml`, `${dir}/mobile/src-tauri/Cargo.toml`]),
  ...packages.flatMap((dir) =>
    existsSync(join(root, dir, "tauri"))
      ? readdirSync(join(root, dir, "tauri")).map((crate) => `${dir}/tauri/${crate}/Cargo.toml`)
      : [],
  ),
];
for (const cargo of cargos) {
  const path = join(root, cargo);
  if (existsSync(path) && !/^license\s*=\s*"AGPL-3\.0-only"\s*$/m.test(readFileSync(path, "utf8"))) {
    errors.push(`${cargo}: expected license = "${LICENSE}"`);
  }
}
for (const dir of packages) {
  const path = join(root, dir, "LICENSE");
  if (!existsSync(path)) errors.push(`${dir}/LICENSE: missing (copy the root LICENSE)`);
  else if (readFileSync(path, "utf8") !== licenseText) errors.push(`${dir}/LICENSE: differs from the root LICENSE`);
}

if (errors.length) {
  for (const error of errors) console.error(`✗ ${error}`);
  process.exit(1);
}
console.log(`✓ ${packages.length} packages and the workspace are ${LICENSE}, each package ships LICENSE`);
