import React, { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { APIGERENCIADOR } from '../../config-web'
import { encryptPassword } from '../../crypto-password'
import './registrar.css'

const INITIAL_ADMIN_EMAIL = 'marioruler7@gmail.com'

function Registrar() {
  const [companyName, setCompanyName] = useState('')
  const [documentType, setDocumentType] = useState('CNPJ')
  const [document, setDocument] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const navigate = useNavigate()
  const isInitialAdmin = email.trim().toLowerCase() === INITIAL_ADMIN_EMAIL

  function formatDocument(value, type) {
    const digits = value.replace(/\D/g, '').slice(0, type === 'CPF' ? 11 : 14)
    if (type === 'CPF') {
      return digits
        .replace(/^(\d{3})(\d)/, '$1.$2')
        .replace(/^(\d{3})\.(\d{3})(\d)/, '$1.$2.$3')
        .replace(/\.(\d{3})(\d)/, '.$1-$2')
    }
    return digits
      .replace(/^(\d{2})(\d)/, '$1.$2')
      .replace(/^(\d{2})\.(\d{3})(\d)/, '$1.$2.$3')
      .replace(/^(\d{2})\.(\d{3})\.(\d{3})(\d)/, '$1.$2.$3/$4')
      .replace(/\/(\d{4})(\d)/, '/$1-$2')
  }

  async function controller(event) {
    event.preventDefault()
    setLoading(true)
    setError(null)

    try {
      const encryptedPassword = await encryptPassword(password)
      const response = await fetch(`http://${APIGERENCIADOR}/registrar`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email,
          encryptedPassword,
          emp_nome: companyName.trim(),
          emp_tipo_documento: documentType,
          emp_cnpj_cpf: document.replace(/\D/g, '')
        })
      })

      const data = await response.json()
      if (!response.ok || !data.success) {
        throw new Error(data.message || 'Erro ao fazer registro')
      }

      window.alert(data.message || 'Cadastro realizado. Faça login para continuar.')
      navigate('/Login')
    } catch (err) {
      setError(err.message)
      window.alert('Erro ao fazer registro: ' + err.message)
    } finally {
      setLoading(false)
    }
  }

  const expectedDocumentLength = documentType === 'CPF' ? 14 : 18

  return (
    <main className="registrar-page">
      <section className="registrar-panel" aria-labelledby="login-title">
        <h1 id="login-title">Registrar</h1>
        <form className="registrar-form" onSubmit={controller}>
          <label htmlFor="company-name">Nome da empresa</label>
          <input
            id="company-name"
            name="company-name"
            type="text"
            autoComplete="organization"
            maxLength={120}
            value={companyName}
            onChange={(event) => setCompanyName(event.target.value)}
            required={!isInitialAdmin}
          />

          <fieldset className="registrar-document-type">
            <legend>Tipo de documento</legend>
            <label>
              <input
                type="radio"
                name="document-type"
                value="CNPJ"
                checked={documentType === 'CNPJ'}
                onChange={() => {
                  setDocumentType('CNPJ')
                  setDocument('')
                }}
              />
              <span>CNPJ</span>
            </label>
            <label>
              <input
                type="radio"
                name="document-type"
                value="CPF"
                checked={documentType === 'CPF'}
                onChange={() => {
                  setDocumentType('CPF')
                  setDocument('')
                }}
              />
              <span>CPF</span>
            </label>
          </fieldset>

          <label htmlFor="company-document">{documentType}</label>
          <input
            id="company-document"
            name="company-document"
            type="text"
            inputMode="numeric"
            autoComplete="off"
            maxLength={expectedDocumentLength}
            placeholder={documentType === 'CPF' ? '000.000.000-00' : '00.000.000/0000-00'}
            value={document}
            onChange={(event) => setDocument(formatDocument(event.target.value, documentType))}
            required={!isInitialAdmin}
          />

          <label htmlFor="email">Email</label>
          <input
            id="email"
            name="email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />

          <label htmlFor="password">Senha</label>
          <input
            id="password"
            name="password"
            type="password"
            autoComplete="new-password"
            minLength={6}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />

          <button type="submit" disabled={loading}>
            {loading ? 'Cadastrando...' : 'Registrar'}
          </button>
          
          <Link className="register-link-text" to="/Login">
            Logar-se
          </Link>
          {error && <p className="registrar-error" role="alert">{error}</p>}
        </form>
      </section>
    </main>
  )
}

export default Registrar