import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, clearToken, getToken, logout as clientLogout } from '../api/client'
import TopNav from '../components/TopNav'
import { gap, getLang, t } from '../i18n'
import { jwtEmail } from '../lib/jwt'
import { isPlainEnter } from '../lib/keys'
import { loadSettings, saveSettings, type Settings as SettingsT } from '../lib/settings'
import { playFeedback } from '../lib/feedback'
import { isTtsSupported, speak, voicesFor } from '../lib/tts'

// 들어보기 견본 — 그 언어 음성으로 읽을 말이라 화면 언어와 상관없이 그대로 둔다 (번역하지 않음)
const SAMPLE: Record<'en' | 'ja' | 'ko', string> = { en: 'meticulous', ja: 'かいぎ', ko: '안녕하세요' }
const LANG_LABEL: Record<'en' | 'ja' | 'ko', string> = { en: t('영어'), ja: t('일본어'), ko: t('한국어') }

function emailFromToken(): string {
  return jwtEmail(getToken())   // UTF-8로 읽는다 — 한글 이메일이면 탈퇴 확인이 늘 실패하던 것 (11/14 검토)
}

// 설정 화면과 복습 화면의 간편 설정은 같은 필드를 수정한다.
export function PaperPreferences({ settings: s, update }: {
  settings: SettingsT
  update: (patch: Partial<SettingsT>) => void
}) {
  const silent = s.feedbackTone === 'off'
  return (
    <div className="paper-preferences">
      <label>
        {t('카드 배경')}
        <select value={s.paper} onChange={e => update({ paper: e.target.value as SettingsT['paper'] })}>
          <option value="canary">{t('노란 리갈패드')}</option>
          <option value="plain">{t('무지 종이')}</option>
          <option value="forest">{t('초록 책상')}</option>
          <option value="dark">{t('다크 모드')}</option>
        </select>
      </label>
      <label>
        {t('카드 뒤집기')}
        <select value={s.flipSpeed} onChange={e => update({ flipSpeed: e.target.value as SettingsT['flipSpeed'] })}>
          <option value="fast">{t('빠르게')}</option>
          <option value="normal">{t('보통')}</option>
          <option value="slow">{t('느리게')}</option>
          <option value="off">{t('끄기')}</option>
        </select>
      </label>
      <label>
        {t('효과음')}
        <select value={s.feedbackTone} onChange={e => update({ feedbackTone: e.target.value as SettingsT['feedbackTone'] })}>
          <option value="bell">{t('맑은 종소리')}</option>
          <option value="wood">{t('나무 실로폰')}</option>
          <option value="off">{t('끄기')}</option>
        </select>
      </label>
      <label>
        {t('효과음 크기')}
        <span className="paper-volume">
          <input type="range" min="0" max="100" step="5" disabled={silent} value={s.feedbackVolume}
            onChange={e => update({ feedbackVolume: e.target.valueAsNumber })} />
          {s.feedbackVolume}%
        </span>
      </label>
      <label>
        {t('답변할 때 반짝임')}
        <input type="checkbox" checked={s.answerEffects} onChange={e => update({ answerEffects: e.target.checked })} />
      </label>
      <div className="paper-preview">
        <button className="mode-btn" type="button" disabled={silent || !s.feedbackVolume} onClick={() => playFeedback('again')}>{t('몰라요 듣기')}</button>
        <button className="mode-btn" type="button" disabled={silent || !s.feedbackVolume} onClick={() => playFeedback('know')}>{t('알아요 듣기')}</button>
      </div>
    </div>
  )
}

