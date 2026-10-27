#!/usr/bin/env node

import { Context } from '@eddym06/cordis'
import { pathToFileURL } from 'node:url'
import Loader from '@eddym06/cordis-plugin-loader'

const ctx = new Context()
ctx.baseUrl = pathToFileURL(process.cwd()).href + '/'

await ctx.plugin(Loader)
await ctx.loader.create({
  name: '@eddym06/cordis-plugin-include',
  config: {
    path: './cordis.yml',
  },
})
