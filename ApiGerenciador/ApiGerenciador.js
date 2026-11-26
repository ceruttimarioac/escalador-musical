import fastify from 'fastify'
import cors from '@fastify/cors'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { 
  ADDRESS_WEB, ADDRESS_API, PORT_API, 
  ADDRESS_APIREGISTRADOR, ADDRESS_APIIA, 
  KEY_FIREBASE_API 
} from './config-apigerenciador.js'

const app = fastify({ logger: false });

// instancia as variáveis de ambiente para as URLs das APIs
const API_REGISTRADOR_URL = process.env.API_REGISTRADOR_URL || `http://${ADDRESS_APIREGISTRADOR}`;
const API_IA_URL = process.env.API_IA_URL || `http://${ADDRESS_APIIA}`;
const INITIAL_ADMIN_EMAIL = 'marioruler7@gmail.com'
const currentDirectory = path.dirname(fileURLToPath(import.meta.url))
const privateKeyPath = path.join(currentDirectory, 'keys', 'private.pem')
const publicKeyPath = path.join(currentDirectory, 'keys', 'public.pem')
const privateKey = fs.readFileSync(privateKeyPath, 'utf8')
const publicKey = fs.readFileSync(publicKeyPath, 'utf8')


// ------------------------------------------
// funções


async function consultarUsuarioFirebase(token) {
  if (!token) return null
  const url = `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${KEY_FIREBASE_API}`;
  const resposta = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      idToken: token
    })
  });
  const dados = await resposta.json();
  return resposta.ok ? dados.users?.[0] || null : null
}

async function obterUserIdfirebase(token) {
  const usuario = await consultarUsuarioFirebase(token)
  return usuario?.localId || false
}

async function criarContaFirebase(email, password) {
  const response = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${KEY_FIREBASE_API}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, returnSecureToken: true })
    }
  )
  const data = await response.json()
  return { response, data }
}

async function enviarVerificacaoEmail(token) {
  const response = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key=${KEY_FIREBASE_API}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestType: 'VERIFY_EMAIL', idToken: token })
    }
  )
  return response.ok
}

async function enviarRedefinicaoSenha(email) {
  return fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key=${KEY_FIREBASE_API}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestType: 'PASSWORD_RESET', email })
    }
  )
}

function isValidEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 254
}

function decryptPassword(encryptedPassword) {
  if (typeof encryptedPassword !== 'string' || !encryptedPassword) {
    throw new Error('Senha criptografada não informada')
  }
  const encrypted = Buffer.from(encryptedPassword, 'base64')
  if (encrypted.length === 0) {
    throw new Error('Senha criptografada inválida')
  }
  return crypto.privateDecrypt(
    {
      key: privateKey,
      padding: crypto.constants.RSA_PKCS1_OAEP_PADDING,
      oaepHash: 'sha256'
    },
    encrypted
  ).toString('utf8')
}

async function consultarRegistrador(path, options) {
  const response = await fetch(`${API_REGISTRADOR_URL}${path}`, options)
  const data = await response.json()
  return { response, data }
}

function isValidAvisoDate(value) {
  const date = typeof value === 'string' ? value.trim() : ''
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false
  const parsedDate = new Date(`${date}T00:00:00.000Z`)
  return Number.isFinite(parsedDate.getTime()) &&
    parsedDate.toISOString().slice(0, 10) === date
}

async function obterUidAutenticado(request, reply, { adminOnly = false } = {}) {
  const authorization = request.headers.authorization || ''
  const token = authorization.startsWith('Bearer ')
    ? authorization.slice('Bearer '.length)
    : ''
  let userId
  try {
    userId = await obterUserIdfirebase(token)
  } catch (error) {
    app.log.error(error)
    reply.code(503)
    request.authFailure = { success: false, code: 'FIREBASE_UNAVAILABLE', message: 'Não foi possível validar a sessão' }
    return null
  }

  if (!userId) {
    reply.code(401)
    request.authFailure = { success: false, code: 'UNAUTHENTICATED', message: 'Sessão do usuário expirada' }
    return null
  }

  try {
    const query = new URLSearchParams({ userId })
    const { response, data } = await consultarRegistrador(`/contextousuario?${query}`)
    if (!response.ok) {
      reply.code(response.status === 404 ? 401 : 503)
      request.authFailure = {
        success: false,
        code: response.status === 404 ? 'USER_NOT_REGISTERED' : 'AUTH_CONTEXT_UNAVAILABLE',
        message: data.message || 'Não foi possível validar o usuário'
      }
      return null
    }
    if (data.ativo !== 'S') {
      reply.code(403)
      request.authFailure = {
        success: false,
        code: 'USER_INACTIVE',
        message: 'Esta conta está inativa. Entre em contato com o administrador da empresa.'
      }
      return null
    }
    if (adminOnly && !data.adm) {
      reply.code(403)
      request.authFailure = { success: false, code: 'ADMIN_REQUIRED', message: 'Acesso restrito a administradores' }
      return null
    }
    if (!data.adm && !data.liberado) {
      reply.code(403)
      request.authFailure = {
        success: false,
        code: 'COMPANY_NOT_RELEASED',
        message: 'A validade de acesso da empresa expirou ou ainda não foi definida. Entre em contato com um administrador.'
      }
      return null
    }
    request.userContext = data
  } catch (error) {
    app.log.error(error)
    reply.code(503)
    request.authFailure = { success: false, code: 'AUTH_CONTEXT_UNAVAILABLE', message: 'Não foi possível validar a liberação da empresa' }
    return null
  }

  return userId
}

function respostaAutenticacao(request) {
  return request.authFailure || {
    success: false,
    code: 'UNAUTHENTICATED',
    message: 'Sessão do usuário expirada'
  }
}

