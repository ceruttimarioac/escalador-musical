import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { APIGERENCIADOR } from '../../config-web'
import './cadtemplates.css'

function CadTemplates() {
  const { temCod } = useParams()
  const editing = temCod !== undefined
  const [functions, setFunctions] = useState([])
  const [description, setDescription] = useState('')
  const [selectedFunctions, setSelectedFunctions] = useState([])
  const [selectedFunction, setSelectedFunction] = useState('')
  const [loadingFunctions, setLoadingFunctions] = useState(true)
  const [loadingTemplate, setLoadingTemplate] = useState(editing)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const navigate = useNavigate()

  useEffect(() => {
    const controller = new AbortController()

    async function loadFunctions() {
      const token = localStorage.getItem('token')
      const expiry = Number(localStorage.getItem('tokenExpiresAt'))
      if (!token || !expiry || expiry <= Date.now()) {
        localStorage.removeItem('token')
        localStorage.removeItem('tokenExpiresAt')
        navigate('/Login')
        return
      }

      try {
        const response = await fetch(`http://${APIGERENCIADOR}/consultafuncoes?q=`, {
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
        if (!response.ok || !Array.isArray(data.funcoes)) {
          throw new Error(data.message || 'Não foi possível consultar as funções')
        }
        setFunctions(data.funcoes)
      } catch (requestError) {
        if (requestError.name !== 'AbortError') setError(requestError.message)
      } finally {
        if (!controller.signal.aborted) setLoadingFunctions(false)
      }
    }

    loadFunctions()
    return () => controller.abort()
  }, [navigate])

  useEffect(() => {
    if (!editing) return undefined

    const controller = new AbortController()
    async function loadTemplate() {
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
          `http://${APIGERENCIADOR}/consultatemplates/${encodeURIComponent(temCod)}`,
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

        const data = await response.json()
        if (!response.ok || !data.template || !Array.isArray(data.template.funcoes)) {
          throw new Error(data.message || 'Não foi possível carregar o modelo')
        }
        setDescription(data.template.tem_desc || '')
        setSelectedFunctions(data.template.funcoes.map((funcao) => ({
          id: crypto.randomUUID(),
          func_cod: Number(funcao.func_cod),
          func_desc: funcao.func_desc
        })))
      } catch (requestError) {
        if (requestError.name !== 'AbortError') setError(requestError.message)
      } finally {
        if (!controller.signal.aborted) setLoadingTemplate(false)
      }
    }

    loadTemplate()
    return () => controller.abort()
  }, [editing, navigate, temCod])

  function addFunction() {
    const funcao = functions.find(
      (item) => String(item.func_cod) === selectedFunction
    )
    if (!funcao) return
    if (selectedFunctions.length >= 30) {
      setError('O modelo pode ter no máximo 30 vagas.')
      return
    }

    setError('')
    setSelectedFunctions((items) => [
      ...items,
      {
        id: crypto.randomUUID(),
        func_cod: Number(funcao.func_cod),
        func_desc: funcao.func_desc
      }
    ])
    setSelectedFunction('')
  }

  async function saveTemplate(event) {
    event.preventDefault()
    setError('')
    if (selectedFunctions.length < 1 || selectedFunctions.length > 30) {
      setError('Adicione de 1 a 30 vagas ao modelo.')
      return
    }
    if (!description.trim() || description.trim().length > 120) {
      setError('Informe uma descrição breve, com até 120 caracteres.')
      return
    }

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
          ? `http://${APIGERENCIADOR}/atualizatemplate/${encodeURIComponent(temCod)}`
          : `http://${APIGERENCIADOR}/cadastrartemplate`,
        {
          method: editing ? 'PUT' : 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify({
            tem_desc: description.trim(),
            funcoes: selectedFunctions.map((funcao) => Number(funcao.func_cod))
          })
        }
      )
      if (response.status === 401) {
        localStorage.removeItem('token')
        localStorage.removeItem('tokenExpiresAt')
        navigate('/Login')
        return
      }

      const data = await response.json()
      if (!response.ok || !data.success) {
        throw new Error(data.message || 'Não foi possível salvar o modelo')
      }

      window.alert(
        editing
          ? `Modelo ${data.template.tem_cod} atualizado.`
          : `Modelo ${data.template.tem_cod} cadastrado.`
      )
      navigate('/ConsTemplates')
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setSaving(false)
    }
  }

  const loading = loadingFunctions || loadingTemplate

  return (
    <main className="cad-templates-page">
      <section className="cad-templates-content" aria-labelledby="cad-templates-title">
        <header className="cad-templates-header">
          <p>CADASTRO</p>
          <h1 id="cad-templates-title">
            {editing ? `Editar modelo ${temCod}` : 'Novo modelo de escala'}
          </h1>
        </header>

        <p className="cad-templates-description">
          Cada função adicionada representa uma vaga. Você pode repetir uma função para
          definir mais de uma vaga dela no modelo.
        </p>

        <form className="cad-templates-form" onSubmit={saveTemplate}>
          <div className="cad-templates-field">
            <label htmlFor="template-descricao">Descrição</label>
            <input
              id="template-descricao"
              type="text"
              maxLength={120}
              autoComplete="off"
              placeholder="Ex.: Culto de domingo"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              required
              disabled={loading || saving}
            />
          </div>

          <div className="cad-templates-selector">
            <div className="cad-templates-field">
              <label htmlFor="template-funcao">Função</label>
              <select
                id="template-funcao"
                value={selectedFunction}
                onChange={(event) => setSelectedFunction(event.target.value)}
                disabled={loading || saving || functions.length === 0 || selectedFunctions.length >= 30}
              >
                <option value="">
                  {loadingFunctions
                    ? 'Carregando funções...'
                    : functions.length
                      ? 'Selecione uma função'
                      : 'Nenhuma função cadastrada'}
                </option>
                {functions.map((funcao) => (
                  <option key={funcao.func_cod} value={funcao.func_cod}>
                    {funcao.func_desc}
                  </option>
                ))}
              </select>
            </div>
            <button
              className="cad-templates-add"
              type="button"
              onClick={addFunction}
              disabled={!selectedFunction || loading || saving || selectedFunctions.length >= 30}
            >
              + Adicionar vaga
            </button>
          </div>

          <div className="cad-templates-list-header">
            <h2>Vagas do modelo</h2>
            <span>{selectedFunctions.length} / 30</span>
          </div>

          <div className="cad-templates-list">
            {loading ? (
              <p className="cad-templates-empty" role="status">Carregando dados...</p>
            ) : selectedFunctions.length ? (
              selectedFunctions.map((funcao, index) => (
                <div className="cad-templates-row" key={funcao.id}>
                  <span className="cad-templates-number">{index + 1}</span>
                  <span className="cad-templates-function">{funcao.func_desc}</span>
                  <button
                    className="cad-templates-remove"
                    type="button"
                    onClick={() => setSelectedFunctions((items) =>
                      items.filter((item) => item.id !== funcao.id)
                    )}
                    disabled={saving}
                  >
                    Remover
                  </button>
                </div>
              ))
            ) : (
              <p className="cad-templates-empty">Adicione ao menos uma função.</p>
            )}
          </div>

          {error && <p className="cad-templates-error" role="alert">{error}</p>}

          <div className="cad-templates-actions">
            <Link className="cad-templates-action cad-templates-action--back" to="/ConsTemplates">
              Voltar
            </Link>
            <button
              className="cad-templates-action cad-templates-action--confirm"
              type="submit"
              disabled={loading || saving || selectedFunctions.length === 0}
            >
              {saving ? 'Salvando...' : editing ? 'Salvar alterações' : 'Incluir modelo'}
            </button>
          </div>
        </form>
      </section>
    </main>
  )
}

export default CadTemplates
