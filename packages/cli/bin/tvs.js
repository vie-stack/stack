#!/usr/bin/env node
// tvs: build, package, install and run vie-stack apps on TVs. See `tvs --help`.
import { main } from "../dist/node.js";

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  },
);