await app.register(cors, {
  origin: ADDRESS_WEB,
  methods: ['GET', 'HEAD', 'POST', 'PUT', 'OPTIONS']
})

app.get('/chave-publica', async () => ({
  success: true,
  publicKey
}))

app.post('/login', async (request, reply) => {
  try {
    const email = String(request.body?.email || '').trim().toLowerCase()
    let password
    try {
      password = decryptPassword(request.body?.encryptedPassword)
    } catch (error) {
      reply.code(400)
      return { success: false, message: 'Senha criptografada inválida' }
    }
    if (!email || typeof password !== 'string') {
      reply.code(400)
      return { success: false, message: 'Informe email e senha' }
    }

    const response = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${KEY_FIREBASE_API}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          email,
          password: password,
          returnSecureToken: true
        })
      }
    );

    const data = await response.json();

    if (!response.ok) {
      reply.code(401)
      return {
        success: false,
        message: data.error?.message
      };
    }

    if (email === INITIAL_ADMIN_EMAIL) {
      const firebaseUser = await consultarUsuarioFirebase(data.idToken)
      if (!firebaseUser || firebaseUser.localId !== data.localId ||
          String(firebaseUser.email || '').toLowerCase() !== INITIAL_ADMIN_EMAIL) {
        reply.code(503)
        return { success: false, message: 'Não foi possível validar a conta administrativa' }
      }
      if (!firebaseUser.emailVerified) {
        const verificationSent = await enviarVerificacaoEmail(data.idToken)
        reply.code(403)
        return {
          success: false,
          code: 'ADMIN_EMAIL_NOT_VERIFIED',
          message: verificationSent
            ? 'Verifique o email da conta administrativa antes de entrar. Enviamos um novo link.'
            : 'A conta administrativa precisa ter o email verificado antes de entrar.'
        }
      }
      const { response: linkResponse, data: linkData } = await consultarRegistrador('/vincularadmin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: data.localId, email: INITIAL_ADMIN_EMAIL })
      })
      if (!linkResponse.ok) {
        reply.code(linkResponse.status)
        return { success: false, message: linkData.message || 'Não foi possível vincular o administrador inicial' }
      }
    }

    const query = new URLSearchParams({ userId: data.localId })
    const { response: contextResponse, data: userContext } = await consultarRegistrador(
      `/contextousuario?${query}`
    )

    if (!contextResponse.ok) {
      if (contextResponse.status === 404) {
        reply.code(403)
        return {
          success: false,
          code: 'USER_NOT_REGISTERED',
          message: 'Sua conta ainda não está vinculada a uma empresa. Conclua o cadastro antes de entrar.'
        }
      }
      reply.code(503)
      return {
        success: false,
        message: userContext.message || 'Não foi possível carregar os dados do usuário'
      }
    }

    if (userContext.ativo !== 'S') {
      reply.code(403)
      return {
        success: false,
        code: 'USER_INACTIVE',
        message: 'Esta conta está inativa. Entre em contato com o administrador da empresa.'
      }
    }

    if (!userContext.adm && !userContext.liberado) {
      reply.code(403)
      return {
        success: false,
        code: 'COMPANY_NOT_RELEASED',
        message: 'A validade de acesso da empresa expirou ou ainda não foi definida. Entre em contato com um administrador.'
      }
    }

    const { response: emailResponse, data: emailData } = await consultarRegistrador('/atualizaremailusuario', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: data.localId, email: data.email || email })
    })
    if (!emailResponse.ok) {
      reply.code(emailResponse.status)
      return { success: false, message: emailData.message || 'Não foi possível atualizar o email do usuário' }
    }

    return {
      success: true,
      token: data.idToken,
      expiresIn: data.expiresIn,
      adm: Boolean(userContext.adm)
    };

  } catch (error) {
    app.log.error(error)
    reply.code(503)
    return {
      success: false,
      message: 'Não foi possível concluir o login'
    }
  }
});

app.get('/contexto', async (request, reply) => {
  try {
    const userId = await obterUidAutenticado(request, reply)
    if (!userId) return respostaAutenticacao(request)

    const query = new URLSearchParams({ userId })
    const { response, data } = await consultarRegistrador(`/contextousuario?${query}`)
    reply.code(response.status)
    return data
  } catch {
    reply.code(503)
    return { success: false, message: 'Não foi possível consultar a empresa do usuário' }
  }
})

app.post('/recuperar-senha', async (request, reply) => {
  const email = String(request.body?.email || '').trim().toLowerCase()
  if (!isValidEmail(email)) {
    reply.code(400)
    return { success: false, message: 'Informe um email válido' }
  }

  try {
    const response = await enviarRedefinicaoSenha(email)
    const data = await response.json()
    if (!response.ok && data.error?.message !== 'EMAIL_NOT_FOUND') {
      app.log.error({ code: data.error?.message }, 'Falha ao solicitar redefinição de senha no Firebase')
      reply.code(503)
      return { success: false, message: 'Não foi possível solicitar a redefinição de senha' }
    }
    return {
      success: true,
      message: 'Se o email estiver cadastrado, o Firebase enviará instruções para redefinir a senha.'
    }
  } catch (error) {
    app.log.error(error)
    reply.code(503)
    return { success: false, message: 'Não foi possível solicitar a redefinição de senha' }
  }
})

