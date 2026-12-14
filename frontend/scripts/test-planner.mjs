import assert from 'node:assert/strict'
import { after, beforeEach, test } from 'node:test'
import { createServer } from 'vite'

function storage() {
  const values = new Map()
  return {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: key => values.delete(key),
    clear: () => values.clear(),
  }
}

for (const key of ['localStorage', 'sessionStorage']) {
  Object.defineProperty(globalThis, key, { value: storage(), configurable: true })
}
globalThis.window = globalThis
globalThis.history = { replaceState() { location.hash = '' } }
const vite = await createServer({
  configFile: false, envDir: false, server: { middlewareMode: true, watch: null, hmr: false },
  optimizeDeps: { noDiscovery: true },
})
after(() => vite.close())
const { connectPlanner, resumeAfterLogin, markForLogin, confirmLink } = await vite.ssrLoadModule('/src/api/planner.ts')
const { api, getToken, setToken, setPlannerToken, logout } = await vite.ssrLoadModule('/src/api/client.ts')
const state = '3f2b8c1e-9a4d-4e7b-b6c2-0d5e8f1a2001'
const code = 'c'.repeat(43)
const verifier = 'v'.repeat(43)
const pending = { nickname: 'test', pending: 'p'.repeat(43) }
const member = { id: 1, email: 'member@example.test' }
const exchange = '/auth/planner/exchange'
const refresh = '/auth/refresh'
const me = '/users/me'
const calls = []
const replies = []
const ok = data => Response.json(data)
const status = n => new Response(null, { status: n })

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  sessionStorage.setItem('vm.planner.request', JSON.stringify({ state, verifier, expires: Date.now() + 60000 }))
  globalThis.location = { hash: `#finish=${state}.${code}`, href: '/app/planner', replace(url) { this.href = url } }
  calls.length = replies.length = 0
  globalThis.fetch = async (path, init) => {
    calls.push([path, init.headers?.Authorization])
    const next = replies.shift()
    return typeof next === 'function' ? next(init) : next
  }
})

test('만료된 일반 세션을 먼저 갱신하고 다른 회원이면 중단한다', async () => {
  setToken('old')
  replies.push(status(401), ok({ accessToken: 'new' }), status(409))
  assert.equal((await connectPlanner()).kind, 'conflict')
  assert.deepEqual(calls, [[exchange, 'Bearer old'], [refresh, undefined], [exchange, 'Bearer new']])
  assert.equal(getToken(), 'new')
  assert.equal(location.href, '/app/planner')
})

test('갱신한 같은 회원은 탭 전용으로 로그인하고 탭 로그아웃 뒤 일반 세션을 유지한다', async () => {
  setToken('old')
  replies.push(status(401), ok({ accessToken: 'new' }), ok({ accessToken: 'tab' }))
  assert.equal((await connectPlanner()).kind, 'moving')
  assert.equal(location.href, '/app/')
  assert.equal(getToken(), 'tab')
  await logout()
  assert.equal(getToken(), 'new')
  assert.equal(calls.length, 3)
})

for (const [name, failure] of [
  ['네트워크 오류', () => { throw new TypeError('offline') }],
  ['서버 장애', status(503)],
  ['잘못된 응답', ok({})],
]) {
  test(`갱신 ${name} 시 익명 재시도 없이 기존 회원을 보존한다`, async () => {
    setToken('old')
    replies.push(status(401), failure)
    assert.equal((await connectPlanner()).kind, 'error')
    assert.deepEqual(calls, [[exchange, 'Bearer old'], [refresh, undefined]])
    assert.equal(getToken(), 'old')
    assert.equal(resumeAfterLogin(), false)
  })
}

test('갱신 인증이 명시적으로 거절되면 만료된 세션을 정리하고 최초 연결로 진행한다', async () => {
  setToken('old')
  replies.push(status(401), status(401), ok(pending))
  const stage = await connectPlanner()
  assert.equal(stage.kind, 'pending')
  assert.equal(stage.member, undefined)
  assert.deepEqual(calls, [[exchange, 'Bearer old'], [refresh, undefined], [exchange, undefined]])
  assert.equal(getToken(), null)
  markForLogin()
  assert.equal(resumeAfterLogin(), true)
})

