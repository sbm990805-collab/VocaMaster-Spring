import { api, clearToken, getToken, setPlannerToken, tryRefresh } from './client'

const requestKey = 'vm.planner.request'
const pendingKey = 'vm.planner.pending'
const resumeKey = 'vm.planner.resume'
const nonce = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/
const validCode = /^[A-Za-z0-9_-]{43}$/

export interface PendingLink {
  nickname: string
  pending: string
  expires: number
}
export interface Member { id: number; email: string }
export type Stage = { kind: 'moving' | 'error' | 'conflict' } |
  { kind: 'pending'; link: PendingLink; member?: Member }

export function forgetLink() {
  for (const key of [requestKey, pendingKey, resumeKey]) sessionStorage.removeItem(key)
}

function pendingLink(): PendingLink | null {
  const link = JSON.parse(sessionStorage.getItem(pendingKey) ?? 'null')
  return link && link.expires > Date.now() && validCode.test(link.pending) ? link : null
}

export function markForLogin() {
  sessionStorage.setItem(resumeKey, '1')
}

export function resumeAfterLogin() {
  const resume = sessionStorage.getItem(resumeKey) === '1'
  sessionStorage.removeItem(resumeKey)
  return resume && !!pendingLink()
}

function base64url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
}

function plannerOrigin() {
  const url = new URL(import.meta.env.VITE_PLANNER_SSO_ORIGIN)
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash ||
      (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))) {
    throw new Error()
  }
  return url.origin
}

async function start(state: string): Promise<Stage> {
  forgetLink()
  if (!nonce.test(state)) return { kind: 'error' }
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)))
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  sessionStorage.setItem(requestKey, JSON.stringify({ state, verifier, expires: Date.now() + 60000 }))
  location.replace(`${plannerOrigin()}/#voca-authorize=${state}.${base64url(new Uint8Array(digest))}`)
  return { kind: 'moving' }
}

async function finish(fragment: string): Promise<Stage> {
  const saved = JSON.parse(sessionStorage.getItem(requestKey) ?? 'null')
  sessionStorage.removeItem(requestKey)
  const [state, code, extra] = fragment.split('.')
  if (!saved || saved.expires <= Date.now() || state !== saved.state || !nonce.test(state) ||
      !validCode.test(code) || !validCode.test(saved.verifier) || extra !== undefined) return { kind: 'error' }
  let token = getToken()
  const exchange = (access: string | null) => fetch('/auth/planner/exchange', {
    method: 'POST', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12000),
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch',
      ...(access ? { Authorization: `Bearer ${access}` } : {}) },
    body: JSON.stringify({ code, verifier: saved.verifier }),
  })
  let res = await exchange(token)
  if (res.status === 401 && token) {
    const result = await tryRefresh(token)
    if (result.kind === 'failed') return { kind: 'error' }
    if (result.kind === 'expired') {
      if (token !== getToken()) return { kind: 'error' }
      clearToken()
      token = getToken()
    } else {
      token = result.token
    }
    if (token !== getToken() || saved.expires <= Date.now()) return { kind: 'error' }
    res = await exchange(token)
  }
  if (res.status === 409) return { kind: 'conflict' }

  if (!res.ok) return { kind: 'error' }
  const data = await res.json()
  if (token !== getToken()) return { kind: 'error' }
  if (typeof data.accessToken === 'string' && data.accessToken) {
    forgetLink()
    setPlannerToken(data.accessToken)
    location.replace('/app/')
    return { kind: 'moving' }
  }
  if (!validCode.test(data.pending) || typeof data.nickname !== 'string') return { kind: 'error' }
  const link = { nickname: data.nickname, pending: data.pending, expires: Date.now() + 300000 }
  sessionStorage.setItem(pendingKey, JSON.stringify(link))
  return confirmation()
}

async function confirmation(): Promise<Stage> {
  const link = pendingLink()
  if (!link) return { kind: 'error' }
  if (!getToken()) return { kind: 'pending', link }
  const member = await api<Member>('/users/me', { onLoginRequired: markForLogin })
  return { kind: 'pending', link, member }
}

export async function connectPlanner(): Promise<Stage> {
  const hash = location.hash
  history.replaceState(history.state, '', '/app/planner')
  if (hash.startsWith('#start=')) return start(hash.slice(7))
  if (hash.startsWith('#finish=')) return finish(hash.slice(8))
  return confirmation()
}

export async function confirmLink(link: PendingLink, member: Member) {
  if (link.pending !== pendingLink()?.pending || !getToken()) throw new Error()
  await api<void>('/auth/planner/link', {
    method: 'POST', body: JSON.stringify({ pending: link.pending, userId: member.id }), onLoginRequired: markForLogin,
  })
  forgetLink()
}