app.post('/consultausuario/:userCod/redefinirsenha', async (request, reply) => {
  try {
    const userId = await obterUidAutenticado(request, reply)
    if (!userId) return respostaAutenticacao(request)

    const userCod = Number(request.params.userCod)
    if (!Number.isSafeInteger(userCod) || userCod < 1) {
      reply.code(400)
      return { success: false, message: 'Código de usuário inválido' }
    }

    const query = new URLSearchParams({ userId })
    const { response: userResponse, data: userData } = await consultarRegistrador(
      `/consultausuario/${userCod}?${query}`
    )
    if (!userResponse.ok) {
      reply.code(userResponse.status)
      return userData
    }
    if (!userData.usuario?.user_email) {
      reply.code(404)
      return { success: false, message: 'Não foi possível localizar o email do colaborador' }
    }

    const response = await enviarRedefinicaoSenha(userData.usuario.user_email)
    const data = await response.json()
    if (!response.ok && data.error?.message !== 'EMAIL_NOT_FOUND') {
      app.log.error({ code: data.error?.message }, 'Falha ao solicitar redefinição de senha no Firebase')
      reply.code(503)
      return { success: false, message: 'Não foi possível enviar o email de redefinição de senha' }
    }
    return {
      success: true,
      message: `Se ${userData.usuario.user_email} estiver cadastrado no Firebase, as instruções de redefinição serão enviadas.`
    }
  } catch (error) {
    app.log.error(error)
    reply.code(503)
    return { success: false, message: 'Não foi possível enviar o email de redefinição de senha' }
  }
})

app.post('/registrar', async (request, reply) => {
  try {
    const email = String(request.body?.email || '').trim().toLowerCase()
    let password
    try {
      password = decryptPassword(request.body?.encryptedPassword)
    } catch (error) {
      reply.code(400)
      return { success: false, message: 'Senha criptografada inválida' }
    }
    const companyName = String(request.body?.emp_nome || '').trim()
    const documentType = String(request.body?.emp_tipo_documento || '').trim().toUpperCase()
    const document = typeof request.body?.emp_cnpj_cpf === 'string'
      ? request.body.emp_cnpj_cpf.replace(/\D/g, '')
      : ''
    const expectedLength = documentType === 'CPF' ? 11 : documentType === 'CNPJ' ? 14 : 0

    if (!email || email.length > 254 || typeof password !== 'string' || password.length < 6) {
      reply.code(400)
      return {
        success: false,
        message: 'Informe email válido e senha com pelo menos 6 caracteres'
      };
    }

    if (email !== INITIAL_ADMIN_EMAIL &&
        (!companyName || companyName.length > 120 || !expectedLength || document.length !== expectedLength)) {
      reply.code(400)
      return { success: false, message: 'Informe nome da empresa e CPF/CNPJ válidos' }
    }

    const { response, data } = await criarContaFirebase(email, password)
    if (!response.ok) {
      reply.code(response.status)
      return { success: false, message: data.error?.message || 'Não foi possível criar a conta' }
    }

    if (email === INITIAL_ADMIN_EMAIL) {
      const verificationSent = await enviarVerificacaoEmail(data.idToken)
      if (!verificationSent) {
        reply.code(503)
        return { success: false, message: 'Conta criada, mas não foi possível enviar o email de verificação' }
      }
      return {
        success: true,
        requiresEmailVerification: true,
        message: 'Verifique o email da conta administrativa antes de fazer login'
      }
    }

    const { response: registrationResponse, data: registrationData } =
      await consultarRegistrador('/registrar-empresa', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: data.localId,
          email,
          empNome: companyName,
          empCnpjCpf: document,
          empTipoDocumento: documentType
        })
      })
    if (!registrationResponse.ok) {
      await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:delete?key=${KEY_FIREBASE_API}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ idToken: data.idToken })
        }
      )
      reply.code(registrationResponse.status)
      return registrationData
    }

    return {
      success: true,
      message: 'Conta e empresa cadastradas. Aguarde a liberação para acessar o sistema.'
    };

  } catch (error) {
    app.log.error(error)
    reply.code(503);
    return {
      success: false,
      message: 'Não foi possível concluir o cadastro'
    };
  }
});

app.get('/admin/empresas', async (request, reply) => {
  try {
    const userId = await obterUidAutenticado(request, reply, { adminOnly: true })
    if (!userId) return respostaAutenticacao(request)
    const query = new URLSearchParams({
      userId,
      q: String(request.query?.q || '').trim(),
      status: String(request.query?.status || 'todas'),
      data: String(request.query?.data || '')
    })
    const { response, data } = await consultarRegistrador(`/admin/empresas?${query}`)
    reply.code(response.status)
    return data
  } catch {
    reply.code(503)
    return { success: false, message: 'Não foi possível consultar as empresas' }
  }
})

app.put('/admin/empresas/:empId/liberacao', async (request, reply) => {
  try {
    const userId = await obterUidAutenticado(request, reply, { adminOnly: true })
    if (!userId) return respostaAutenticacao(request)
    const empId = Number(request.params.empId)
    const dtLiberado = request.body?.dt_liberado
    if (!Number.isSafeInteger(empId) || empId < 1 ||
        (dtLiberado !== null && dtLiberado !== '' && !isValidAvisoDate(dtLiberado))) {
      reply.code(400)
      return { success: false, message: 'Informe uma empresa e uma data válidas' }
    }
    const { response, data } = await consultarRegistrador(`/admin/empresas/${empId}/liberacao`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, dt_liberado: dtLiberado || null })
    })
    reply.code(response.status)
    return data
  } catch {
    reply.code(503)
    return { success: false, message: 'Não foi possível atualizar a validade de acesso da empresa' }
  }
})

app.put('/admin/usuarios/:userCod/adm', async (request, reply) => {
  try {
    const userId = await obterUidAutenticado(request, reply, { adminOnly: true })
    if (!userId) return respostaAutenticacao(request)
    const userCod = Number(request.params.userCod)
    const isAdmin = request.body?.adm
    if (!Number.isSafeInteger(userCod) || userCod < 1 || typeof isAdmin !== 'boolean') {
      reply.code(400)
      return { success: false, message: 'Informe usuário e situação administrativa válidos' }
    }
    const { response, data } = await consultarRegistrador(`/admin/usuarios/${userCod}/adm`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, adm: isAdmin })
    })
    reply.code(response.status)
    return data
  } catch {
    reply.code(503)
    return { success: false, message: 'Não foi possível atualizar o perfil administrativo' }
  }
})

