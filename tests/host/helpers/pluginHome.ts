import {mkdirSync, mkdtempSync, rmSync} from 'node:fs'
import {join} from 'node:path'
import {afterAll} from 'vitest'

export function isolatePluginHome(): string {
  mkdirSync('.tmp', {recursive: true})
  const home = mkdtempSync(join('.tmp', 'dsh-context-boot-home-'))
  process.env.DSH_HOME = home
  afterAll(() => {
    rmSync(home, {recursive: true, force: true})
  })
  return home
}
