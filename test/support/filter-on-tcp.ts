/**
 * @fileoverview `AuthExceptionFilter` registered globally on a real TCP microservice.
 *
 * A message transport takes its reply from what the filter returns, so only a real one shows whether a caller gets
 * an answer at all. The yardstick is the same application without the filter.
 *
 * @layer Test
 */

import { BadRequestException, Controller, type INestMicroservice, Module } from '@nestjs/common'
import { APP_FILTER, NestFactory } from '@nestjs/core'
import {
  ClientProxyFactory,
  KafkaRetriableException,
  MessagePattern,
  RpcException,
  Transport
} from '@nestjs/microservices'
import type { ClientProxy, MicroserviceOptions } from '@nestjs/microservices'
import { firstValueFrom, timeout } from 'rxjs'

import { AUTH_ERROR_CODES } from '../../src/server/errors/auth-error-codes'
import { AuthException } from '../../src/server/errors/auth-exception'
import { AuthExceptionFilter } from '../../src/server/filters/auth-exception.filter'

/** The message a leak would surface. */
const SECRET_DETAIL = 'connection refused at db.internal:5432'

/** An application's own class that only shares the name of the transport's exception. */
const Lookalike = { RpcException: class RpcException extends Error {} }
const LookalikeWithGetError = {
  RpcException: class RpcException extends Error {
    getError(): string {
      return this.message
    }
  }
}

const THROWN: Record<string, () => unknown> = {
  authException: () => new AuthException(AUTH_ERROR_CODES.FORBIDDEN),
  httpException: () => new BadRequestException('the application said no'),
  rpcText: () => new RpcException('deliberate'),
  rpcObject: () => new RpcException({ status: 'error', code: 'app.busy' }),
  rpcError: () => new RpcException(new Error(SECRET_DETAIL)),
  plainError: () => new Error(SECRET_DETAIL),
  errorWithGetError: () => Object.assign(new Error('x'), { getError: (): string => SECRET_DETAIL }),
  kafkaRetriable: () => new KafkaRetriableException('try again'),
  namedRpcException: () => new Lookalike.RpcException(SECRET_DETAIL),
  namedRpcExceptionWithGetError: () => new LookalikeWithGetError.RpcException(SECRET_DETAIL)
}

@Controller()
class ThrowingController {
  @MessagePattern('throw')
  throw(name: string): never {
    throw THROWN[name]?.()
  }
}

interface Host {
  readonly microservice: INestMicroservice
  readonly client: ClientProxy
}

async function boot(filtered: boolean): Promise<Host> {
  @Module({
    controllers: [ThrowingController],
    providers: filtered ? [{ provide: APP_FILTER, useClass: AuthExceptionFilter }] : []
  })
  class App {}

  const microservice = await NestFactory.createMicroservice<MicroserviceOptions>(App, {
    logger: false,
    transport: Transport.TCP,
    options: { host: '127.0.0.1', port: 0 }
  })
  await microservice.listen()
  const { port } = microservice.unwrap<{ address(): { port: number } }>().address()
  const client = ClientProxyFactory.create({
    transport: Transport.TCP,
    options: { host: '127.0.0.1', port }
  })
  return { microservice, client }
}

/** What the caller receives as the failure of a call, or the timeout of a call nobody answered. */
async function failureOf({ client }: Host, name: string): Promise<unknown> {
  return firstValueFrom(client.send('throw', name).pipe(timeout(2000))).then(
    () => {
      throw new Error('the call succeeded')
    },
    (error: unknown) => error
  )
}

/** Declares the cases against whatever `@nestjs/microservices` resolves to in the calling spec. */
export function describeFilterOnTcp(title: string): void {
  describe(title, () => {
    let filtered: Host
    let unfiltered: Host

    beforeAll(async () => {
      filtered = await boot(true)
      unfiltered = await boot(false)
    })

    afterAll(async () => {
      for (const { client, microservice } of [filtered, unfiltered]) {
        client.close()
        await microservice.close()
      }
    })

    it.each(Object.keys(THROWN))(
      'answers %s exactly as the application does without the filter',
      async (name) => {
        const answer = await failureOf(filtered, name)

        expect(answer).toEqual(await failureOf(unfiltered, name))
        expect(JSON.stringify(answer)).not.toContain(SECRET_DETAIL)
      }
    )
  })
}