app.get('/resumo-home', async (request, reply) => {
  try {
    const userId = await obterUidAutenticado(request, reply)
    if (!userId) return respostaAutenticacao(request)
    const query = new URLSearchParams({ userId })
    const { response, data } = await consultarRegistrador(`/resumo-home?${query}`)
    reply.code(response.status)
    return { ...data, adm: Boolean(request.userContext?.adm) }
  } catch {
    reply.code(503)
    return { success: false, message: 'Não foi possível carregar as informações da Home' }
  }
})

app.get('/consultafuncoes', async (request, reply) => {
  try {
    const userId = await obterUidAutenticado(request, reply)
    if (!userId) return respostaAutenticacao(request)

    const query = new URLSearchParams({
      userId,
      q: request.query.q || ''
    })
    const { response, data } = await consultarRegistrador(`/consultafuncoes?${query}`)
    reply.code(response.status)
    return data
  } catch {
    reply.code(503)
    return { success: false, message: 'Não foi possível consultar as funções' }
  }
})

app.get('/consultatemplates', async (request, reply) => {
  try {
    const userId = await obterUidAutenticado(request, reply)
    if (!userId) return respostaAutenticacao(request)

    const query = new URLSearchParams({ userId })
    const { response, data } = await consultarRegistrador(`/consultatemplates?${query}`)
    reply.code(response.status)
    return data
  } catch {
    reply.code(503)
    return { success: false, message: 'Não foi possível consultar os modelos de escala' }
  }
})

app.get('/consultatemplates/:temCod', async (request, reply) => {
  try {
    const userId = await obterUidAutenticado(request, reply)
    if (!userId) return respostaAutenticacao(request)

    const temCod = Number(request.params.temCod)
    if (!Number.isSafeInteger(temCod) || temCod < 1) {
      reply.code(400)
      return { success: false, message: 'Código de modelo inválido' }
    }

    const query = new URLSearchParams({ userId })
    const { response, data } = await consultarRegistrador(
      `/consultatemplates/${temCod}?${query}`
    )
    reply.code(response.status)
    return data
  } catch {
    reply.code(503)
    return { success: false, message: 'Não foi possível consultar o modelo de escala' }
  }
})

app.post('/cadastrartemplate', async (request, reply) => {
  try {
    const userId = await obterUidAutenticado(request, reply)
    if (!userId) return respostaAutenticacao(request)

    const temDesc = String(request.body?.tem_desc || '').trim()
    const { funcoes } = request.body || {}
    if (!temDesc || temDesc.length > 120 ||
        !Array.isArray(funcoes) || funcoes.length < 1 || funcoes.length > 30 ||
        funcoes.some((funcCod) => !Number.isSafeInteger(funcCod) || funcCod < 1)) {
      reply.code(400)
      return { success: false, message: 'Informe descrição e de 1 a 30 funções válidas para o modelo' }
    }

    const { response, data } = await consultarRegistrador('/cadastrartemplate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, tem_desc: temDesc, funcoes })
    })
    reply.code(response.status)
    return data
  } catch {
    reply.code(503)
    return { success: false, message: 'Não foi possível cadastrar o modelo de escala' }
  }
})

app.put('/atualizatemplate/:temCod', async (request, reply) => {
  try {
    const userId = await obterUidAutenticado(request, reply)
    if (!userId) return respostaAutenticacao(request)

    const temCod = Number(request.params.temCod)
    const temDesc = String(request.body?.tem_desc || '').trim()
    const { funcoes } = request.body || {}
    if (!Number.isSafeInteger(temCod) || temCod < 1 ||
        !temDesc || temDesc.length > 120 ||
        !Array.isArray(funcoes) || funcoes.length < 1 || funcoes.length > 30 ||
        funcoes.some((funcCod) => !Number.isSafeInteger(funcCod) || funcCod < 1)) {
      reply.code(400)
      return { success: false, message: 'Informe código, descrição e de 1 a 30 funções válidas para o modelo' }
    }

    const { response, data } = await consultarRegistrador(
      `/atualizatemplate/${temCod}`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, tem_desc: temDesc, funcoes })
      }
    )
    reply.code(response.status)
    return data
  } catch {
    reply.code(503)
    return { success: false, message: 'Não foi possível atualizar o modelo de escala' }
  }
})

app.get('/consultafuncoes/:funcCod', async (request, reply) => {
  try {
    const userId = await obterUidAutenticado(request, reply)
    if (!userId) return respostaAutenticacao(request)

    const funcCod = Number(request.params.funcCod)
    if (!Number.isInteger(funcCod) || funcCod < 1) {
      reply.code(400)
      return { success: false, message: 'Código de função inválido' }
    }

    const query = new URLSearchParams({ userId })
    const { response, data } = await consultarRegistrador(
      `/consultafuncoes/${funcCod}?${query}`
    )
    reply.code(response.status)
    return data
  } catch {
    reply.code(503)
    return { success: false, message: 'Não foi possível consultar a função' }
  }
})

app.post('/cadastrarfuncao', async (request, reply) => {
  try {
    const userId = await obterUidAutenticado(request, reply)
    if (!userId) return respostaAutenticacao(request)

    const { func_desc: funcDesc } = request.body || {}
    if (!String(funcDesc || '').trim()) {
      reply.code(400)
      return { success: false, message: 'Informe a descrição da função' }
    }

    const { response, data } = await consultarRegistrador('/cadastrarfuncao', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, func_desc: String(funcDesc).trim() })
    })
    reply.code(response.status)
    return data
  } catch {
    reply.code(503)
    return { success: false, message: 'Não foi possível cadastrar a função' }
  }
})

