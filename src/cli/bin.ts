#!/usr/bin/env node
import { main } from './cli';

process.exitCode = main(process.argv.slice(2), process.cwd(), { log: (line: string) => console.log(line) });
