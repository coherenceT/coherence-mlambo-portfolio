import { Route, Routes } from 'react-router-dom'
import Nav from './components/Nav'
import Footer from './components/Footer'
import Home from './pages/Home'
import ProjectPage from './pages/ProjectPage'
import AgencyApp from './agency/AgencyApp'

export default function App() {
  return (
    <Routes>
      {/* Mlambo I.T. Solutions — Agency Operating System (internal, behind Cloudflare Access). */}
      <Route path="/agency/*" element={<AgencyApp />} />
      {/* Public portfolio. */}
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
  )
}
