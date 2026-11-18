import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { APIGERENCIADOR } from '../../config-web'
import './admin.css'

const INITIAL_ADMIN_EMAIL = 'marioruler7@gmail.com'

function formatDocument(document, type) {
  const digits = String(document || '').replace(/\D/g, '')
  if (type === 'CPF' && digits.length === 11) {
    return digits.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4')
  }
  if (type === 'CNPJ' && digits.length === 14) {
    return digits.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5')
  }
  return document || 'Não informado'
}

function Admin() {
  const navigate = useNavigate()
  const [companies, setCompanies] = useState([])
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('todas')
  const [date, setDate] = useState('')
  const [loading, setLoading] = useState(true)
  const [savingCompany, setSavingCompany] = useState(null)
  const [savingUser, setSavingUser] = useState(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => {
    const token = localStorage.getItem('token')
    if (!token) {
      navigate('/Login', { replace: true })
      return undefined
    }

    let active = true
    async function loadCompanies() {
      setLoading(true)
      setError('')
      try {
        const query = new URLSearchParams({ q: search.trim(), status, data: date })
        const response = await fetch(`http://${APIGERENCIADOR}/admin/empresas?${query}`, {
          headers: { Authorization: `Bearer ${token}` }
        })
        const data = await response.json()
        if (!response.ok || !Array.isArray(data.empresas)) {
          if (response.status === 401) {
            localStorage.removeItem('token')
            localStorage.removeItem('tokenExpiresAt')
            navigate('/Login', { replace: true })
          } else if (response.status === 403 && data.code === 'ADMIN_REQUIRED') {
            navigate('/Home', { replace: true })
          }
          throw new Error(data.message || 'Não foi possível consultar as empresas')
        }
        if (active) setCompanies(data.empresas)
      } catch (requestError) {
        if (active) setError(requestError.message)
      } finally {
        if (active) setLoading(false)
      }
    }

    loadCompanies()
    return () => {
      active = false
    }
  }, [date, navigate, search, status])

  async function saveReleaseDate(company) {
    const token = localStorage.getItem('token')
    setSavingCompany(company.emp_id)
    setError('')
    setNotice('')
    try {
      const response = await fetch(
        `http://${APIGERENCIADOR}/admin/empresas/${company.emp_id}/liberacao`,
        {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify({ dt_liberado: company.dt_liberado || null })
        }
      )
      const data = await response.json()
      if (!response.ok || !data.success) {
        throw new Error(data.message || 'Não foi possível atualizar a validade de acesso da empresa')
      }
      setCompanies((current) => current.map((item) => item.emp_id === company.emp_id
        ? { ...item, dt_liberado: data.empresa.dt_liberado, liberada: data.empresa.liberada }
        : item))
      setNotice(`Validade de acesso da empresa ${company.emp_id} atualizada.`)
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setSavingCompany(null)
    }
  }

  async function toggleAdmin(user, enabled) {
    const token = localStorage.getItem('token')
    const key = `${user.user_cod}`
    setSavingUser(key)
    setError('')
    setNotice('')
    try {
      const response = await fetch(`http://${APIGERENCIADOR}/admin/usuarios/${user.user_cod}/adm`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ adm: enabled })
      })
      const data = await response.json()
      if (!response.ok || !data.success) {
        throw new Error(data.message || 'Não foi possível atualizar o perfil do usuário')
      }
      setCompanies((current) => current.map((company) => ({
        ...company,
        usuarios: company.usuarios.map((item) => item.user_cod === user.user_cod
          ? { ...item, adm: data.usuario.adm }
          : item)
      })))
      setNotice(`Perfil de ${user.user_nome} atualizado.`)
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setSavingUser(null)
    }
  }

  function updateCompanyDate(empId, value) {
    setCompanies((current) => current.map((company) => company.emp_id === empId
      ? { ...company, dt_liberado: value }
      : company))
  }

  return (
    <main className="admin-page">
      <header className="admin-header">
        <div>
          <p>GESTÃO DA PLATAFORMA</p>
          <h1>Administração</h1>
        </div>
        <button className="admin-home-button" type="button" onClick={() => navigate('/Home')}>
          Voltar ao menu
        </button>
      </header>

      <section className="admin-section" aria-labelledby="admin-companies-title">
        <header className="admin-section__header">
          <div>
            <h2 id="admin-companies-title">Empresas e liberações</h2>
            <p>A empresa pode usar o sistema até a data informada, inclusive. A partir do dia seguinte, o acesso é bloqueado.</p>
          </div>
          <span className="admin-count">{companies.length} empresas</span>
        </header>

        <div className="admin-filters">
          <label className="admin-field admin-field--search">
            <span>Pesquisar por nome, documento ou data</span>
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Nome, CPF/CNPJ ou data"
            />
          </label>
          <label className="admin-field">
            <span>Filtrar por validade de acesso</span>
            <input type="date" value={date} onChange={(event) => setDate(event.target.value)} />
          </label>
          <label className="admin-field">
            <span>Situação</span>
            <select value={status} onChange={(event) => setStatus(event.target.value)}>
              <option value="todas">Todas</option>
              <option value="liberadas">Válidas</option>
              <option value="bloqueadas">Expiradas ou sem validade</option>
            </select>
          </label>
        </div>

        {error && <p className="admin-message admin-message--error" role="alert">{error}</p>}
        {notice && <p className="admin-message admin-message--success" role="status">{notice}</p>}
        {loading ? (
          <p className="admin-empty">Carregando empresas...</p>
        ) : companies.length ? (
          <div className="admin-company-list">
            {companies.map((company) => (
              <article className="admin-company-card" key={company.emp_id}>
                <header className="admin-company-card__header">
                  <div>
                    <p>EMPRESA {company.emp_id}</p>
                    <h3>{company.emp_nome}</h3>
                    <span>{formatDocument(company.emp_cnpj_cpf, company.emp_tipo_documento)}</span>
                  </div>
                  <span className={`admin-status ${company.liberada ? 'is-released' : 'is-blocked'}`}>
                    {company.liberada ? 'Válida' : company.dt_liberado ? 'Expirada' : 'Sem validade'}
                  </span>
                </header>

                <div className="admin-release-row">
                  <label className="admin-field">
                    <span>Válida até</span>
                    <input
                      type="date"
                      value={company.dt_liberado || ''}
                      onChange={(event) => updateCompanyDate(company.emp_id, event.target.value)}
                    />
                  </label>
                  <button
                    className="admin-primary-button"
                    type="button"
                    disabled={savingCompany === company.emp_id}
                    onClick={() => saveReleaseDate(company)}
                  >
                    {savingCompany === company.emp_id ? 'Salvando...' : 'Salvar validade'}
                  </button>
                </div>

                <div className="admin-users">
                  <h4>Usuários</h4>
                  {company.usuarios.map((user) => {
                    const isInitialAdmin = user.user_email?.toLowerCase() === INITIAL_ADMIN_EMAIL
                    return (
                      <label className="admin-user-row" key={user.user_cod}>
                        <span className="admin-user-copy">
                          <strong>{user.user_nome}</strong>
                          <small>{user.user_email || 'Email não informado'}</small>
                        </span>
                        <span className="admin-user-role">
                          <input
                            type="checkbox"
                            checked={Boolean(user.adm)}
                            disabled={isInitialAdmin || savingUser === String(user.user_cod)}
                            onChange={(event) => toggleAdmin(user, event.target.checked)}
                          />
                          <span>ADM</span>
                        </span>
                      </label>
                    )
                  })}
                </div>
              </article>
            ))}
          </div>
        ) : (
          <p className="admin-empty">Nenhuma empresa encontrada para os filtros selecionados.</p>
        )}
      </section>
    </main>
  )
}

export default Admin
