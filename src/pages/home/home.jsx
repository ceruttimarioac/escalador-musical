import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { APIGERENCIADOR } from '../../config-web'
import './home.css'

function Home() {
  const [companyName, setCompanyName] = useState('Nome da empresa')
  const [summary, setSummary] = useState({ avisos: [], escalas: [] })
  const [isAdmin, setIsAdmin] = useState(false)
  const [loadingSummary, setLoadingSummary] = useState(true)
  const [summaryError, setSummaryError] = useState('')
  const navigate = useNavigate()

  useEffect(() => {
    const token = localStorage.getItem('token')
    if (!token) {
      navigate('/Login', { replace: true })
      return undefined
    }

    let active = true
    fetch(`http://${APIGERENCIADOR}/resumo-home`, {
      headers: { Authorization: `Bearer ${token}` }
    })
      .then(async (response) => {
        const data = await response.json()
        if (!response.ok) {
          if (response.status === 401) {
            localStorage.removeItem('token')
            localStorage.removeItem('tokenExpiresAt')
            navigate('/Login', { replace: true })
          }
          throw new Error(data.message || 'Não foi possível carregar as informações da Home')
        }
        return data
      })
      .then((data) => {
        if (!active) return
        if (data?.empresa?.emp_nome) setCompanyName(data.empresa.emp_nome)
        setIsAdmin(Boolean(data?.adm))
        setSummary({
          avisos: Array.isArray(data?.avisos) ? data.avisos : [],
          escalas: Array.isArray(data?.escalas) ? data.escalas : []
        })
      })
      .catch((error) => {
        if (active) setSummaryError(error.message)
      })
      .finally(() => {
        if (active) setLoadingSummary(false)
      })

    return () => {
      active = false
    }
  }, [navigate])

  function formatDate(value) {
    if (!value) return ''
    return new Date(`${value}T12:00:00`).toLocaleDateString('pt-BR')
  }

  function formatPeriod(value) {
    return { M: 'Manhã', T: 'Tarde', N: 'Noite' }[value] || value
  }

  function handleLogout() {
    localStorage.removeItem('token')
    localStorage.removeItem('tokenExpiresAt')
    localStorage.removeItem('emp_id')
    localStorage.removeItem('user_cod')
    navigate('/Login', { replace: true })
  }

  return (
    <main className="home-page">
      <div className="home-page__actions">
        <button className="home-logout" type="button" onClick={handleLogout}>
          <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M10 17l5-5-5-5M15 12H3" />
            <path d="M12 3h6a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-6" />
          </svg>
          Sair
        </button>
      </div>

      <header className="home-brand" aria-labelledby="home-title">
        <div className="home-brand__image" aria-hidden="true" />
        <div className="home-brand__text">
          <p>Painel de gestão</p>
          <h1 id="home-title">{companyName}</h1>
        </div>
      </header>

      <section className="home-dashboard" aria-label="Informações de escala e avisos">
        <div className="home-dashboard__section">
          <div className="home-dashboard__heading">
            <div>
              <p>COMUNICADOS</p>
              <h2>Avisos da empresa</h2>
            </div>
            <Link to="/ConsAvisos">Ver todos</Link>
          </div>
          {loadingSummary ? (
            <p className="home-dashboard__empty">Carregando avisos...</p>
          ) : summaryError ? (
            <p className="home-dashboard__error" role="alert">{summaryError}</p>
          ) : summary.avisos.length ? (
            <ul className="home-dashboard__list">
              {summary.avisos.map((item) => (
                <li key={item.aviso_id}>
                  <time dateTime={item.dt_aviso}>{formatDate(item.dt_aviso)}</time>
                  <p>{item.aviso_text}</p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="home-dashboard__empty">Nenhum aviso futuro cadastrado.</p>
          )}
        </div>

        <div className="home-dashboard__section">
          <div className="home-dashboard__heading">
            <div>
              <p>AGENDA</p>
              <h2>Suas próximas escalas</h2>
            </div>
            <Link to="/ConsEscalas">Ver todas</Link>
          </div>
          {loadingSummary ? (
            <p className="home-dashboard__empty">Carregando escalas...</p>
          ) : summaryError ? (
            <p className="home-dashboard__error" role="alert">{summaryError}</p>
          ) : summary.escalas.length ? (
            <ul className="home-dashboard__list">
              {summary.escalas.map((item) => (
                <li key={item.esc_cod}>
                  <time dateTime={item.esc_data}>{formatDate(item.esc_data)}</time>
                  <p>
                    <strong>{formatPeriod(item.esc_periodo)}</strong>
                    {item.funcoes ? ` · ${item.funcoes}` : ''}
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="home-dashboard__empty">Você não tem escalas futuras atribuídas.</p>
          )}
        </div>
      </section>

      <nav className="home-navigation" aria-label="Consultas">
        <h2>O que deseja?</h2>
        <div className="home-options">
          <Link className="home-option" to="/ConsUsuarios">
            <span className="home-option__icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none">
                <path d="M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                <circle cx="10" cy="7" r="4" />
                <path d="M20 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />
              </svg>
            </span>
            <span className="home-option__copy">
              <strong>Colaboradores</strong>
              <small>Consulta de usuários</small>
            </span>
            <span className="home-option__arrow" aria-hidden="true">&#8594;</span>
          </Link>
          <Link className="home-option" to="/ConsEscalas">
            <span className="home-option__icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none">
                <rect x="3" y="5" width="18" height="16" rx="2" />
                <path d="M16 3v4M8 3v4M3 11h18M8 15h2M14 15h2" />
              </svg>
            </span>
            <span className="home-option__copy">
              <strong>Escalas</strong>
              <small>Consulta de escalas</small>
            </span>
            <span className="home-option__arrow" aria-hidden="true">&#8594;</span>
          </Link>
          <Link className="home-option" to="/ConsAvisos">
            <span className="home-option__icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none">
                <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" />
                <path d="M10 21h4" />
              </svg>
            </span>
            <span className="home-option__copy">
              <strong>Avisos</strong>
              <small>Consulta e cadastro</small>
            </span>
            <span className="home-option__arrow" aria-hidden="true">&#8594;</span>
          </Link>
          <Link className="home-option" to="/ConsFuncoes">
            <span className="home-option__icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none">
                <path d="M5 6h14M5 12h14M5 18h14" />
                <circle cx="3" cy="6" r="0.5" />
                <circle cx="3" cy="12" r="0.5" />
                <circle cx="3" cy="18" r="0.5" />
              </svg>
            </span>
            <span className="home-option__copy">
              <strong>Funções</strong>
              <small>Consulta de funções</small>
            </span>
            <span className="home-option__arrow" aria-hidden="true">&#8594;</span>
          </Link>
          <Link className="home-option" to="/ConsTemplates">
            <span className="home-option__icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none">
                <path d="M5 4h14v16H5zM8 8h8M8 12h8M8 16h5" />
              </svg>
            </span>
            <span className="home-option__copy">
              <strong>Modelos de escala</strong>
              <small>Consulta e cadastro de modelos</small>
            </span>
            <span className="home-option__arrow" aria-hidden="true">&#8594;</span>
          </Link>
          {isAdmin && (
            <Link className="home-option" to="/Admin">
              <span className="home-option__icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none">
                  <path d="M12 3 19 6v5c0 4.5-2.8 7.7-7 10-4.2-2.3-7-5.5-7-10V6l7-3Z" />
                  <path d="m9 12 2 2 4-4" />
                </svg>
              </span>
              <span className="home-option__copy">
                <strong>Administração</strong>
                <small>Empresas e liberações</small>
              </span>
              <span className="home-option__arrow" aria-hidden="true">&#8594;</span>
            </Link>
          )}
        </div>
      </nav>
    </main>
  )
}

export default Home