app.put('/consultafuncoes/:funcCod', async (request, reply) => {
  try {
    const userId = await obterUidAutenticado(request, reply)
    if (!userId) return respostaAutenticacao(request)

    const funcCod = Number(request.params.funcCod)
    const funcDesc = String(request.body?.func_desc || '').trim()
    if (!Number.isInteger(funcCod) || funcCod < 1 || !funcDesc || funcDesc.length > 200) {
      reply.code(400)
      return { success: false, message: 'Informe código e descrição válidos para a função' }
    }

    const { response, data } = await consultarRegistrador(`/atualizarfuncao/${funcCod}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, func_desc: funcDesc })
    })
    reply.code(response.status)
    return data
  } catch {
    reply.code(503)
    return { success: false, message: 'Não foi possível atualizar a função' }
  }
})

app.get('/avisos', async (request, reply) => {
  try {
    const userId = await obterUidAutenticado(request, reply)
    if (!userId) return respostaAutenticacao(request)

    const query = new URLSearchParams({
      userId,
      q: request.query?.q || ''
    })
    const { response, data } = await consultarRegistrador(`/avisos?${query}`)
    reply.code(response.status)
    return data
  } catch {
    reply.code(503)
    return { success: false, message: 'Não foi possível consultar os avisos' }
  }
})

app.get('/avisos/:avisoId', async (request, reply) => {
  try {
    const userId = await obterUidAutenticado(request, reply)
    if (!userId) return respostaAutenticacao(request)

    const avisoId = Number(request.params.avisoId)
    if (!Number.isSafeInteger(avisoId) || avisoId < 1) {
      reply.code(400)
      return { success: false, message: 'Código de aviso inválido' }
    }

    const query = new URLSearchParams({ userId })
    const { response, data } = await consultarRegistrador(`/avisos/${avisoId}?${query}`)
    reply.code(response.status)
    return data
  } catch {
    reply.code(503)
    return { success: false, message: 'Não foi possível consultar o aviso' }
  }
})

app.post('/avisos', async (request, reply) => {
  try {
    const userId = await obterUidAutenticado(request, reply)
    if (!userId) return respostaAutenticacao(request)

    const avisoText = String(request.body?.aviso_text || '').trim()
    const dtAviso = String(request.body?.dt_aviso || '').trim()
    if (!avisoText || avisoText.length > 200 || !isValidAvisoDate(dtAviso)) {
      reply.code(400)
      return { success: false, message: 'Informe uma data e uma descrição válida para o aviso' }
    }

    const { response, data } = await consultarRegistrador('/avisos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, dt_aviso: dtAviso, aviso_text: avisoText })
    })
    reply.code(response.status)
    return data
  } catch {
    reply.code(503)
    return { success: false, message: 'Não foi possível cadastrar o aviso' }
  }
})

app.put('/avisos/:avisoId', async (request, reply) => {
  try {
    const userId = await obterUidAutenticado(request, reply)
    if (!userId) return respostaAutenticacao(request)

    const avisoId = Number(request.params.avisoId)
    const avisoText = String(request.body?.aviso_text || '').trim()
    const dtAviso = String(request.body?.dt_aviso || '').trim()
    if (!Number.isSafeInteger(avisoId) || avisoId < 1 ||
      !avisoText || avisoText.length > 200 || !isValidAvisoDate(dtAviso)) {
      reply.code(400)
      return { success: false, message: 'Informe código, data e descrição válidos para o aviso' }
    }

    const { response, data } = await consultarRegistrador(`/avisos/${avisoId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, dt_aviso: dtAviso, aviso_text: avisoText })
    })
    reply.code(response.status)
    return data
  } catch {
    reply.code(503)
    return { success: false, message: 'Não foi possível atualizar o aviso' }
  }
})

app.post('/cadastrarusuario', async (request, reply) => {
  const userId = await obterUidAutenticado(request, reply)
  if (!userId) return respostaAutenticacao(request)

  const { nome, email, ativo = 'S', func_cod: funcCod } = request.body || {}
  let password
  try {
    password = decryptPassword(request.body?.encryptedPassword)
  } catch (error) {
    reply.code(400)
    return { success: false, message: 'Senha criptografada inválida' }
  }
  const userNome = String(nome || '').trim()
  const userEmail = typeof email === 'string' ? email.trim().toLowerCase() : ''
  const functionCode = Number(funcCod)
  if (!userNome || userNome.length > 120 || !userEmail || userEmail.length > 254 || typeof password !== 'string' || password.length < 6 || !['S', 'N'].includes(ativo) || !Number.isInteger(functionCode) || functionCode < 1) {
    reply.code(400)
    return { success: false, message: 'Informe nome, email, senha e uma função válida' }
  }
  if (userEmail === INITIAL_ADMIN_EMAIL) {
    reply.code(409)
    return { success: false, message: 'O email do administrador inicial é reservado' }
  }

  try {
    const contextQuery = new URLSearchParams({ userId })
    const { response: contextResponse, data: userContext } = await consultarRegistrador(
      `/contextousuario?${contextQuery}`
    )
    if (!contextResponse.ok) {
      reply.code(contextResponse.status)
      return userContext
    }

    const { response: firebaseResponse, data: firebaseData } =
      await criarContaFirebase(userEmail, password)
    if (!firebaseResponse.ok) {
      reply.code(firebaseResponse.status)
      return { success: false, message: firebaseData.error?.message || 'Não foi possível criar o usuário' }
    }

    const registration = await consultarRegistrador('/cadastrarusuario', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userId,
        firebaseUid: firebaseData.localId,
        userEmail,
        userNome,
        ativo,
        funcCod: functionCode
      })
    })

    if (!registration.response.ok) {
      const deleteResponse = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:delete?key=${KEY_FIREBASE_API}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ idToken: firebaseData.token })
        }
      )
      if (!deleteResponse.ok) app.log.error('Falha ao remover usuário Firebase após erro no cadastro local')
      reply.code(registration.response.status)
      return registration.data
    }

    return { success: true, ...registration.data }
  } catch (error) {
    app.log.error(error)
    reply.code(503)
    return { success: false, message: 'Não foi possível cadastrar o usuário' }
  }
})


