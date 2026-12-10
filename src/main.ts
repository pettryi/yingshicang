#!/usr/bin/env node
import { run } from './cli.js';

run(process.argv.slice(2))
  .then((code) => {
    process.exitCode = code;
  })
  .catch((err: unknown) => {
    console.error(`未捕获的错误：${(err as Error)?.stack ?? err}`);
    process.exitCode = 1;
  });