const PLANNER_TEXT = {
  ko: {
    title: '펜타스크 연결',
    linked: '펜타스크와 연결되어 있어요. 연결을 해제해도 계정과 학습 기록은 그대로 유지돼요.',
    unlinked: '연결되지 않았어요. 펜타스크 설정 > 일본어 단어 학습에서 연결할 수 있어요.',
    unlink: '연결 해제',
    confirm: '펜타스크 연결을 해제할까요? 계정과 학습 기록은 그대로 유지돼요.',
    loadFailed: '연결 상태를 확인하지 못했어요.',
    unlinkFailed: '연결을 해제하지 못했어요.',
  },
  ja: {
    title: 'PenTask 連携',
    linked: 'PenTask と連携中です。連携を解除してもアカウントと学習記録は残ります。',
    unlinked: '未連携です。PenTask の「設定 > 日本語の単語学習」から連携できます。',
    unlink: '連携を解除',
    confirm: 'PenTask との連携を解除しますか？アカウントと学習記録は残ります。',
    loadFailed: '連携状況を確認できませんでした。',
    unlinkFailed: '連携を解除できませんでした。',
  },
  en: {
    title: 'PenTask connection',
    linked: 'Connected to PenTask. Disconnecting keeps your account and study history intact.',
    unlinked: 'Not connected. In PenTask, go to Settings > Japanese vocabulary to connect.',
    unlink: 'Disconnect',
    confirm: 'Disconnect from PenTask? Your account and study history will be kept.',
    loadFailed: 'Could not check the connection status.',
    unlinkFailed: 'Could not disconnect from PenTask.',
  },
  zh: {
    title: 'PenTask 关联',
    linked: '已关联 PenTask。解除关联不会删除账号或学习记录。',
    unlinked: '尚未关联。可在 PenTask 的「设置 > 日语单词学习」中关联。',
    unlink: '解除关联',
    confirm: '要解除与 PenTask 的关联吗？账号和学习记录都会保留。',
    loadFailed: '无法确认关联状态。',
    unlinkFailed: '未能解除关联。',
  },
}

function PlannerLinkSettings() {
  const text = PLANNER_TEXT[getLang()]
  const [status, setStatus] = useState<'loading' | 'loadFailed' | 'linked' | 'unlinked' | 'unlinking' | 'unlinkFailed'>('loading')

  useEffect(() => {
    if (status !== 'loading') return
    const controller = new AbortController()
    api<{ linked: boolean }>('/auth/planner/link', { signal: controller.signal })
      .then(({ linked }) => {
        if (!controller.signal.aborted) setStatus(linked ? 'linked' : 'unlinked')
      })
      .catch(() => {
        if (!controller.signal.aborted) setStatus('loadFailed')
      })
    return () => controller.abort()
  }, [status])

  async function unlink() {
    if (!window.confirm(text.confirm)) return
    setStatus('unlinking')
    try {
      await api<void>('/auth/planner/link', { method: 'DELETE' })
      setStatus('unlinked')
    } catch {
      setStatus('unlinkFailed')
    }
  }

  const linked = status === 'linked' || status === 'unlinking' || status === 'unlinkFailed'
  return (
    <section className="stat-card settings-section">
      <h2>{text.title}</h2>
      <div className="setup-row" aria-live="polite">
        {status === 'loading' && <span className="muted">{t('불러오는 중...')}</span>}
        {status === 'loadFailed' && <>
          <span className="error" role="alert">{text.loadFailed}</span>
          <button className="mode-btn" type="button" onClick={() => setStatus('loading')}>{t('다시 시도')}</button>
        </>}
        {status === 'unlinked' && <span className="muted">{text.unlinked}</span>}
        {linked && <>
          <span className="muted">{text.linked}</span>
          <button className="mode-btn" type="button" disabled={status === 'unlinking'} onClick={unlink}>
            {status === 'unlinking' ? t('처리 중...') : text.unlink}
          </button>
        </>}
        {status === 'unlinkFailed' && <span className="error" role="alert">{text.unlinkFailed}</span>}
      </div>
    </section>
  )
}

