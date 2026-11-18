import React, { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { APIGERENCIADOR } from '../../config-web'
import { encryptPassword } from '../../crypto-password'
import '../autenticacao.css'

function Login() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [loading, setLoading] = useState(false)
  const [sendingReset, setSendingReset] = useState(false)
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState('')
  const navigate = useNavigate()

  async function controller(event) {
    event.preventDefault()
    setLoading(true)
    setError(null)
    setNotice('')

    try {
      const encryptedPassword = await encryptPassword(password)
      // Envia a requisição de login para o servidor
      const response = await fetch('http://' + APIGERENCIADOR + '/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ email, encryptedPassword })
      })

      // aguarda a resposta do servidor
      const data = await response.json()

      if (!data.success) {
        throw new Error(data.message || 'Erro ao fazer login')
      }

      // se o login for realizado com sucesso
      if (data.success) {
        // valida se o token de acesso foi retornado pelo servidor
        if (!data.token) {
          throw new Error('O servidor não retornou um token de acesso')
        }

        // Guarda
        localStorage.setItem('token', data.token)
        localStorage.setItem(
          'tokenExpiresAt',
          String(Date.now() + Number(data.expiresIn || 3600) * 1000),
        )
        localStorage.removeItem('emp_id')
        localStorage.removeItem('user_cod')
        navigate(data.adm ? '/Admin' : '/Home')
      }
    } catch (err) {
      setError(err.message)
      console.log(err.message)
      window.alert('Erro ao fazer login: ' + err.message)
    } finally {
      setLoading(false)
    }
  }

  async function recuperarSenha() {
    setError(null)
    setNotice('')
    const normalizedEmail = email.trim().toLowerCase()
    if (!normalizedEmail) {
      setError('Informe seu email para receber o link de redefinição.')
      return
    }

    setSendingReset(true)
    try {
      const response = await fetch(`http://${APIGERENCIADOR}/recuperar-senha`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: normalizedEmail })
      })
      const data = await response.json()
      if (!response.ok || !data.success) {
        throw new Error(data.message || 'Não foi possível solicitar a redefinição de senha')
      }
      setNotice(data.message)
    } catch (err) {
      setError(err.message)
    } finally {
      setSendingReset(false)
    }
  }

  return (
    <main className="login-page">
      <section className="login-panel" aria-labelledby="login-title">
        <p className="login-kicker">Bem-vindo de volta</p>
        <h1 id="login-title">Vamos entrar no ritmo?</h1>
        <p className="login-subtitle">Acesse sua conta para acompanhar a equipe.</p>

        <form className="login-form" onSubmit={controller}>
          <div className="field-group">
            <label htmlFor="email">Email</label>
            <input
              id="email"
              name="email"
              type="email"
              autoComplete="email"
              placeholder="voce@exemplo.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>

          <div className="field-group">
            <label htmlFor="password">Senha</label>
            <div className="password-field">
              <input
                id="password"
                name="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                placeholder="Digite sua senha"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
              <button
                type="button"
                className="password-toggle"
                onClick={() => setShowPassword((current) => !current)}
                aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
              >
                {showPassword ? 'Ocultar' : 'Mostrar'}
              </button>
            </div>
          </div>

          <div className="login-options">
            <label className="remember-me" htmlFor="remember-me">
              <input id="remember-me" type="checkbox" />
              <span>Lembrar acesso</span>
            </label>
            <button className="login-help" type="button" onClick={recuperarSenha} disabled={sendingReset}>
              {sendingReset ? 'Enviando...' : 'Esqueci minha senha'}
            </button>
          </div>

          <button type="submit" className="login-submit" disabled={loading}>
            {loading ? 'Entrando...' : 'Entrar na plataforma'}
            <span aria-hidden="true">›</span>
          </button>
        </form>

        <p className="login-register-label">Ainda não tem acesso?</p>
        <Link className="register-link-text" to="/Registrar">
          Criar minha conta <span aria-hidden="true">↗</span>
        </Link>
        {error && <p className="login-error">{error}</p>}
        {notice && <p className="login-notice" role="status">{notice}</p>}
      </section>
    </main>
  )
}

export default Login