app.get('/consultausuario', async (request, reply) => {
  try {
    const userId = await obterUidAutenticado(request, reply)
    if (!userId) {
      return respostaAutenticacao(request)
    }

    const query = new URLSearchParams({
      q: request.query.q || request.query.textopesquisado || '',
      userId
    });
    const { response, data } = await consultarRegistrador(`/consultausuario?${query}`)
    reply.code(response.status)
    return data
  } catch (error) {
    app.log.error(error)
    reply.code(503);
    return {
      success: false,
      message: 'Não foi possível consultar os usuários'
    };
  }
});

app.get('/consultausuario/:userCod', async (request, reply) => {
  try {
    const userId = await obterUidAutenticado(request, reply)
    if (!userId) return respostaAutenticacao(request)

    const userCod = Number(request.params.userCod)
    if (!Number.isInteger(userCod) || userCod < 1) {
      reply.code(400)
      return { success: false, message: 'Código de usuário inválido' }
    }

    const query = new URLSearchParams({ userId })
    const { response, data } = await consultarRegistrador(
      `/consultausuario/${userCod}?${query}`
    )
    reply.code(response.status)
    return data
  } catch {
    reply.code(503)
    return { success: false, message: 'Não foi possível consultar o colaborador' }
  }
})

app.put('/consultausuario/:userCod', async (request, reply) => {
  try {
    const userId = await obterUidAutenticado(request, reply)
    if (!userId) return respostaAutenticacao(request)

    const userCod = Number(request.params.userCod)
    const userNome = String(request.body?.user_nome || '').trim()
    const functionCode = Number(request.body?.func_cod)
    const ativo = request.body?.ativo
    if (!Number.isInteger(userCod) || userCod < 1 || !userNome || userNome.length > 120 || !['S', 'N'].includes(ativo) || !Number.isInteger(functionCode) || functionCode < 1) {
      reply.code(400)
      return { success: false, message: 'Informe nome, situação e função válidos' }
    }

    const { response, data } = await consultarRegistrador(`/atualizarusuario/${userCod}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userId,
        userNome,
        ativo,
        funcCod: functionCode,
        indisponibilidades: request.body.indisponibilidades
      })
    })
    reply.code(response.status)
    return data
  } catch {
    reply.code(503)
    return { success: false, message: 'Não foi possível atualizar o colaborador' }
  }
})





app.get('/consultarusuariosdisponiveis', async (request, reply) => {
  try {
    const userId = await obterUidAutenticado(request, reply);

    if (!userId) {
      return respostaAutenticacao(request)
    }

    const { funcCod, data } = request.query || {};

    const query = new URLSearchParams({
      userId,
      funcCod: String(funcCod || ''),
      data: String(data || '')
    });

    const { response, data: resultado } =
      await consultarRegistrador(
        `/consultarusuariosdisponiveis?${query}`
      );

    reply.code(response.status);
    return resultado;

  } catch {

    reply.code(503);
    return {
      success: false,
      message: 'Não foi possível consultar os colaboradores disponíveis'
    };
  }
});


app.post('/inseriescalas', async (request, reply) => {
  try {
    const userId = await obterUidAutenticado(request, reply)

    if (!userId) {
      return respostaAutenticacao(request)
    }

    const { data, periodo, itens } = request.body || {}

    if (
      !data ||
      !['M', 'T', 'N'].includes(periodo) ||
      !Array.isArray(itens) ||
      itens.length === 0 ||
      itens.length > 30
    ) {
      reply.code(400)
      return {
        success: false,
        message: 'Informe data, período e até 30 colaboradores.'
      }
    }

    const itensFormatados = itens.map((item) => ({
      cod_user_func: Number(item.cod_user_func)
    }))

    if (
      itensFormatados.some(
        (item) =>
          !Number.isSafeInteger(item.cod_user_func) ||
          item.cod_user_func < 1
      )
    ) {
      reply.code(400)
      return {
        success: false,
        message: 'Selecione um colaborador válido para cada função.'
      }
    }

    const { response, data: resultado } = await consultarRegistrador(
      '/inseriescalas',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          userId,
          data,
          periodo,
          itens: itensFormatados
        })
      }
    )

    reply.code(response.status)
    return resultado

  } catch {

    reply.code(503)

    return {
      success: false,
      message: 'Não foi possível cadastrar a escala.'
    }
  }
})


app.get('/consultarescala/:escCod', async (request, reply) => {
  try {
    const userId = await obterUidAutenticado(request, reply)

    if (!userId) {
      return respostaAutenticacao(request)
    }

    const escCod = Number(request.params.escCod)

    if (!Number.isSafeInteger(escCod) || escCod < 1) {
      reply.code(400)
      return {
        success: false,
        message: 'Informe um código de escala válido.'
      }
    }

    const { response, data } = await consultarRegistrador(
      `/consultarescala/${escCod}?userId=${encodeURIComponent(userId)}`
    )

    reply.code(response.status)
    return data
  } catch {

    reply.code(503)
    return {
      success: false,
      message: 'Não foi possível consultar a escala.'
    }
  }
})


app.put('/atualizaescalas/:escCod', async (request, reply) => {
  try {
    const userId = await obterUidAutenticado(request, reply)

    if (!userId) {
      return respostaAutenticacao(request)
    }

    const escCod = Number(request.params.escCod)
    const { data, periodo, itens } = request.body || {}

    if (!Number.isSafeInteger(escCod) || escCod < 1) {
      reply.code(400)
      return {
        success: false,
        message: 'Informe um código de escala válido.'
      }
    }

    if (
      !data ||
      !['M', 'T', 'N'].includes(periodo) ||
      !Array.isArray(itens) ||
      itens.length < 1 ||
      itens.length > 30
    ) {
      reply.code(400)
      return {
        success: false,
        message: 'Informe data, período e até 30 colaboradores.'
      }
    }

    const itensFormatados = itens.map((item) => ({
      cod_user_func: Number(item?.cod_user_func)
    }))

    if (
      itensFormatados.some(
        (item) =>
          !Number.isSafeInteger(item.cod_user_func) ||
          item.cod_user_func < 1
      )
    ) {
      reply.code(400)
      return {
        success: false,
        message: 'Selecione um colaborador válido para cada função.'
      }
    }

    const { response, data: resultado } = await consultarRegistrador(
      `/atualizaescalas/${escCod}`,
      {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          userId,
          data,
          periodo,
          itens: itensFormatados
        })
      }
    )

    reply.code(response.status)
    return resultado
  } catch {

    reply.code(503)
    return {
      success: false,
      message: 'Não foi possível atualizar a escala.'
    }
  }
})



app.post('/geraescalaia', async (request, reply) => {
  try {
    const userId = await obterUidAutenticado(request, reply)
    if (!userId) {
      return respostaAutenticacao(request)
    }

    const {
      escalas,
      usuariosExcluidos = [],
      atribuicoesFixas = []
    } = request.body || {}

    if (!Array.isArray(escalas) || escalas.length === 0 ||
        !Array.isArray(usuariosExcluidos) || !Array.isArray(atribuicoesFixas)) {
      reply.code(400)
      return { success: false, message: 'Dados de geração inválidos.' }
    }

    const excluidos = new Set()
    for (const codigo of usuariosExcluidos) {
      if (!Number.isSafeInteger(codigo) || codigo < 1) {
        reply.code(400)
        return { success: false, message: 'Colaborador excluído inválido.' }
      }
      excluidos.add(codigo)
    }

    const datas = new Set()
    const tarefas = []

    for (const escala of escalas) {
      const { data, periodo, funcoes } = escala || {}
      const dataObj = new Date(`${data}T00:00:00Z`)
      const dataValida = typeof data === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(data) &&
        !Number.isNaN(dataObj.getTime()) &&
        dataObj.toISOString().slice(0, 10) === data

      if (!dataValida || !['M', 'T', 'N'].includes(periodo) ||
          !Array.isArray(funcoes) || funcoes.length === 0 || funcoes.length > 30) {
        reply.code(400)
        return { success: false, message: 'Data, período ou funções inválidos.' }
      }

      datas.add(data)
      for (const funcCod of funcoes) {
        const codigo = Number(funcCod)
        if (!Number.isSafeInteger(codigo) || codigo < 1) {
          reply.code(400)
          return { success: false, message: 'Código de função inválido.' }
        }
        tarefas.push({ indice: tarefas.length, data, periodo, funcCod: codigo })
      }
    }

    const ordenadas = [...datas].sort()
    const inicio = Date.parse(`${ordenadas[0]}T00:00:00Z`)
    const fim = Date.parse(`${ordenadas[ordenadas.length - 1]}T00:00:00Z`)
    if (datas.size > 30 || (fim - inicio) / 86400000 >= 30 || tarefas.length > 900) {
      reply.code(400)
      return { success: false, message: 'Limite de geração excedido.' }
    }

    // O índice corresponde à posição de cada função na ordem enviada em escalas.
    // Assim, duas funções iguais no mesmo período continuam sendo vagas distintas.
    const fixas = new Map()
    const ocupadosManuais = new Set()
    for (const fixa of atribuicoesFixas) {
      const { indice, userCod, codUserFunc } = fixa || {}
      if (!Number.isSafeInteger(indice) || indice < 0 || indice >= tarefas.length ||
          !Number.isSafeInteger(userCod) || userCod < 1 ||
          !Number.isSafeInteger(codUserFunc) || codUserFunc < 1 ||
          fixas.has(indice) || excluidos.has(userCod)) {
        reply.code(400)
        return { success: false, message: 'Atribuição manual inválida.' }
      }
      const tarefa = tarefas[indice]
      const chave = `${tarefa.data}|${tarefa.periodo}|${userCod}`
      if (ocupadosManuais.has(chave)) {
        reply.code(400)
        return { success: false, message: 'Colaborador repetido no mesmo período.' }
      }
      ocupadosManuais.add(chave)
      fixas.set(indice, { userCod, codUserFunc })
    }

    const cache = new Map()
    const cacheConflitos = new Map()
    const disponibilidade = []
    const resultadoFinal = Array(tarefas.length).fill(null)

    for (const tarefa of tarefas) {
      const chavePeriodo = `${tarefa.data}|${tarefa.periodo}`
      if (!cacheConflitos.has(chavePeriodo)) {
        const query = new URLSearchParams({
          userId, data: tarefa.data, periodo: tarefa.periodo
        })
        const { response, data: resultado } = await consultarRegistrador(
          `/consultarconflitosescala?${query}`
        )
        if (!response.ok || !resultado.success ||
            !Array.isArray(resultado.usuariosOcupados)) {
          reply.code(503)
          return { success: false, message: 'Não foi possível verificar os conflitos das escalas.' }
        }
        cacheConflitos.set(chavePeriodo, new Set(resultado.usuariosOcupados.map(Number)))
      }

      const chaveFuncao = `${tarefa.data}|${tarefa.funcCod}`
      if (!cache.has(chaveFuncao)) {
        const query = new URLSearchParams({
          userId, funcCod: String(tarefa.funcCod), data: tarefa.data
        })
        const { response, data: resultado } = await consultarRegistrador(
          `/consultarusuariosdisponiveis?${query}`
        )
        if (!response.ok || !resultado.success || !Array.isArray(resultado.usuarios)) {
          reply.code(503)
          return { success: false, message: 'Erro ao consultar colaboradores disponíveis.' }
        }
        cache.set(chaveFuncao, resultado.usuarios)
      }

      const usuarios = cache.get(chaveFuncao)
        .filter(u => !excluidos.has(Number(u.user_cod)) &&
          !cacheConflitos.get(chavePeriodo).has(Number(u.user_cod)))
        .map(u => ({
          userCod: Number(u.user_cod),
          nome: u.user_nome,
          codUserFunc: Number(u.cod_user_func)
        }))

      const fixa = fixas.get(tarefa.indice)
      if (fixa) {
        const usuario = usuarios.find(u =>
          u.userCod === fixa.userCod && u.codUserFunc === fixa.codUserFunc)
        if (!usuario) {
          reply.code(409)
          return { success: false, message: `A escolha manual da posição ${tarefa.indice + 1} não está disponível.` }
        }
        resultadoFinal[tarefa.indice] = {
          ...tarefa, userCod: fixa.userCod,
          codUserFunc: fixa.codUserFunc, nome: usuario.nome, origem: 'manual'
        }
      } else {
        disponibilidade.push({
          ...tarefa,
          usuarios: usuarios.filter(u =>
            !ocupadosManuais.has(`${tarefa.data}|${tarefa.periodo}|${u.userCod}`))
        })
      }
    }

    // Quando todas as posições foram preenchidas manualmente, não é necessário chamar o Gemini.
    if (disponibilidade.length > 0) {
            const contents = `Você é responsável por sugerir escalas de trabalho.
Para cada posição escolha somente um colaborador da lista permitida.
Não invente colaboradores. Não use o mesmo colaborador duas vezes na mesma data e período.
Distribua o trabalho de maneira equilibrada.
Quando não houver colaborador disponível, use null em userCod e codUserFunc.
Retorne exatamente uma entrada por posição, mantendo o campo indice de cada posição.
Responda apenas com JSON válido no formato:
{"escalas":[{"indice":0,"userCod":1,"codUserFunc":1}]}
Posições: ${JSON.stringify(disponibilidade)}`

      const response = await fetch(`${API_IA_URL}/gerar`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contents }),
        signal: AbortSignal.timeout(65000)
      })

      const resposta = await response.json()

      if (!response.ok || !resposta.success) {
        reply.code(502)
        return {
          success: false,
          message: resposta.message || 'Falha na comunicação com a ApiIa.'
        }
      }

      let sugestao
      try {
        sugestao = JSON.parse(resposta.text)
      } catch {
        reply.code(502)
        return { success: false, message: 'Resposta inválida do Gemini.' }
      }
      if (!Array.isArray(sugestao?.escalas) ||
          sugestao.escalas.length !== disponibilidade.length) {
        reply.code(502)
        return { success: false, message: 'Quantidade de escalas inválida.' }
      }

      const restantes = new Map(disponibilidade.map(p => [p.indice, p]))
      const utilizados = new Set(ocupadosManuais)
      for (const item of sugestao.escalas) {
        const posicao = restantes.get(item?.indice)
        if (!posicao) {
          reply.code(502)
          return { success: false, message: 'Posição inválida retornada pela IA.' }
        }
        restantes.delete(item.indice)
        const userCod = item.userCod == null ? null : Number(item.userCod)
        const codUserFunc = item.codUserFunc == null ? null : Number(item.codUserFunc)
        const usuario = posicao.usuarios.find(u =>
          u.userCod === userCod && u.codUserFunc === codUserFunc)
        const chave = `${posicao.data}|${posicao.periodo}|${userCod}`
        if ((userCod !== null && !usuario) ||
            (userCod === null && codUserFunc !== null) ||
            (userCod !== null && utilizados.has(chave))) {
          reply.code(502)
          return { success: false, message: 'Atribuição inválida retornada pela IA.' }
        }
        if (userCod !== null) utilizados.add(chave)
        resultadoFinal[posicao.indice] = {
          ...posicao, usuarios: undefined, userCod, codUserFunc,
          nome: usuario?.nome || null, origem: 'ia'
        }
      }
    }

    return {
      success: true,
      message: 'Sugestão gerada. Revise antes de salvar.',
      escalas: resultadoFinal
    }
  } catch (error) {
    console.error('ERRO GERAESCALAIA:', error)
    reply.code(503)
    return { success: false, message: 'Não foi possível gerar a escala com o Gemini.' }
  }
})

app.get('/consultaescalas', async (request, reply) => {
  try {

    const userId = await obterUidAutenticado(request, reply)
    if (!userId) return respostaAutenticacao(request)

    const query = new URLSearchParams({
      userId,
      q: String(request.query.q || '').trim()
    })
    const { response, data } = await consultarRegistrador(
      `/consultaescalas?${query}`
    )

    reply.code(response.status)
    return data
  } catch {
    reply.code(503)
    return { success: false, message: 'Não foi possível consultar as escalas' }
  }
})

const start = async () => {
  try {
    await app.listen({ port: PORT_API, host: ADDRESS_API });
    console.log(`Server is running on port ${PORT_API}`);
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
};

start();
