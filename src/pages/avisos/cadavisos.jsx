import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { APIGERENCIADOR } from '../../config-web'
import './cadavisos.css'

function CadAvisos() {
  const { avisoId } = useParams()
  const location = useLocation()
  const selectedNotice = location.state?.aviso
  const editing = Boolean(avisoId)
  const [dataAviso, setDataAviso] = useState(selectedNotice?.dt_aviso || '')
  const [descricao, setDescricao] = useState(selectedNotice?.aviso_text || '')
  const [loading, setLoading] = useState(editing)
  const [saving, setSaving] = useState(false)
  const [erro, setErro] = useState('')
  const navigate = useNavigate()

  useEffect(() => {
    if (!editing) return undefined

    const controller = new AbortController()
    async function carregarAviso() {
      const token = localStorage.getItem('token')
      const expiry = Number(localStorage.getItem('tokenExpiresAt'))
      if (!token || !expiry || expiry <= Date.now()) {
        localStorage.removeItem('token')
        localStorage.removeItem('tokenExpiresAt')
        navigate('/Login')
        return
      }

      try {
        const response = await fetch(
          `http://${APIGERENCIADOR}/avisos/${encodeURIComponent(avisoId)}`,
          {
            headers: { Authorization: `Bearer ${token}` },
            signal: controller.signal
          }
        )
        if (response.status === 401) {
          localStorage.removeItem('token')
          localStorage.removeItem('tokenExpiresAt')
          navigate('/Login')
          return
        }

        const result = await response.json()
        if (!response.ok || !result.aviso) {
          throw new Error(result.message || 'Não foi possível carregar o aviso')
        }
        setDataAviso(result.aviso.dt_aviso)
        setDescricao(result.aviso.aviso_text)
      } catch (requestError) {
        if (requestError.name !== 'AbortError') setErro(requestError.message)
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    }

    carregarAviso()
    return () => controller.abort()
  }, [avisoId, editing, navigate])

  async function salvarAviso(event) {
    event.preventDefault()
    setErro('')
    const token = localStorage.getItem('token')
    const expiry = Number(localStorage.getItem('tokenExpiresAt'))
    if (!token || !expiry || expiry <= Date.now()) {
      localStorage.removeItem('token')
      localStorage.removeItem('tokenExpiresAt')
      navigate('/Login')
      return
    }

    setSaving(true)
    try {
      const response = await fetch(
        editing
          ? `http://${APIGERENCIADOR}/avisos/${encodeURIComponent(avisoId)}`
          : `http://${APIGERENCIADOR}/avisos`,
        {
          method: editing ? 'PUT' : 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify({
            dt_aviso: dataAviso,
            aviso_text: descricao.trim()
          })
        }
      )
      if (response.status === 401) {
        localStorage.removeItem('token')
        localStorage.removeItem('tokenExpiresAt')
        navigate('/Login')
        return
      }

      const result = await response.json()
      if (!response.ok || !result.success) {
        throw new Error(result.message || (editing
          ? 'Não foi possível atualizar o aviso'
          : 'Não foi possível cadastrar o aviso'))
      }

      window.alert(editing ? 'Aviso atualizado.' : 'Aviso cadastrado.')
      navigate('/ConsAvisos')
    } catch (requestError) {
      setErro(requestError.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <main className="cad-avisos-page">
      <section className="cad-avisos-content" aria-labelledby="cad-avisos-title">
        <header className="cad-avisos-header">
          <p>CADASTRO</p>
          <h1 id="cad-avisos-title">{editing ? 'Editar aviso' : 'Novo aviso'}</h1>
        </header>

        <form className="cad-avisos-form" onSubmit={salvarAviso}>
          <div className="cad-avisos-field">
            <label htmlFor="data-aviso">Data do aviso</label>
            <input
              id="data-aviso"
              name="data-aviso"
              type="date"
              value={dataAviso}
              onChange={(event) => setDataAviso(event.target.value)}
              required
              disabled={loading || saving}
            />
          </div>
          <div className="cad-avisos-field">
            <label htmlFor="descricao-aviso">Descrição</label>
            <textarea
              id="descricao-aviso"
              name="descricao-aviso"
              rows={4}
              maxLength={200}
              value={descricao}
              onChange={(event) => setDescricao(event.target.value)}
              required
              disabled={loading || saving}
            />
            <small>{descricao.length}/200 caracteres</small>
          </div>

          {erro && <p className="cad-avisos-error" role="alert">{erro}</p>}

          <div className="cad-avisos-actions">
            <Link className="cad-avisos-button cad-avisos-button--back" to="/ConsAvisos">
              Voltar
            </Link>
            <button
              className="cad-avisos-button cad-avisos-button--confirm"
              type="submit"
              disabled={loading || saving}
            >
              {loading ? 'Carregando...' : saving ? 'Salvando...' : editing ? 'Salvar alterações' : 'Cadastrar aviso'}
            </button>
          </div>
        </form>
      </section>
    </main>
  )
}

export default CadAvisos
