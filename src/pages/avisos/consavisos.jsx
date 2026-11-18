import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { APIGERENCIADOR } from '../../config-web'
import './consavisos.css'

function ConsAvisos() {
  const [filtro, setFiltro] = useState('')
  const [avisos, setAvisos] = useState([])
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState('')
  const requestController = useRef(null)
  const navigate = useNavigate()

  async function consultarAvisos(valor, inicial = false) {
    requestController.current?.abort()

    const token = localStorage.getItem('token')
    const expiry = Number(localStorage.getItem('tokenExpiresAt'))
    if (!token || !expiry || expiry <= Date.now()) {
      localStorage.removeItem('token')
      localStorage.removeItem('tokenExpiresAt')
      navigate('/Login')
      return
    }

    const controller = new AbortController()
    requestController.current = controller
    if (!inicial) {
      setCarregando(true)
      setErro('')
    }

    try {
      const query = new URLSearchParams({ q: valor })
      const response = await fetch(`http://${APIGERENCIADOR}/avisos?${query}`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: controller.signal
      })
      if (response.status === 401) {
        localStorage.removeItem('token')
        localStorage.removeItem('tokenExpiresAt')
        navigate('/Login')
        return
      }

      const data = await response.json()
      if (!response.ok || !Array.isArray(data.avisos)) {
        throw new Error(data.message || 'Não foi possível consultar os avisos')
      }
      setAvisos(data.avisos)
    } catch (requestError) {
      if (requestError.name !== 'AbortError') {
        setErro(requestError.message)
        setAvisos([])
      }
    } finally {
      if (!controller.signal.aborted) setCarregando(false)
    }
  }

  const consultarTodosAvisos = useEffectEvent(() => consultarAvisos('', true))

  useEffect(() => {
    const timeoutId = window.setTimeout(() => consultarTodosAvisos(), 0)
    return () => {
      window.clearTimeout(timeoutId)
      requestController.current?.abort()
    }
  }, [])

  return (
    <main className="cons-avisos-page">
      <section className="cons-avisos-content" aria-labelledby="cons-avisos-title">
        <header className="cons-avisos-header">
          <p>CONSULTA</p>
          <h1 id="cons-avisos-title">Avisos</h1>
        </header>

        <label className="cons-avisos-filter-label" htmlFor="filtro-avisos">
          Filtrar por data ou descrição
        </label>
        <input
          id="filtro-avisos"
          className="cons-avisos-filter"
          type="search"
          placeholder="Digite a data ou descrição do aviso"
          value={filtro}
          onChange={(event) => {
            const valor = event.target.value
            setFiltro(valor)
            consultarAvisos(valor)
          }}
        />

        <div className="cons-avisos-list" aria-live="polite">
          {carregando ? (
            <p className="cons-avisos-empty">Consultando avisos...</p>
          ) : erro ? (
            <p className="cons-avisos-empty" role="alert">{erro}</p>
          ) : avisos.length ? (
            avisos.map((aviso) => (
              <button
                className="cons-avisos-row"
                type="button"
                key={aviso.aviso_id}
                onClick={() => navigate(`/CadAvisos/${aviso.aviso_id}`, { state: { aviso } })}
                aria-label={`Editar aviso de ${new Date(`${aviso.dt_aviso}T00:00:00`).toLocaleDateString('pt-BR')}`}
              >
                <time className="cons-avisos-date" dateTime={aviso.dt_aviso}>
                  {new Date(`${aviso.dt_aviso}T00:00:00`).toLocaleDateString('pt-BR')}
                </time>
                <span className="cons-avisos-description">{aviso.aviso_text}</span>
              </button>
            ))
          ) : (
            <p className="cons-avisos-empty">
              {filtro ? 'Nenhum aviso encontrado.' : 'Nenhum aviso cadastrado.'}
            </p>
          )}
        </div>
      </section>

      <nav className="cons-avisos-actions" aria-label="Ações de avisos">
        <div className="cons-avisos-actions__inner">
          <Link className="cons-avisos-action cons-avisos-action--back" to="/Home">
            Voltar
          </Link>
          <Link className="cons-avisos-action cons-avisos-action--include" to="/CadAvisos">
            Incluir aviso
          </Link>
        </div>
      </nav>
    </main>
  )
}

export default ConsAvisos
