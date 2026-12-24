// @vitest-environment jsdom
import assert from 'node:assert/strict'
import {act, createElement as h, useState, useSyncExternalStore} from 'react'
import {afterEach, describe, test, vi} from 'vitest'
import {makeContextModal} from '../../../src/client/components/contextModal'
import {watchHistoryFaces} from '../../../src/client/historyPage'
import {DICT_EN} from '../../../src/client/i18n'
import {modalStoreOf} from '../../../src/client/modalStore'
import {createContextSettings} from '../../../src/client/settings'
import {resetTimelineDetailStores} from '../../../src/client/timelineSource'
import {type ContextTimeline} from '../../../src/shared/types'
import {TestClientCtx, TestSessions, asClientCtx} from '../helpers/harness'
import {
  click,
  flush,
  hover,
  keydown,
  press,
  makeKit,
  mount,
  query,
  queryAll,
  text,
  unhover,
  until,
  assertElementCount,
  assertElementText,
  assertElementExists,
  assertElementMissing,
  assertTextIncludesAll,
  assertElementHasClasses,
} from '../helpers/kit'

describe('contextModal', () => {
  const kit = makeKit()
  const settings = createContextSettings()

  function timeline(over: Record<string, unknown> = {}): ContextTimeline {
    return {ok: true, current: {system: 1, tools: 2, user: 3, inject: 4, skill: 0, assistant: 5, tool: 6, total: 21}, requests: [], events: [], nodes: [], droppedNodes: 0, archive: [], ...over}
  }

  function boundModalHook(sessionId: string) {
    const store = modalStoreOf(sessionId)
    return (sel: (open: boolean) => boolean): boolean => useSyncExternalStore(store.subscribe.bind(store), () => sel(store.getSnapshot()))
  }

  const OPEN = (): boolean => true

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    resetTimelineDetailStores()
  })

  describe('ContextModal', () => {
    test('renders null without a useContextModal hook or while closed, and shows the loading view when opened without a projection', async () => {
      const ctx = new TestClientCtx({services: {sessions: new TestSessions()}})
      const ContextModal = makeContextModal(asClientCtx(ctx), kit, settings)

      const m1 = await mount(h(ContextModal, {sessionId: 'sm-none', useProjection: () => timeline()}))
      assert.equal(m1.container.childElementCount, 0)
      await m1.unmount()

      const closedProjection = vi.fn(() => timeline())
      const m2 = await mount(h(ContextModal, {sessionId: 'sm-closed', useContextModal: () => false, useProjection: closedProjection}))
      assert.equal(m2.container.childElementCount, 0)
      assert.equal(closedProjection.mock.calls.length, 0, 'a closed modal never mounts the detail reader')

      const openProjection = vi.fn(() => timeline())
      await m2.update(h(ContextModal, {sessionId: 'sm-closed', useContextModal: OPEN, useProjection: openProjection}))
      assert.ok(openProjection.mock.calls.length > 0, 'opening mounts the detail reader')
      assertElementExists(document.body, '.lc-modal-backdrop')
      await m2.unmount()

      for (const [sid, useProjection] of [
        ['sm-load1', undefined],
        ['sm-load2', () => {}],
      ] as const) {
        const loading = await mount(h(ContextModal, {sessionId: sid, useContextModal: OPEN, ...(useProjection !== undefined ? {useProjection} : {})}))
        assertTextIncludesAll(text(document.body), [DICT_EN['overview.title'], DICT_EN['browser.title']], 'no projection hook (or an empty one) keeps the zero layout')
        assertElementExists(document.body, '.lc-modal-card')
        assertElementExists(document.body, '.lc-modal-fill', 'the modal block keeps its final size class')
        await loading.unmount()
      }
    })

    test('an open modal without a session id still paints its skeleton', async () => {
      const ctx = new TestClientCtx({services: {sessions: new TestSessions()}})
      const ContextModal = makeContextModal(asClientCtx(ctx), kit, settings)
      const m = await mount(h(ContextModal, {sessionId: '', useContextModal: OPEN, useProjection: () => timeline()}))
      try {
        assertElementExists(document.body, '.lc-modal-fill')
        assertElementExists(document.body, '.lc-br', 'the browser keeps its card shape without a session id')
      } finally {
        await m.unmount()
      }
    })

    test('a projection seat that appears or disappears after mount keeps the gate rendering without shifting its hooks', async () => {
      const ctx = new TestClientCtx({services: {sessions: new TestSessions()}})
      const ContextModal = makeContextModal(asClientCtx(ctx), kit, settings)
      function useTimelineSeat(): ContextTimeline {
        useState(0)
        return timeline()
      }
      const base = {sessionId: 'sm-flip', useContextModal: OPEN, warm: true}
      const m = await mount(h(ContextModal, base))
      await m.update(h(ContextModal, {...base, useProjection: useTimelineSeat}))
      assertElementExists(document.body, '.lc-modal-backdrop')
      await m.update(h(ContextModal, base))
      assertElementExists(document.body, '.lc-modal-backdrop')
      await m.unmount()
    })

    test('a cold read that settles without data surfaces the retryable failure, not a stall', async () => {
      vi.stubGlobal('fetch', () => Promise.resolve({ok: false, status: 500, json: async () => null} as Response))
      const ctx = new TestClientCtx({services: {sessions: new TestSessions()}})
      const ContextModal = makeContextModal(asClientCtx(ctx), kit, settings)
      const m = await mount(h(ContextModal, {sessionId: 'sm-cold-fail', useContextModal: OPEN, useProjection: () => {}}))
      await until(() => text(document.body).includes(DICT_EN['detail.loadFailed']), 'the failure note never surfaced')
      assertElementExists(document.body, '.lc-modal-card', 'the modal keeps its frame once failed')
      await act(async () => {
        const hit = queryAll(document.body, 'button').find(b => text(b) === DICT_EN['detail.loadFailed'])
        if (hit === undefined) throw new Error('retry button not found')
        hit.click()
      })
      await m.unmount()
    })

    test('a corrupt timeline projection is sanitized and still renders the composition', async () => {
      const ctx = new TestClientCtx({services: {sessions: new TestSessions()}})
      const ContextModal = makeContextModal(asClientCtx(ctx), kit, settings)
      const m = await mount(
        h(ContextModal, {
          sessionId: 'sm-garbage',
          useContextModal: OPEN,
          useProjection: (key: string) => (key === 'contextTimeline' ? {current: 'junk', requests: 'nope', nodes: 7, archive: null} : undefined),
        }),
      )
      assert.ok(text(document.body).includes(DICT_EN['overview.title']))
      assertElementExists(document.body, '.lc-br-cats')
      await m.unmount()
    })

    test('full render: subtitle variants and hover link through the composed browser', async () => {
      const sessions = new TestSessions()
      const ctx = new TestClientCtx({services: {sessions}})
      const ContextModal = makeContextModal(asClientCtx(ctx), kit, settings)
      const projections: Record<string, unknown> = {
        contextTimeline: timeline({model: 'deepseek-v4-flash', provider: 'deepseek', reasoningEffort: 'high'}),
        contextPressure: {projectedTokens: 100, contextWindow: 128000},
        contextBreakdown: {systemTokens: 1, toolsTokens: 2, messageTokens: 18},
        contextHeaders: {headers: [{seq: 1, time: 0, system: 'SYS', tools: [{name: 'bash', tokens: 12, description: 'run'}]}]},
      }
      const m = await mount(h(ContextModal, {sessionId: 'sm-full', useContextModal: OPEN, useProjection: (key: string) => projections[key]}))
      assert.ok(text(document.body).includes('deepseek · deepseek-v4-flash (high)'))

      const compCard = query(document.body, '.lc-modal-card .lc-card')
      const seg = query(compCard, '.lc-stacked-seg')
      await hover(seg)
      assertElementHasClasses(compCard, '.lc-stacked', ['lc-stacked-dim'])
      assert.ok(queryAll(compCard, '.lc-chip').some(c => c.className.includes('lc-chip-on')))
      await unhover(query(compCard, '.lc-stacked'))
      assert.ok(!query(compCard, '.lc-stacked').className.includes('lc-stacked-dim'))
      await m.unmount()

      const onlyModel = await mount(
        h(ContextModal, {sessionId: 'sm-sub1', useContextModal: OPEN, useProjection: (key: string) => (key === 'contextTimeline' ? timeline({model: 'only-model'}) : undefined)}),
      )
      assertElementText(document.body, '.lc-modal-card .lc-card .lc-card-sub', 'only-model (default)')
      await onlyModel.unmount()

      const noModel = await mount(h(ContextModal, {sessionId: 'sm-sub2', useContextModal: OPEN, useProjection: (key: string) => (key === 'contextTimeline' ? timeline() : undefined)}))
      assertElementMissing(query(document.body, '.lc-modal-card .lc-card'), '.lc-card-sub')
      await noModel.unmount()
    })

    test('a backdrop click without a sessionId and a card click both leave the modal open', async () => {
      const ctx = new TestClientCtx()
      const ContextModal = makeContextModal(asClientCtx(ctx), kit, settings)
      const m1 = await mount(h(ContextModal, {useContextModal: OPEN, useProjection: () => {}}))
      await click(query(document.body, '.lc-modal-backdrop'))
      assertElementExists(document.body, '.lc-modal-backdrop')
      await m1.unmount()

      const m2 = await mount(h(ContextModal, {sessionId: 'sm-card', useContextModal: OPEN, useProjection: () => {}}))
      await click(query(document.body, '.lc-modal-card'))
      assertElementExists(document.body, '.lc-modal-backdrop')
      await m2.unmount()
    })

    test('close flips the store without bailing any composer token consume', async () => {
      const sessions = new TestSessions()
      const ctx = new TestClientCtx({services: {sessions}})
      const ContextModal = makeContextModal(asClientCtx(ctx), kit, settings)
      const sid = 'sm-close'
      modalStoreOf(sid).set(true)
      const m = await mount(h(ContextModal, {sessionId: sid, useContextModal: boundModalHook(sid), useProjection: () => {}}))
      assertElementExists(document.body, '.lc-modal-backdrop')

      await click(query(document.body, '.lc-modal-close'))
      assert.equal(modalStoreOf(sid).getSnapshot(), false)
      assertElementMissing(document.body, '.lc-modal-backdrop')
      assert.equal(sessions.bails.length, 0)
      await m.unmount()
    })

    test('the mask docks between the frame sidebars, follows template rewrites, and disconnects on close', async () => {
      vi.stubGlobal('innerWidth', 1280)
      const ctx = new TestClientCtx()
      const ContextModal = makeContextModal(asClientCtx(ctx), kit, settings)
      const sid = 'sm-dock'
      const frame = document.createElement('div')
      frame.style.gridTemplateColumns = '280px minmax(400px, 1fr) minmax(0px, 360px)'
      const seat = document.createElement('div')
      frame.appendChild(seat)
      document.body.appendChild(frame)

      const disconnectSpy = vi.spyOn(MutationObserver.prototype, 'disconnect')
      const m = await mount(h(ContextModal, {sessionId: sid, useContextModal: boundModalHook(sid), useProjection: () => {}}))
      seat.appendChild(m.container)
      await act(async () => {
        modalStoreOf(sid).set(true)
      })
      const backdrop = query(document.body, '.lc-modal-backdrop')
      assert.equal(backdrop.style.left, '280px')
      assert.equal(backdrop.style.right, '360px')

      await act(async () => {
        frame.style.gridTemplateColumns = '56px minmax(0px, 1fr) minmax(0px, 0px)'
      })
      await flush()
      const rewritten = query(document.body, '.lc-modal-backdrop')
      assert.equal(rewritten.style.left, '56px')
      assert.equal(rewritten.style.right, '0px')

      disconnectSpy.mockClear()
      await click(query(document.body, '.lc-modal-backdrop'))
      assertElementMissing(document.body, '.lc-modal-backdrop')
      assert.equal(disconnectSpy.mock.calls.length, 1)
      frame.remove()
      await m.unmount()

      const noFrame = await mount(h(ContextModal, {sessionId: 'sm-noframe', useContextModal: OPEN, useProjection: () => {}}))
      const noFrameBackdrop = query(document.body, '.lc-modal-backdrop')
      assert.equal(noFrameBackdrop.style.left, '0px', 'without a frame ancestor the mask stays full-viewport')
      assert.equal(noFrameBackdrop.style.right, '0px')
      await noFrame.unmount()
    })

    test('Escape closes; other keys do not; the listener is removed on close', async () => {
      const ctx = new TestClientCtx()
      const ContextModal = makeContextModal(asClientCtx(ctx), kit, settings)
      const sid = 'sm-esc'
      modalStoreOf(sid).set(true)
      const setSpy = vi.spyOn(modalStoreOf(sid), 'set')
      const m = await mount(h(ContextModal, {sessionId: sid, useContextModal: boundModalHook(sid), useProjection: () => {}}))
      await keydown('a')
      assertElementExists(document.body, '.lc-modal-backdrop')
      assert.equal(setSpy.mock.calls.length, 0)

      await keydown('Escape')
      assert.equal(modalStoreOf(sid).getSnapshot(), false)
      assertElementMissing(document.body, '.lc-modal-backdrop')
      assert.equal(setSpy.mock.calls.length, 1)
      setSpy.mockClear()

      await keydown('Escape')
      assert.equal(setSpy.mock.calls.length, 0)
      await m.unmount()
    })

    test('Enter outside the modal card is swallowed while open and passes after close; Enter inside the card passes', async () => {
      const ctx = new TestClientCtx()
      const ContextModal = makeContextModal(asClientCtx(ctx), kit, settings)
      const sid = 'sm-enter-guard'
      modalStoreOf(sid).set(true)
      const m = await mount(h(ContextModal, {sessionId: sid, useContextModal: boundModalHook(sid), useProjection: () => {}}))
      const backdrop = query(document.body, '.lc-modal-backdrop') as HTMLElement
      const closeBtn = query(document.body, '.lc-modal-close') as HTMLElement

      const otherKey = await press(backdrop, {key: 'a'})
      assert.equal(otherKey.reachedDocument, true)
      assert.equal(otherKey.ev.defaultPrevented, false)

      const insideEnter = await press(closeBtn, {key: 'Enter'})
      assert.equal(insideEnter.reachedDocument, true)
      assert.equal(insideEnter.ev.defaultPrevented, false)

      const outsideEnter = await press(document.body, {key: 'Enter'})
      assert.equal(outsideEnter.reachedDocument, false)
      assert.equal(outsideEnter.ev.defaultPrevented, true)

      await click(closeBtn)
      assert.equal(modalStoreOf(sid).getSnapshot(), false)
      const afterClose = await press(document.body, {key: 'Enter'})
      assert.equal(afterClose.reachedDocument, true)
      assert.equal(afterClose.ev.defaultPrevented, false)
      await m.unmount()
    })

    test('closing restores focus when it can, and skips the restore when the previous element is gone or nothing was focused', async () => {
      const ctx = new TestClientCtx({services: {sessions: new TestSessions()}})
      const ContextModal = makeContextModal(asClientCtx(ctx), kit, settings)

      const btn = document.createElement('button')
      document.body.appendChild(btn)
      btn.focus()
      assert.equal(document.activeElement, btn)
      const m1 = await mount(h(ContextModal, {sessionId: 'sm-focus', useContextModal: boundModalHook('sm-focus'), useProjection: () => {}}))
      await act(async () => {
        modalStoreOf('sm-focus').set(true)
      })
      const closeBtn = query(document.body, '.lc-modal-close')
      closeBtn.focus()
      assert.equal(document.activeElement, closeBtn)
      await click(closeBtn)
      assert.equal(document.activeElement, btn, 'the previous element takes focus back')
      btn.remove()
      await m1.unmount()

      const gone = document.createElement('button')
      document.body.appendChild(gone)
      gone.focus()
      const m2 = await mount(h(ContextModal, {sessionId: 'sm-focus-gone', useContextModal: boundModalHook('sm-focus-gone'), useProjection: () => {}}))
      await act(async () => {
        modalStoreOf('sm-focus-gone').set(true)
      })
      gone.remove()
      await click(query(document.body, '.lc-modal-close'))
      assert.equal(modalStoreOf('sm-focus-gone').getSnapshot(), false)
      assert.ok(!document.contains(gone))
      await m2.unmount()

      modalStoreOf('sm-focus-null').set(true)
      vi.spyOn(document, 'activeElement', 'get').mockReturnValue(null)
      const m3 = await mount(h(ContextModal, {sessionId: 'sm-focus-null', useContextModal: boundModalHook('sm-focus-null'), useProjection: () => {}}))
      vi.restoreAllMocks()
      await click(query(document.body, '.lc-modal-close'))
      assert.equal(modalStoreOf('sm-focus-null').getSnapshot(), false)
      assert.equal(document.activeElement, document.body)
      await m3.unmount()
    })
  })

  describe('ContextModal — the split generation', () => {
    test('the modal shares the detail route: the browser lands the collections on open; a subagent body reads under its parent address', async () => {
      const response = {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          value: {
            rev: 1,
            requests: [{seq: 1, turn: 1, step: 1, time: 1, system: 1, tools: 2, user: 3, inject: 4, assistant: 5, tool: 6, total: 21}],
            events: [],
            nodes: [{seq: 1, cat: 'assistant', tokens: 5, text: 'modal reply'}],
            droppedNodes: 0,
            archive: [],
          },
        }),
      }
      let release!: () => void
      let reads = 0
      vi.stubGlobal('fetch', () => {
        reads++
        if (reads === 1)
          return new Promise(res => {
            release = () => {
              res(response)
            }
          })
        return Promise.resolve(response)
      })
      const ctx = new TestClientCtx({services: {sessions: new TestSessions()}})
      const ContextModal = makeContextModal(asClientCtx(ctx), kit, settings)
      const head = timeline({counts: {turns: 1, steps: 1, injects: 0, compactions: 0, prunes: 0}, last: {seq: 1, total: 21, prompt: 20}, detailRev: 1})
      const m = await mount(h(ContextModal, {sessionId: 'sm-slim', useContextModal: OPEN, useProjection: (key: string) => (key === 'contextTimeline' ? head : undefined)}))
      assert.ok(text(document.body).includes(DICT_EN['overview.title']))
      assertElementExists(document.body, '.lc-br-note .lc-skel-note', 'the browser reserves its loading bar')
      await act(async () => {
        await new Promise(resolve => setTimeout(resolve, 20))
      })
      await act(async () => {
        release()
      })
      await until(() => document.body.querySelector('.lc-br-note .lc-skel-note') === null, 'the modal detail never landed')
      const picker = query<HTMLButtonElement>(document.body, '.lc-br-pick')
      await click(picker)
      assertElementCount(document.body, '.lc-br-pick-opt', 2, 'live + the one served step')
      await click(picker)
      assert.ok(text(document.body).includes('1 Item'), 'the assistant section counts the served node')
      await m.unmount()

      const calls: unknown[] = []
      const subCtx = new TestClientCtx({services: {sessions: {subagentAddress: () => ({parentSessionId: 'sm-parent', childSessionId: 'sm-body', mode: 'continuable'})}}})
      const sessionFace = {
        page: (request: unknown) => {
          calls.push(request)
          return Promise.resolve({ok: true, value: {records: [{type: 'event', event: {type: 'user/message', seq: 1, data: {content: [{type: 'text', text: 'OLD FULL BODY'}]}}}]}})
        },
      }
      subCtx.setService('remote', {session: sessionFace})
      subCtx.setService('remote.session', sessionFace)
      watchHistoryFaces(asClientCtx(subCtx))
      const SubModal = makeContextModal(asClientCtx(subCtx), kit, settings)
      const subMount = await mount(
        h(SubModal, {
          sessionId: 'sm-body',
          useContextModal: OPEN,
          useProjection: (key: string) => (key === 'contextTimeline' ? timeline({nodes: [{seq: 1, cat: 'user', tokens: 5, text: 'old msg'}]}) : undefined),
        }),
      )
      const userRow = queryAll(document.body, '.lc-br-cat-row').find(r => text(r).includes(DICT_EN['cat.user']))
      assert.ok(userRow !== undefined)
      await click(userRow)
      await flush()
      assert.deepEqual(calls, [{address: {kind: 'subagent', parentSessionId: 'sm-parent', childSessionId: 'sm-body', mode: 'continuable'}, throughSeq: 1, beforeSeq: 2}])
      assert.ok(text(document.body).includes('OLD FULL BODY'), 'the fetched body renders')
      await subMount.unmount()
      subCtx.dispose()
    })

    test('a mount that raced the declared inject heals when the face lands mid-open', async () => {
      const calls: {sessionId: string; throughSeq: number; beforeSeq: number}[] = []
      const ctx = new TestClientCtx({services: {sessions: new TestSessions()}})
      watchHistoryFaces(asClientCtx(ctx))
      const ContextModal = makeContextModal(asClientCtx(ctx), kit, settings)
      const projections: Record<string, unknown> = {contextTimeline: timeline(), contextHeaders: {headers: [{seq: 1, time: 0, systemTokens: 5, tools: []}]}}
      const m = await mount(h(ContextModal, {sessionId: 'sm-race', useContextModal: OPEN, useProjection: (key: string) => projections[key]}))
      const sysRow = queryAll(document.body, '.lc-br-cat-row').find(r => text(r).includes(DICT_EN['cat.system']))
      assert.ok(sysRow !== undefined)
      await click(sysRow)
      assert.ok(text(document.body).includes(DICT_EN['browser.headerMetaOnly']), 'the faceless mount shows the static note')

      await act(async () => {
        const sessionFace = {
          page: (request: {address: {sessionId: string}; throughSeq: number; beforeSeq: number}) => {
            calls.push({sessionId: request.address.sessionId, throughSeq: request.throughSeq, beforeSeq: request.beforeSeq})
            return Promise.resolve({
              ok: true,
              value: {records: [{type: 'event', event: {type: 'system/message', seq: 1, time: 1, data: {message: {content: [{type: 'text', text: 'HEALED SYSTEM PROMPT'}]}}}}]},
            })
          },
        }
        ctx.setService('remote', {session: sessionFace})
        ctx.setService('remote:session', sessionFace)
      })
      await until(() => text(document.body).includes('HEALED SYSTEM PROMPT'), 'the open epoch never healed after the face landed')
      assert.ok(!text(document.body).includes(DICT_EN['browser.headerMetaOnly']))
      assert.deepEqual(calls, [{sessionId: 'sm-race', throughSeq: 1, beforeSeq: 2}])
      await m.unmount()
      ctx.dispose()
    })
  })

  describe('ContextModal — opt-in session warm-up', () => {
    test('the registration opt-in warms the split head once per session, not the closed dialog body', async () => {
      vi.useFakeTimers()
      const reads: string[] = []
      vi.stubGlobal('fetch', async (_url: unknown, init?: {body?: string}) => {
        reads.push((JSON.parse(init?.body ?? '{}') as {sessionId: string}).sessionId)
        return {ok: true, status: 200, json: async () => ({ok: true, value: {rev: 2, requests: [], events: [], nodes: [], droppedNodes: 0, archive: [], head: timeline({detailRev: 2})}})}
      })
      const ctx = new TestClientCtx({services: {sessions: new TestSessions()}})
      const ContextModal = makeContextModal(asClientCtx(ctx), kit, settings)
      const m = await mount(h(ContextModal, {sessionId: 'sm-warm', warm: true, useContextModal: () => false, useProjection: () => timeline({detailRev: 2})}))
      assert.equal(m.container.childElementCount, 0)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(900)
      })
      assert.deepEqual(reads, ['sm-warm'])
      await m.unmount()
      vi.useRealTimers()
    })
  })
})
