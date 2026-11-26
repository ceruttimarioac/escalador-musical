import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { APIGERENCIADOR } from '../../config-web'
import './constemplates.css'

function ConsTemplates() {
  const [filter, setFilter] = useState('')
  const [templates, setTemplates] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const navigate = useNavigate()

  useEffect(() => {
    const controller = new AbortController()

    async function loadTemplates() {
      const token = localStorage.getItem('token')
      const expiry = Number(localStorage.getItem('tokenExpiresAt'))
      if (!token || !expiry || expiry <= Date.now()) {
        localStorage.removeItem('token')
        localStorage.removeItem('tokenExpiresAt')
        navigate('/Login')
        return
      }

      try {
        const response = await fetch(`http://${APIGERENCIADOR}/consultatemplates`, {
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
        if (!response.ok || !Array.isArray(data.templates)) {
          throw new Error(data.message || 'Não foi possível consultar os modelos')
        }
        setTemplates(data.templates)
      } catch (requestError) {
        if (requestError.name !== 'AbortError') setError(requestError.message)
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    }

    loadTemplates()
    return () => controller.abort()
  }, [navigate])

  const normalizedFilter = filter.trim().toLocaleLowerCase()
  const filteredTemplates = templates.filter((template) =>
    String(template.tem_cod).includes(normalizedFilter) ||
    template.tem_desc.toLocaleLowerCase().includes(normalizedFilter) ||
    template.funcoes.some((funcao) =>
      funcao.func_desc.toLocaleLowerCase().includes(normalizedFilter)
    )
  )

  return (
    <main className="cons-templates-page">
      <section className="cons-templates-content" aria-labelledby="cons-templates-title">
        <header className="cons-templates-header">
          <p>CONSULTA</p>
          <h1 id="cons-templates-title">Modelos de escala</h1>
        </header>

        <label className="cons-templates-filter-label" htmlFor="filtro-templates">
          Filtrar por código, descrição ou função
        </label>
        <input
          id="filtro-templates"
          className="cons-templates-filter"
          type="search"
          placeholder="Digite o código, a descrição ou uma função"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
        />

        <div className="cons-templates-list" aria-live="polite">
          {loading ? (
            <p className="cons-templates-empty">Consultando modelos...</p>
          ) : error ? (
            <p className="cons-templates-empty" role="alert">{error}</p>
          ) : filteredTemplates.length ? (
            filteredTemplates.map((template) => (
              <button
                className="cons-templates-row"
                type="button"
                key={template.tem_cod}
                onClick={() => navigate(`/CadTemplates/${template.tem_cod}`)}
                aria-label={`Editar modelo ${template.tem_desc}, código ${template.tem_cod}`}
              >
                <span className="cons-templates-code">Modelo {template.tem_cod}</span>
                <span className="cons-templates-description">
                  <strong>{template.tem_desc}</strong>
                  <span>{template.funcoes.map((funcao) => funcao.func_desc).join(', ')}</span>
                  <small>{template.funcoes.length} vaga(s)</small>
                </span>
              </button>
            ))
          ) : (
            <p className="cons-templates-empty">
              {filter ? 'Nenhum modelo encontrado.' : 'Nenhum modelo cadastrado.'}
            </p>
          )}
        </div>
      </section>

      <nav className="cons-templates-actions" aria-label="Ações de modelos">
        <div className="cons-templates-actions__inner">
          <Link className="cons-templates-action cons-templates-action--back" to="/Home">Voltar</Link>
          <Link className="cons-templates-action cons-templates-action--include" to="/CadTemplates">Incluir</Link>
        </div>
      </nav>
    </main>
  )
}

export default ConsTemplates