// 설정 — 전부 이 브라우저에만 저장. 목업의 스위치(deckColumns·quizAutoAdvance·음성)를 실물로. 테마색 고르기는 뺐다(ADR-068).
export default function Settings() {
  const navigate = useNavigate()
  const [s, setS] = useState<SettingsT>(loadSettings)
  const [voiceTick, setVoiceTick] = useState(0)   // 음성 목록은 비동기로 채워져서 한 번 더 그린다
  const [provider, setProvider] = useState<string | null>(null)   // null = 조회 전
  const [rankingMasked, setRankingMasked] = useState<boolean | null>(null)   // 학습 랭킹 닉네임 가리기 (null = 조회 전)
  const [rankSaving, setRankSaving] = useState(false)
  const [rankError, setRankError] = useState('')
  // 닉네임 바꾸기 (11/15 점검: 서버 API는 있었는데 화면이 없었다 — 공개 덱·랭킹에 보이는 이름이라 직접 고칠 수 있어야 한다)
  const [savedNickname, setSavedNickname] = useState<string | null>(null)   // 서버에 저장된 값 (null = 조회 전)
  const [nickname, setNickname] = useState('')
  const [nickSaving, setNickSaving] = useState(false)
  const [nickSaved, setNickSaved] = useState(false)
  const [nickError, setNickError] = useState('')
  const nickInputRef = useRef<HTMLInputElement>(null)   // 저장 응답이 왔을 때 칸에 '지금' 든 글자를 보려고
  const [pwCur, setPwCur] = useState('')
  const [pwNew, setPwNew] = useState('')
  const [pwNew2, setPwNew2] = useState('')
  const [pwBusy, setPwBusy] = useState(false)
  const [pwError, setPwError] = useState('')
  const [withdrawing, setWithdrawing] = useState(false)
  const [withdrawError, setWithdrawError] = useState('')

  useEffect(() => {
    if (!isTtsSupported()) return
    const refresh = () => setVoiceTick((n) => n + 1)
    speechSynthesis.addEventListener('voiceschanged', refresh)
    const timer = setTimeout(refresh, 800)
    return () => {
      speechSynthesis.removeEventListener('voiceschanged', refresh)
      clearTimeout(timer)
    }
  }, [])

  // 구글 가입자는 password가 null이라(AuthService) 비밀번호 변경 폼 자체가 의미 없다.
  // TopNav 프로필 팝오버가 쓰는 것과 같은 /users/me의 provider로 가른다
  useEffect(() => {
    api<{ provider: string; rankingMasked: boolean; nickname: string }>('/users/me')
      .then((me) => {
        setProvider(me.provider)
        setRankingMasked(me.rankingMasked)
        setSavedNickname(me.nickname)
        setNickname(me.nickname)
      })
      .catch(() => setProvider('local'))   // 조회 실패로 폼을 감추면 바꿀 길이 없어진다 — 보이는 쪽으로 실패
  }, [])

  // 학습 랭킹의 닉네임 (ADR-059) — 기본은 가림(qjw***), 공개는 여기서 직접 체크 (11/15 사용자 결정).
  // 서버에 저장한다: 랭킹 응답을 서버가 가려서 보내니 이 브라우저 설정이 아니다. 서버 값은 '가림(masked)'이라 체크 = 가림 끔
  // 누르면 바로 바꿔 보이고(서버 응답을 기다리면 그동안 '안 눌린 것'처럼 보인다), 실패하면 되돌린다
  async function toggleRankingMask(masked: boolean) {
    const before = rankingMasked
    setRankingMasked(masked)
    setRankSaving(true)
    setRankError('')
    try {
      const me = await api<{ rankingMasked: boolean }>('/users/me/ranking', { method: 'PATCH', body: JSON.stringify({ masked }) })
      setRankingMasked(me.rankingMasked)
    } catch (e) {
      setRankingMasked(before)
      setRankError((e as Error).message)
    } finally {
      setRankSaving(false)
    }
  }

  async function saveNickname() {
    const next = nickname.trim()
    if (!next || next === savedNickname || nickSaving) return
    setNickSaving(true)
    setNickSaved(false)
    setNickError('')
    try {
      const me = await api<{ nickname: string }>('/users/me', { method: 'PATCH', body: JSON.stringify({ nickname: next }) })
      setSavedNickname(me.nickname)
      // 응답을 기다리는 동안 칸을 더 고쳤으면 그 글자를 덮어쓰지 않는다 — 예전엔 'A 저장 → 기다리는 동안 B 입력 → A 응답 도착'이면
      // 칸이 A로 되돌아가 B가 사라졌다 (Codex 5차 검산 11/16). 그때는 '바꿨어요'도 띄우지 않는다: 칸에 보이는 B는 아직 저장 전이고,
      // 저장된 값과 달라졌으니 '저장' 버튼이 다시 켜진다
      const typedNow = nickInputRef.current?.value ?? next
      if (typedNow.trim() === next) {
        setNickname(me.nickname)
        setNickSaved(true)
      }
      window.dispatchEvent(new Event('vm:profile-changed'))   // 위쪽 바 프로필 메뉴가 새 이름을 다시 받게 (TopNav)
    } catch (e) {
      setNickError((e as Error).message)
    } finally {
      setNickSaving(false)
    }
  }

  function update(patch: Partial<SettingsT>) {
    const next = { ...s, ...patch }
    setS(next)
    saveSettings(next)   // 즉시 저장 + 즉시 적용 (저장 버튼 없음)
  }

  /**
   * 비밀번호 변경. 서버가 성공 시 <b>모든 refresh 토큰을 폐기</b>하므로 (UserService.changePassword)
   * 지금 세션도 곧 끊긴다. 어중간하게 남겨두면 다음 갱신에서 영문 모를 로그아웃이 되니
   * 여기서 명시적으로 로그인 화면으로 보낸다.
   */
  async function changePassword(e: FormEvent) {
    e.preventDefault()
    setPwError('')
    if (pwNew.length < 8) {
      setPwError(t('새 비밀번호는 8자 이상이어야 해요'))          // 서버 @Size(min=8)와 같은 기준
      return
    }
    if (pwNew !== pwNew2) {
      setPwError(t('새 비밀번호가 서로 달라요'))
      return
    }
    if (pwNew === pwCur) {
      setPwError(t('새 비밀번호가 현재 비밀번호와 같아요'))
      return
    }
    setPwBusy(true)
    try {
      await api('/users/me/password', {
        method: 'PATCH',
        body: JSON.stringify({ currentPassword: pwCur, newPassword: pwNew }),
      })
      setPwCur(''); setPwNew(''); setPwNew2('')
      window.alert(t('비밀번호를 바꿨어요.\n이 기기에서는 로그아웃됩니다. 다른 기기도 로그인 토큰이 만료되면 다시 로그인해야 해요.'))
      clearToken()
      navigate('/login', { replace: true })
    } catch (err) {
      setPwError((err as Error).message)
    } finally {
      setPwBusy(false)
    }
  }

  /**
   * 회원 탈퇴 — 되돌릴 수 없으므로 두 번 확인한다.
   * 1차는 무슨 일이 벌어지는지, 2차는 이메일을 직접 입력해 '내 계정이 맞다'를 확인.
   * 덱 삭제(window.confirm 한 번)보다 한 겹 더 두는 이유: 계정은 복구 경로가 UI에 없다.
   */
  async function withdraw() {
    setWithdrawError('')   // 취소하고 다시 눌렀을 때 이전 실패 문구가 남지 않게
    const email = emailFromToken()
    if (!window.confirm(t('회원 탈퇴하면 다시 로그인할 수 없어요.\n계속할까요?'))) return

    const typed = window.prompt(t('확인을 위해 이메일을 그대로 입력해 주세요.\n\n{email}', { email }))
    if (typed === null) return                        // 취소
    if (typed.trim() !== email) {
      setWithdrawError(t('이메일이 일치하지 않아 탈퇴를 진행하지 않았어요.'))
      return
    }

    setWithdrawing(true)
    setWithdrawError('')
    try {
      await api('/users/me', { method: 'DELETE' })
      clearToken()                                    // 서버가 refresh 토큰도 전부 폐기한다
      navigate('/login', { replace: true })
    } catch (e) {
      setWithdrawError((e as Error).message)
    } finally {
      setWithdrawing(false)
    }
  }

  async function logout() {
    await clientLogout()   // 진행 중인 토큰 갱신이 끝난 뒤 로그아웃하고 토큰을 지운다 (A1)
    navigate('/login')
  }

  return (
    <>
      <TopNav />
      <main className="shell">
        <div className="page-head">
          <div>
            <h1>{t('설정')}</h1>
            <p className="sub">{t('이 브라우저에 저장돼요 · 바꾸면 바로 적용')}</p>
          </div>
        </div>

        <section className="stat-card settings-section">
          <h2>{t('카드와 효과음')}</h2>
          <PaperPreferences settings={s} update={update} />
        </section>

        <section className="stat-card settings-section">
          <h2>{t('언어')}</h2>
          <p className="muted" style={{ margin: 0 }}>{t('언어는 화면 오른쪽 위에서 바꿔요')}</p>
        </section>

        <section className="stat-card settings-section">
          <h2>{t('발음 음성')}</h2>
          <p className="muted" style={{ margin: '0 0 12px', fontSize: 13 }}>
            {t('이 기기·브라우저에 설치된 음성 중에서 골라요 (Chrome은 Google, Edge는 Microsoft Natural 음성이 좋아요). 비워두면 자동 선택.')}
          </p>
          {!isTtsSupported() && <p className="error">{t('이 브라우저는 음성 합성을 지원하지 않아요.')}</p>}
          {isTtsSupported() &&
            (['en', 'ja', 'ko'] as const).map((lang) => {
              const voices = voicesFor(lang)
              void voiceTick
              return (
                <div key={lang} className="setup-row" style={{ marginBottom: 10 }}>
                  <span className="setup-label">{LANG_LABEL[lang]}</span>
                  <select
                    className="voice-select"
                    value={s.voices[lang] ?? ''}
                    onChange={(e) => update({ voices: { ...s.voices, [lang]: e.target.value || undefined } })}
                  >
                    <option value="">{t('자동 ({n}개 중)', { n: voices.length })}</option>
                    {voices.map((v) => (
                      <option key={v.name} value={v.name}>
                        {v.name} {v.localService ? '' : t('(온라인)')}
                      </option>
                    ))}
                  </select>
                  <button type="button" className="mode-btn" onClick={() => speak(SAMPLE[lang], lang === 'en' ? 'en-US' : lang === 'ja' ? 'ja-JP' : 'ko-KR')}>
                    {t('들어보기')}
                  </button>
                </div>
              )
            })}
        </section>

        <section className="stat-card settings-section">
          <h2>{t('학습')}</h2>
          <div className="setup-row" style={{ marginBottom: 12 }}>
            <span className="setup-label">{t('퀴즈')}</span>
            <label className="toggle-row">
              <input type="checkbox" checked={s.quizAutoAdvance} onChange={(e) => update({ quizAutoAdvance: e.target.checked })} />
              {t('답하면 1초 뒤 자동으로 다음 문제')}
            </label>
          </div>
          <div className="setup-row" style={{ marginBottom: 12 }}>
            <span className="setup-label">{t('복습')}</span>
            <label className="toggle-row">
              <input type="checkbox" checked={s.autoSpeak} onChange={(e) => update({ autoSpeak: e.target.checked })} />
              {t('카드를 뒤집으면 발음 자동 재생')}
            </label>
            <span className="muted" style={{ fontSize: 12.5 }}>{t('복습 화면의 발음 버튼으로도 켜고 끌 수 있어요.')}</span>
          </div>
          <div className="setup-row" style={{ marginBottom: 12 }}>
            <span className="setup-label">{t('선택지 수')}</span>
            <div className="sort-tabs">
              {([4, 5, 6] as const).map((n) => (
                <button key={n} className={s.quizChoices === n ? 'active' : ''} onClick={() => update({ quizChoices: n })}>
                  {t('{n}지선다', { n })}
                </button>
              ))}
            </div>
            <span className="muted" style={{ fontSize: 12.5 }}>{t('퀴즈 시작 화면에서도 바꿀 수 있어요 (같은 설정)')}</span>
          </div>
          <div className="setup-row">
            <span className="setup-label">{t('덱 열 수')}</span>
            <div className="sort-tabs">
              {([2, 3, 4] as const).map((n) => (
                <button key={n} className={s.deckColumns === n ? 'active' : ''} onClick={() => update({ deckColumns: n })}>
                  {t('{n}열', { n })}
                </button>
              ))}
            </div>
          </div>
        </section>

        <section className="stat-card settings-section">
          <h2>{t('랭킹')}</h2>
          <label className="toggle-row">
            <input
              type="checkbox"
              checked={rankingMasked === false}
              disabled={rankingMasked === null || rankSaving}
              onChange={(e) => void toggleRankingMask(!e.target.checked)}
            />
            {t('랭킹에 닉네임 공개')}
          </label>
          <p className="muted" style={{ fontSize: 12.5, margin: '6px 0 0' }}>{t('기본은 비공개 — 랭킹에 qjw***처럼 앞 몇 글자만 보여요. 체크하면 닉네임이 그대로 보여요')}</p>
          {rankError && <p className="error" role="alert">{rankError}</p>}
          {/* 이 화면의 다른 설정은 이 브라우저에 저장되지만(맨 위 안내), 이것과 닉네임은 계정에 저장된다 */}
          <p className="muted" style={{ fontSize: 12.5, margin: '6px 0 0' }}>{t('랭킹·닉네임은 계정에 저장돼요 (다른 기기에서도 같아요)')}</p>
        </section>

        {import.meta.env.VITE_PLANNER_SSO_ORIGIN?.trim() && <PlannerLinkSettings />}

        <section className="stat-card settings-section">
          <h2>{t('계정')}</h2>
          <p className="muted" style={{ margin: '0 0 12px' }}>{emailFromToken() || t('로그인 정보 없음')}</p>
          <div className="nick-row">
            <label htmlFor="nickname-input">{t('닉네임')}</label>
            <input
              ref={nickInputRef}
              id="nickname-input"
              maxLength={30}
              value={nickname}
              disabled={savedNickname === null}
              onChange={(e) => {
                setNickname(e.target.value)
                setNickSaved(false)
              }}
              onKeyDown={(e) => isPlainEnter(e) && void saveNickname()}
            />
            <button
              className="mode-btn"
              disabled={nickSaving || !nickname.trim() || nickname.trim() === savedNickname}
              onClick={() => void saveNickname()}
            >
              {nickSaving ? t('저장 중...') : t('저장')}
            </button>
          </div>
          <p className="muted" style={{ fontSize: 12.5, margin: '0 0 12px' }}>{t('공개한 덱과 랭킹(공개로 한 경우)에 보이는 이름이에요')}</p>
          {nickSaved && <p className="muted" role="status" style={{ margin: '0 0 12px' }}>{t('닉네임을 바꿨어요')}</p>}
          {nickError && <p className="error" role="alert">{nickError}</p>}
          <button className="mode-btn" onClick={logout}>{t('로그아웃')}</button>

          {provider === 'google' && (
            <div className="pw-form">
              <h3>{t('비밀번호')}</h3>
              <p className="muted pw-note">
                {t('구글로 가입한 계정이라 이 서비스에는 비밀번호가 없어요. 비밀번호는 구글 계정에서 관리합니다.')}
              </p>
            </div>
          )}

          {provider === 'local' && (
          <form className="pw-form" onSubmit={changePassword}>
            <h3>{t('비밀번호 변경')}</h3>
            <input type="password" autoComplete="current-password" placeholder={t('현재 비밀번호')}
                   value={pwCur} onChange={(e) => setPwCur(e.target.value)} required />
            <input type="password" autoComplete="new-password" placeholder={t('새 비밀번호 (8자 이상)')}
                   value={pwNew} onChange={(e) => setPwNew(e.target.value)} required />
            <input type="password" autoComplete="new-password" placeholder={t('새 비밀번호 확인')}
                   value={pwNew2} onChange={(e) => setPwNew2(e.target.value)} required />
            {pwError && <p className="error" role="alert">{pwError}</p>}
            <p className="muted pw-note">
              {t('바꾸면 이 기기에서 로그아웃돼요. 다른 기기도 로그인 토큰이 만료되면 다시 로그인해야 해요.')}
            </p>
            <button className="btn-primary" type="submit" disabled={pwBusy}>
              {pwBusy ? t('변경 중...') : t('비밀번호 변경')}
            </button>
          </form>
          )}

          <div className="danger-zone">
            <h3>{t('회원 탈퇴')}</h3>
            {/*
              문구는 privacy.html의 '보관 및 파기'와 같은 말을 해야 한다 —
              소프트 삭제라 계정이 비활성화될 뿐 남은 데이터가 즉시 파기되지는 않는다.
              "모든 데이터가 삭제됩니다"라고 쓰면 코드가 하지 않는 약속이 된다.
            */}
            <p className="muted">
              {t('탈퇴하면 계정이 즉시 비활성화되어 로그인할 수 없고, 공개한 단어장도 탐색에 노출되지 않아요. 남은 데이터의 완전 삭제를 원하시면')}{gap()}
              <a className="doc-link" href="/privacy.html" target="_blank" rel="noreferrer">{getLang() === 'ko' ? t('개인정보처리방침') : t('개인정보처리방침 (한국어)')}</a>{t('의 메일로 요청해 주세요.')}
            </p>
            {withdrawError && <p className="error" role="alert">{withdrawError}</p>}
            <button className="danger-btn" disabled={withdrawing} onClick={withdraw}>
              {withdrawing ? t('처리 중...') : t('회원 탈퇴')}
            </button>
          </div>
        </section>
      </main>
    </>
  )
}
