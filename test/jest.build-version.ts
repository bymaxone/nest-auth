/**
 * @fileoverview Defines, for the test run, the build-time constant `tsup` writes into the server
 * bundle, so a source file reading it runs unbundled with the same value the build would write.
 * @layer Test
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const manifest: unknown = JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf8'))
const version = (manifest as { version: string }).version

Object.defineProperty(globalThis, '__BYMAX_AUTH_VERSION__', { value: version, configurable: true })