test('회원 조회 중 세션 만료: 로그인 이동 전에 복귀 표시, 재로그인 후 같은 연결을 한 번만 확인한다', async () => {
  setToken('old')
  replies.push(ok(pending), status(401), status(401))
  await assert.rejects(connectPlanner())
  assert.deepEqual(calls, [[exchange, 'Bearer old'], [me, 'Bearer old'], [refresh, undefined]])
  assert.equal(location.href, '/app/login')
  assert.equal(getToken(), null)
  const saved = sessionStorage.getItem('vm.planner.pending')
  setToken('login')
  assert.equal(resumeAfterLogin(), true)
  assert.equal(resumeAfterLogin(), false)
  replies.push(ok(member), status(204))
  const stage = await connectPlanner()
  assert.deepEqual(stage.member, member)
  assert.equal(JSON.stringify(stage.link), saved)
  assert.deepEqual(calls.at(-1), [me, 'Bearer login'])
  await confirmLink(stage.link, stage.member)
  assert.deepEqual(calls.at(-1), ['/auth/planner/link', 'Bearer login'])
  assert.equal(sessionStorage.getItem('vm.planner.pending'), null)
})

test('회원 조회 갱신 성공 시 불필요한 로그인 복귀 표시가 남지 않는다', async () => {
  setToken('old')
  replies.push(ok(pending), status(401), ok({ accessToken: 'new' }), ok(member))
  assert.deepEqual((await connectPlanner()).member, member)
  assert.deepEqual(calls.at(-1), [me, 'Bearer new'])
  assert.equal(resumeAfterLogin(), false)
})

test('탭 전용 회원 조회 만료는 일반 쿠키로 갱신하지 않고 일반 토큰을 보존한다', async () => {
  setToken('regular')
  setPlannerToken('tab')
  replies.push(ok(pending), status(401))
  await assert.rejects(connectPlanner())
  assert.deepEqual(calls, [[exchange, 'Bearer tab'], [me, 'Bearer tab']])
  assert.equal(getToken(), 'regular')
  assert.equal(resumeAfterLogin(), true)
})

test('만료된 요청과 연결은 재사용하지 않고 일반 로그인에는 복귀 표시를 남기지 않는다', async () => {
  sessionStorage.setItem('vm.planner.request', JSON.stringify({ state, verifier, expires: Date.now() }))
  assert.equal((await connectPlanner()).kind, 'error')
  sessionStorage.setItem('vm.planner.pending', JSON.stringify({ ...pending, expires: Date.now() }))
  markForLogin()
  assert.equal(resumeAfterLogin(), false)
  assert.equal((await connectPlanner()).kind, 'error')
  assert.equal(calls.length, 0)
  setToken('old')
  replies.push(status(401), status(401))
  await assert.rejects(api(me))
  assert.equal(location.href, '/app/login')
  assert.equal(sessionStorage.getItem('vm.planner.resume'), null)
})

test('탭 토큰이 만료돼도 숨겨진 일반 회원을 무시하고 익명으로 교환하지 않는다', async () => {
  setToken('regular')
  setPlannerToken('tab')
  replies.push(status(401), status(409))
  assert.equal((await connectPlanner()).kind, 'conflict')
  assert.deepEqual(calls, [[exchange, 'Bearer tab'], [exchange, 'Bearer regular']])
  assert.equal(getToken(), 'regular')
})

test('동시에 401을 받은 일반 API와 플래너 교환은 갱신을 한 번만 수행한다', async () => {
  setToken('old')
  replies.push(status(401), status(401), ok({ accessToken: 'new' }), status(409), ok(member))
  const [stage, user] = await Promise.all([connectPlanner(), api(me)])
  assert.equal(stage.kind, 'conflict')
  assert.deepEqual(user, member)
  assert.deepEqual(calls, [
    [exchange, 'Bearer old'], [me, 'Bearer old'], [refresh, undefined],
    [exchange, 'Bearer new'], [me, 'Bearer new'],
  ])
})

test('갱신 중 다른 회원으로 변경되면 기존 갱신 응답으로 덮어쓰지 않는다', async () => {
  setToken('old')
  replies.push(status(401), () => {
    setToken('other')
    return ok({ accessToken: 'new' })
  })
  assert.equal((await connectPlanner()).kind, 'error')
  assert.equal(getToken(), 'other')
  assert.equal(calls.length, 2)
})

test('갱신 중 로그아웃이 시작되면 토큰을 되살리거나 익명으로 재시도하지 않는다', async () => {
  setToken('old')
  let finishRefresh
  const started = new Promise(resolve => {
    replies.push(status(401), () => new Promise(done => {
      finishRefresh = done
      resolve()
    }), status(204))
  })
  const connecting = connectPlanner()
  await started
  const loggingOut = logout()
  finishRefresh(ok({ accessToken: 'new' }))
  assert.equal((await connecting).kind, 'error')
  await loggingOut
  assert.equal(getToken(), null)
  assert.deepEqual(calls, [[exchange, 'Bearer old'], [refresh, undefined], ['/auth/logout', undefined]])
})
