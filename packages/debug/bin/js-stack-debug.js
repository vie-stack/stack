#!/usr/bin/env node
// The CLI of @js-stack/debug: receives recordings on a developer's machine. See `js-stack-debug --help`.
import { main } from "../dist/node.js";

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  },
);
