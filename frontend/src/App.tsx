import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import type { ReactElement } from 'react'
import Login from './pages/Login'
import PlannerLogin from './pages/PlannerLogin'
import Home from './pages/Home'
import Decks from './pages/Decks'
import DeckDetail from './pages/DeckDetail'
import Study from './pages/Study'
import Explore from './pages/Explore'
import Search from './pages/Search'
import Ranking from './pages/Ranking'
import PublicDeckDetail from './pages/PublicDeckDetail'
import Quiz from './pages/Quiz'
import Typing from './pages/Typing'
import ImportCards from './pages/ImportCards'
import ImportFiles from './pages/ImportFiles'
import Listening from './pages/Listening'
import OnlineTest from './pages/OnlineTest'
import Stats from './pages/Stats'
import Settings from './pages/Settings'
import { getToken } from './api/client'

function RequireAuth({ children }: { children: ReactElement }) {
  return getToken() ? children : <Navigate to="/login" replace />
}

export default function App() {
  return (
    <BrowserRouter basename="/app">
      <Routes>
        {import.meta.env.VITE_PLANNER_SSO_ORIGIN && <Route path="/planner" element={<PlannerLogin />} />}
        <Route path="/login" element={<Login />} />
        <Route path="/" element={<RequireAuth><Home /></RequireAuth>} />
        <Route path="/decks" element={<RequireAuth><Decks /></RequireAuth>} />
        <Route path="/decks/:id" element={<RequireAuth><DeckDetail /></RequireAuth>} />
        <Route path="/decks/:id/import" element={<RequireAuth><ImportCards /></RequireAuth>} />
        <Route path="/import-files" element={<RequireAuth><ImportFiles /></RequireAuth>} />
        <Route path="/study" element={<RequireAuth><Study /></RequireAuth>} />
        <Route path="/quiz/:deckId" element={<RequireAuth><Quiz /></RequireAuth>} />
        <Route path="/typing/:deckId" element={<RequireAuth><Typing /></RequireAuth>} />
        <Route path="/listening/:deckId" element={<RequireAuth><Listening /></RequireAuth>} />
        <Route path="/test/:deckId" element={<RequireAuth><OnlineTest /></RequireAuth>} />
        <Route path="/stats" element={<RequireAuth><Stats /></RequireAuth>} />
        <Route path="/settings" element={<RequireAuth><Settings /></RequireAuth>} />
        <Route path="/explore" element={<RequireAuth><Explore /></RequireAuth>} />
        <Route path="/search" element={<RequireAuth><Search /></RequireAuth>} />
        <Route path="/ranking" element={<RequireAuth><Ranking /></RequireAuth>} />
        {/* 공개 덱 상세는 비로그인 열람 허용 — UNLISTED "링크 받은 사람은 본다"(ADR-030)와 일치.
            좋아요·복사는 눌렀을 때 로그인으로 유도 (화면 안에서 처리) */}
        <Route path="/explore/:id" element={<PublicDeckDetail />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  )
}
