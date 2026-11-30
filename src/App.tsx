import { Route, Routes } from 'react-router-dom'
import Nav from './components/Nav'
import Footer from './components/Footer'
import Home from './pages/Home'
import ProjectPage from './pages/ProjectPage'
import RecruitmentPage from './pages/RecruitmentPage'
import DashboardPage from './pages/DashboardPage'

export default function App() {
  return (
    <>
      <Routes>
        <Route path="/dashboard" element={<DashboardPage />} />
        <Route path="/recruitment" element={<RecruitmentPage />} />
        <Route path="*" element={
          <>
            <Nav />
            <Routes>
              <Route path="/" element={<Home />} />
              <Route path="/work/:slug" element={<ProjectPage />} />
              <Route path="*" element={<Home />} />
            </Routes>
            <Footer />
          </>
        } />
      </Routes>
    </>
  )
}
