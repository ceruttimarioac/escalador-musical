import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Routes, Route } from 'react-router-dom'
import './index.css'

import Login from './pages/login/login.jsx'
import Home from './pages/home/home.jsx'
import Register from './pages/registrar/register.jsx'
import ConsEscalas from './pages/escalas/consescalas.jsx'
import GerarEscalasIA from './pages/escalas/gerarescalasia.jsx'
import ConsUsuarios from './pages/usuarios/consusuarios.jsx'
import CadUsuarios from './pages/usuarios/cadusuarios.jsx'
import CadFuncoes from './pages/funcoes/cadfuncoes.jsx'
import ConsFuncoes from './pages/funcoes/consfuncoes.jsx'
import ConsTemplates from './pages/templates/constemplates.jsx'
import CadTemplates from './pages/templates/cadtemplates.jsx'
import Admin from './pages/admin/admin.jsx'
import ConsAvisos from './pages/avisos/consavisos.jsx'
import CadAvisos from './pages/avisos/cadavisos.jsx'
import './theme.css'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Login />} />
        <Route path="/login" element={<Login />} />
        <Route path="/Home" element={<Home />} />
        <Route path="/Admin" element={<Admin />} />
        <Route path="/Registrar" element={<Register />} />
        <Route path="/ConsAvisos" element={<ConsAvisos />} />
        <Route path="/CadAvisos/:avisoId" element={<CadAvisos />} />
        <Route path="/CadAvisos" element={<CadAvisos />} />
        <Route path="/ConsEscalas" element={<ConsEscalas />} />
        <Route path="/GerarEscalasIA" element={<GerarEscalasIA />} />
        <Route path="/ConsUsuarios" element={<ConsUsuarios />} />
        <Route path="/CadUsuarios/:userCod" element={<CadUsuarios />} />
        <Route path="/CadUsuarios" element={<CadUsuarios />} />
        <Route path="/CadFuncoes" element={<CadFuncoes />} />
        <Route path="/CadFuncoes/:funcCod" element={<CadFuncoes />} />
        <Route path="/ConsFuncoes" element={<ConsFuncoes />} />
        <Route path="/ConsTemplates" element={<ConsTemplates />} />
        <Route path="/CadTemplates" element={<CadTemplates />} />
        <Route path="/CadTemplates/:temCod" element={<CadTemplates />} />
        <Route path="/Escalas" element={<ConsEscalas />} />
        <Route path="/Usuarios" element={<ConsUsuarios />} />
      </Routes>
    </BrowserRouter>
  </StrictMode>,
)