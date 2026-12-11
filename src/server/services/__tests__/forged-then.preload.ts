/**
 * @fileoverview Loads the packages Nest's `ValidationPipe` uses before the harness plants anything. The pipe on a controller starts
 * that load when the class is evaluated, and Nest 12 does it with an `import()` that ends the process when it is answered through a
 * replaced promise constructor. A started application has finished the load before it serves a request, so the harness does too.
 * The spec hands this file to the bundler as `inject`, which evaluates it ahead of the harness's own imports.
 *
 * @layer Test
 */

import 'reflect-metadata'

import { loadPackageSync } from '@nestjs/common/internal'

loadPackageSync('class-validator', 'ValidationPipe')
loadPackageSync('class-transformer', 'ValidationPipe')
