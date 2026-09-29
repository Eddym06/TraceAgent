import { Service } from '@eddym06/cordis'

/** Service whose public annotations are intentionally absent. */
export class WritableService extends Service {
  value = 1

  echo(input = 'value') {
    return input
  }
}

declare module '@eddym06/cordis' {
  interface Context {
    writable: WritableService
  }
}

export default WritableService
