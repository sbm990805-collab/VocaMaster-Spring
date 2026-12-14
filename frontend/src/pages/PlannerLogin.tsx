import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { connectPlanner, confirmLink, forgetLink, markForLogin, type Stage } from '../api/planner'
import { ApiError } from '../api/client'
import { t } from '../i18n'

export default function PlannerLogin() {
  const navigate = useNavigate()
  const started = useRef(false)
  const [busy, setBusy] = useState(false)
  const [stage, setStage] = useState<Stage>({ kind: 'moving' })
  useEffect(() => {
    if (started.current) return
    started.current = true
    connectPlanner().then(setStage).catch(() => setStage({ kind: 'error' }))
  }, [])

  async function proceed() {
    if (busy || stage.kind !== 'pending') return
    if (!stage.member) {
      markForLogin()
      navigate('/login', { replace: true })
      return
    }
    setBusy(true)
    try {
      await confirmLink(stage.link, stage.member)
      navigate('/', { replace: true })
    } catch (e) {
      setStage({ kind: e instanceof ApiError && e.status === 409 ? 'conflict' : 'error' })
      setBusy(false)
    }
  }

  return (
    <main className="auth-page" style={{ maxWidth: 500, margin: '8vh auto', padding: 20 }}>
      <div className="card auth-card" aria-live="polite" style={{ gap: 16, overflowWrap: 'anywhere' }}>
        <span className="muted">pentask &nbsp; / &nbsp; VocaMaster</span>
        {stage.kind === 'moving' && <p role="status">{t('캘린더 로그인을 확인하고 있어요.')}</p>}
        {stage.kind === 'pending' && <>
          <h2>{t('단어장 계정 연결')}</h2>
          <p>{t('펜타스크 계정')}: <strong>{stage.link.nickname}</strong></p>
          {stage.member ? <>
            <p>VocaMaster: <strong>{stage.member.email}</strong></p>
            <p>{t('두 계정 모두 본인 것인지 확인해 주세요. 연결하면 다음부터 이 캘린더로 내 단어장을 열 수 있어요.')}</p>
          </> : <p>{t('처음 한 번만 기존 단어장에 로그인해 주세요. 저장한 단어와 학습 기록은 그대로 유지돼요.')}</p>}
          <button className="primary" disabled={busy} onClick={proceed}>
            {stage.member ? t('연결하고 단어장 열기') : t('단어장 로그인으로 이동')}
          </button>
        </>}
        {stage.kind === 'conflict' && <p role="alert">{t('다른 계정과 연결되어 있어요. 단어장 설정에서 연결을 확인해 주세요.')}</p>}
        {stage.kind === 'error' && <p role="alert">{t('연결을 확인할 수 없어요. 캘린더 설정에서 다시 열어 주세요.')}</p>}
        {stage.kind !== 'moving' && <button className="ghost" disabled={busy} onClick={() => {
          forgetLink()
          navigate('/', { replace: true })
        }}>{t('연결하지 않고 돌아가기')}</button>}
      </div>
    </main>
  )
}
