import fastify from 'fastify'
import { Pool } from 'pg'
import { ADDRESS_API, PORT_API, IP_DB, PORT_DB, PASSWORD_DB, USER_DB, DATABASE_DB } from './config-apiregistrador.js'

const app = fastify({ logger: false });
const pool = new Pool({
  host: IP_DB,
  port: PORT_DB,
  user: USER_DB,
  password: PASSWORD_DB,
  database: DATABASE_DB
});

const INITIAL_ADMIN_EMAIL = 'marioruler7@gmail.com'

function isValidAvisoDate(value) {
  const date = typeof value === 'string' ? value.trim() : ''
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false
  const parsedDate = new Date(`${date}T00:00:00.000Z`)
  return Number.isFinite(parsedDate.getTime()) &&
    parsedDate.toISOString().slice(0, 10) === date
}

function normalizeEmail(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : ''
}

function normalizeDocument(value, documentType) {
  const document = typeof value === 'string' ? value.replace(/\D/g, '') : ''
  const expectedLength = documentType === 'CPF' ? 11 : documentType === 'CNPJ' ? 14 : 0
  return expectedLength && document.length === expectedLength ? document : ''
}

app.get('/contextousuario', async (request, reply) => {
  const userId = String(request.query.userId || '')
  if (!userId) {
    reply.code(400)
    return { success: false, message: 'Identificador do usuário não informado' }
  }

  try {
    const { rows } = await pool.query(
      `SELECT U.EMP_ID, U.USER_COD, U.USER_NOME, U.USER_EMAIL, U.ADM, U.ATIVO,
              E.EMP_NOME, E.EMP_CNPJ_CPF, E.EMP_TIPO_DOCUMENTO,
              TO_CHAR(E.DT_LIBERADO, 'YYYY-MM-DD') AS DT_LIBERADO,
              (E.DT_LIBERADO IS NOT NULL AND E.DT_LIBERADO >= CURRENT_DATE) AS LIBERADO
       FROM USUARIO U
       JOIN EMPRESA E ON E.EMP_ID = U.EMP_ID
       WHERE U.USER_FIREBASE_UID = $1
       LIMIT 1`,
      [userId]
    )
    if (!rows.length) {
      reply.code(404)
      return { success: false, message: 'Usuário não vinculado a uma empresa' }
    }
    return rows[0]
  } catch {
    reply.code(503)
    return { success: false, message: 'Não foi possível consultar o usuário' }
  }
})

app.post('/registrar-empresa', async (request, reply) => {
  const { userId, email, empNome, empCnpjCpf, empTipoDocumento } = request.body || {}
  const normalizedEmail = normalizeEmail(email)
  const companyName = String(empNome || '').trim()
  const documentType = String(empTipoDocumento || '').trim().toUpperCase()
  const companyDocument = normalizeDocument(empCnpjCpf, documentType)

  if (!userId || userId.length > 128 ||
      !normalizedEmail || normalizedEmail.length > 254 ||
      normalizedEmail === INITIAL_ADMIN_EMAIL ||
      !companyName || companyName.length > 120 ||
      !companyDocument) {
    reply.code(400)
    return { success: false, message: 'Informe email, empresa e CPF/CNPJ válidos' }
  }

  let client
  try {
    client = await pool.connect()
    await client.query('BEGIN')
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`email:${normalizedEmail}`])
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [userId])

    const { rows: existingEmail } = await client.query(
      `SELECT USER_COD FROM USUARIO WHERE LOWER(USER_EMAIL) = $1 LIMIT 1`,
      [normalizedEmail]
    )
    if (existingEmail.length) {
      await client.query('ROLLBACK')
      reply.code(409)
      return { success: false, code: 'EMAIL_ALREADY_REGISTERED', message: 'Este email já está cadastrado em outra conta' }
    }

    const { rows: existingUsers } = await client.query(
      `SELECT USER_COD FROM USUARIO WHERE USER_FIREBASE_UID = $1 LIMIT 1`,
      [userId]
    )
    if (existingUsers.length) {
      await client.query('ROLLBACK')
      reply.code(409)
      return { success: false, code: 'USER_ALREADY_REGISTERED', message: 'Esta conta já está vinculada a uma empresa' }
    }

    const { rows: companyRows } = await client.query(
      `INSERT INTO EMPRESA (EMP_NOME, EMP_CNPJ_CPF, EMP_TIPO_DOCUMENTO)
       VALUES ($1, $2, $3)
       RETURNING EMP_ID, EMP_NOME, EMP_CNPJ_CPF, EMP_TIPO_DOCUMENTO`,
      [companyName, companyDocument, documentType]
    )
    const company = companyRows[0]
    const userName = normalizedEmail.split('@')[0].slice(0, 120)

    const { rows: userRows } = await client.query(
      `INSERT INTO USUARIO (EMP_ID, USER_NOME, USER_EMAIL, USER_FIREBASE_UID)
       VALUES ($1, $2, $3, $4)
       RETURNING EMP_ID, USER_COD, USER_NOME, USER_EMAIL, ADM`,
      [company.emp_id, userName || 'Responsável', normalizedEmail, userId]
    )
    const user = userRows[0]

    const { rows: functionRows } = await client.query(
      `INSERT INTO FUNCAO (EMP_ID, FUNC_DESC)
       VALUES ($1, 'Administrador')
       RETURNING FUNC_COD`,
      [company.emp_id]
    )
    await client.query(
      `INSERT INTO FUNC_USER (EMP_ID, FUNC_COD, USER_COD)
       VALUES ($1, $2, $3)`,
      [company.emp_id, functionRows[0].func_cod, user.user_cod]
    )
    await client.query('COMMIT')
    return { success: true, empresa: company, usuario: user }
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => {})
    app.log.error(error)
    reply.code(error.code === '23505' ? 409 : 503)
    return {
      success: false,
      message: error.code === '23505'
        ? 'Este email já está vinculado a uma empresa'
        : 'Não foi possível criar a empresa no banco de dados'
    }
  } finally {
    client?.release()
  }
})

app.post('/vincularadmin', async (request, reply) => {
  const userId = String(request.body?.userId || '')
  const email = normalizeEmail(request.body?.email)
  if (!userId || email !== INITIAL_ADMIN_EMAIL) {
    reply.code(400)
    return { success: false, message: 'Dados da conta administrativa inválidos' }
  }

  try {
    const { rows } = await pool.query(
      `UPDATE USUARIO
       SET USER_FIREBASE_UID = $1
       WHERE LOWER(USER_EMAIL) = $2
         AND ADM = TRUE
         AND (USER_FIREBASE_UID IS NULL OR USER_FIREBASE_UID = $1)
       RETURNING USER_COD`,
      [userId, email]
    )
    if (!rows.length) {
      const { rows: existingRows } = await pool.query(
        `SELECT USER_COD FROM USUARIO
         WHERE LOWER(USER_EMAIL) = $1 AND USER_FIREBASE_UID = $2 AND ADM = TRUE
         LIMIT 1`,
        [email, userId]
      )
      if (!existingRows.length) {
        reply.code(409)
        return { success: false, message: 'A conta administrativa já está vinculada a outra identidade' }
      }
    }
    return { success: true }
  } catch (error) {
    app.log.error(error)
    reply.code(error.code === '23505' ? 409 : 503)
    return {
      success: false,
      message: error.code === '23505'
        ? 'A identidade Firebase já está vinculada a outro usuário'
        : 'Não foi possível vincular a conta administrativa'
    }
  }
})

app.post('/atualizaremailusuario', async (request, reply) => {
  const userId = String(request.body?.userId || '')
  const email = normalizeEmail(request.body?.email)
  if (!userId || !email || email.length > 254) {
    reply.code(400)
    return { success: false, message: 'Identidade e email válidos são obrigatórios' }
  }

  let client
  try {
    client = await pool.connect()
    await client.query('BEGIN')
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`email:${email}`])

    const { rows: userRows } = await client.query(
      `SELECT USER_COD FROM USUARIO WHERE USER_FIREBASE_UID = $1 LIMIT 1`,
      [userId]
    )
    if (!userRows.length) {
      await client.query('ROLLBACK')
      reply.code(404)
      return { success: false, message: 'Usuário não vinculado a uma empresa' }
    }

    const userCod = userRows[0].user_cod
    const { rows: existingEmail } = await client.query(
      `SELECT USER_COD FROM USUARIO
       WHERE LOWER(USER_EMAIL) = $1 AND USER_COD <> $2
       LIMIT 1`,
      [email, userCod]
    )
    if (existingEmail.length) {
      await client.query('ROLLBACK')
      reply.code(409)
      return {
        success: false,
        code: 'EMAIL_ALREADY_REGISTERED',
        message: 'Este email já está cadastrado em outra conta'
      }
    }

    await client.query(
      `UPDATE USUARIO SET USER_EMAIL = $2 WHERE USER_COD = $1`,
      [userCod, email]
    )
    await client.query('COMMIT')
    return { success: true }
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => {})
    app.log.error(error)
    reply.code(error.code === '23505' ? 409 : 503)
    return {
      success: false,
      message: error.code === '23505'
        ? 'Este email já está vinculado a outro usuário'
        : 'Não foi possível atualizar o email do usuário'
    }
  } finally {
    client?.release()
  }
})

app.get('/admin/empresas', async (request, reply) => {
  const userId = String(request.query?.userId || '')
  const pesquisa = String(request.query?.q || '').trim()
  const status = String(request.query?.status || 'todas')
  const data = String(request.query?.data || '')
  if (!userId || !['todas', 'liberadas', 'bloqueadas'].includes(status) ||
      (data && !isValidAvisoDate(data))) {
    reply.code(400)
    return { success: false, message: 'Filtros administrativos inválidos' }
  }

  try {
    const { rows: admins } = await pool.query(
      `SELECT 1 FROM USUARIO WHERE USER_FIREBASE_UID = $1 AND ADM = TRUE LIMIT 1`,
      [userId]
    )
    if (!admins.length) {
      reply.code(403)
      return { success: false, message: 'Acesso restrito a administradores' }
    }

    const { rows } = await pool.query(
      `SELECT E.EMP_ID, E.EMP_NOME, E.EMP_CNPJ_CPF, E.EMP_TIPO_DOCUMENTO,
              TO_CHAR(E.DT_LIBERADO, 'YYYY-MM-DD') AS DT_LIBERADO,
              (E.DT_LIBERADO IS NOT NULL AND E.DT_LIBERADO >= CURRENT_DATE) AS LIBERADA,
              COALESCE(
                JSON_AGG(JSON_BUILD_OBJECT(
                  'user_cod', U.USER_COD,
                  'user_nome', U.USER_NOME,
                  'user_email', U.USER_EMAIL,
                  'adm', U.ADM
                ) ORDER BY U.USER_NOME) FILTER (WHERE U.USER_COD IS NOT NULL),
                '[]'::json
              ) AS USUARIOS
       FROM EMPRESA E
       LEFT JOIN USUARIO U ON U.EMP_ID = E.EMP_ID
       WHERE ($1 = '' OR E.EMP_NOME ILIKE '%' || $1 || '%'
         OR ($2 <> '' AND E.EMP_CNPJ_CPF LIKE '%' || $2 || '%')
         OR TO_CHAR(E.DT_LIBERADO, 'YYYY-MM-DD') ILIKE '%' || $1 || '%'
         OR TO_CHAR(E.DT_LIBERADO, 'DD/MM/YYYY') ILIKE '%' || $1 || '%')
         AND ($3 = '' OR TO_CHAR(E.DT_LIBERADO, 'YYYY-MM-DD') = $3)
         AND ($4 = 'todas'
           OR ($4 = 'liberadas' AND E.DT_LIBERADO IS NOT NULL AND E.DT_LIBERADO >= CURRENT_DATE)
           OR ($4 = 'bloqueadas' AND (E.DT_LIBERADO IS NULL OR E.DT_LIBERADO < CURRENT_DATE)))
       GROUP BY E.EMP_ID, E.EMP_NOME, E.EMP_CNPJ_CPF, E.EMP_TIPO_DOCUMENTO, E.DT_LIBERADO
       ORDER BY E.EMP_NOME, E.EMP_ID`,
      [pesquisa, pesquisa.replace(/\D/g, ''), data, status]
    )
    return { empresas: rows }
  } catch (error) {
    app.log.error(error)
    reply.code(503)
    return { success: false, message: 'Não foi possível consultar as empresas' }
  }
})

app.put('/admin/empresas/:empId/liberacao', async (request, reply) => {
  const userId = String(request.body?.userId || '')
  const empId = Number(request.params.empId)
  const value = request.body?.dt_liberado
  const date = value === null || value === '' ? null : String(value)
  if (!userId || !Number.isSafeInteger(empId) || empId < 1 ||
      (date !== null && !isValidAvisoDate(date))) {
    reply.code(400)
    return { success: false, message: 'Informe uma empresa e uma data válidas' }
  }

  try {
    const { rows } = await pool.query(
      `UPDATE EMPRESA E
       SET DT_LIBERADO = $3::date
       WHERE E.EMP_ID = $2
         AND EXISTS (
           SELECT 1 FROM USUARIO A
           WHERE A.USER_FIREBASE_UID = $1 AND A.ADM = TRUE
         )
       RETURNING E.EMP_ID, TO_CHAR(E.DT_LIBERADO, 'YYYY-MM-DD') AS DT_LIBERADO,
         (E.DT_LIBERADO IS NOT NULL AND E.DT_LIBERADO >= CURRENT_DATE) AS LIBERADA`,
      [userId, empId, date]
    )
    if (!rows.length) {
      reply.code(404)
      return { success: false, message: 'Empresa não encontrada ou acesso administrativo negado' }
    }
    return { success: true, empresa: rows[0] }
  } catch (error) {
    app.log.error(error)
    reply.code(503)
    return { success: false, message: 'Não foi possível atualizar a validade de acesso da empresa' }
  }
})

app.put('/admin/usuarios/:userCod/adm', async (request, reply) => {
  const userId = String(request.body?.userId || '')
  const userCod = Number(request.params.userCod)
  const isAdmin = request.body?.adm
  if (!userId || !Number.isSafeInteger(userCod) || userCod < 1 ||
      typeof isAdmin !== 'boolean') {
    reply.code(400)
    return { success: false, message: 'Informe usuário e situação administrativa válidos' }
  }

  try {
    const { rows: admins } = await pool.query(
      `SELECT 1 FROM USUARIO WHERE USER_FIREBASE_UID = $1 AND ADM = TRUE LIMIT 1`,
      [userId]
    )
    if (!admins.length) {
      reply.code(403)
      return { success: false, message: 'Acesso restrito a administradores' }
    }
    const { rows: target } = await pool.query(
      `SELECT USER_EMAIL FROM USUARIO WHERE USER_COD = $1 LIMIT 1`,
      [userCod]
    )
    if (!target.length) {
      reply.code(404)
      return { success: false, message: 'Usuário não encontrado' }
    }
    if (!isAdmin && normalizeEmail(target[0].user_email) === INITIAL_ADMIN_EMAIL) {
      reply.code(409)
      return { success: false, message: 'O administrador inicial não pode ser desativado' }
    }

    const { rows } = await pool.query(
      `UPDATE USUARIO
       SET ADM = $2
       WHERE USER_COD = $1
       RETURNING USER_COD, USER_NOME, USER_EMAIL, ADM`,
      [userCod, isAdmin]
    )
    return { success: true, usuario: rows[0] }
  } catch (error) {
    app.log.error(error)
    reply.code(503)
    return { success: false, message: 'Não foi possível atualizar o perfil administrativo' }
  }
})

app.get('/resumo-home', async (request, reply) => {
  const userId = String(request.query?.userId || '')
  if (!userId) {
    reply.code(400)
    return { success: false, message: 'Identificador do usuário não informado' }
  }

  try {
    const { rows: contextRows } = await pool.query(
      `SELECT E.EMP_NOME
       FROM USUARIO U
       JOIN EMPRESA E ON E.EMP_ID = U.EMP_ID
       WHERE U.USER_FIREBASE_UID = $1
       LIMIT 1`,
      [userId]
    )
    if (!contextRows.length) {
      reply.code(404)
      return { success: false, message: 'Usuário não vinculado a uma empresa' }
    }

    const { rows: avisos } = await pool.query(
      `SELECT ID AS AVISO_ID, TO_CHAR(DT_AVISO, 'YYYY-MM-DD') AS DT_AVISO, AVISO_TEXT
       FROM AVISOS
       WHERE EMP_ID = (SELECT EMP_ID FROM USUARIO WHERE USER_FIREBASE_UID = $1 LIMIT 1)
         AND DT_AVISO >= CURRENT_DATE
       ORDER BY DT_AVISO, ID
       LIMIT 20`,
      [userId]
    )
    const { rows: escalas } = await pool.query(
      `SELECT E.ESC_COD, TO_CHAR(E.ESC_DATA, 'YYYY-MM-DD') AS ESC_DATA,
              E.ESC_PERIODO, STRING_AGG(DISTINCT F.FUNC_DESC, ', ' ORDER BY F.FUNC_DESC) AS FUNCOES
       FROM USUARIO U
       JOIN FUNC_USER FU ON FU.EMP_ID = U.EMP_ID AND FU.USER_COD = U.USER_COD
       JOIN ESC_ITEM EI ON EI.ESC_USER_FUNC = FU.COD_USER_FUNC
       JOIN ESCALA E ON E.ESC_COD = EI.ESC_COD AND E.EMP_ID = U.EMP_ID
       JOIN FUNCAO F ON F.FUNC_COD = FU.FUNC_COD AND F.EMP_ID = U.EMP_ID
       WHERE U.USER_FIREBASE_UID = $1 AND E.ESC_DATA >= CURRENT_DATE
       GROUP BY E.ESC_COD, E.ESC_DATA, E.ESC_PERIODO
       ORDER BY E.ESC_DATA, E.ESC_PERIODO, E.ESC_COD
       LIMIT 20`,
      [userId]
    )
    return { empresa: contextRows[0], avisos, escalas }
  } catch (error) {
    app.log.error(error)
    reply.code(503)
    return { success: false, message: 'Não foi possível carregar as informações da Home' }
  }
})

app.get('/consultafuncoes', async (request, reply) => {
  const userId = String(request.query.userId || '')
  const pesquisa = String(request.query.q || '').trim()
  if (!userId) {
    reply.code(400)
    return { success: false, message: 'Identificador do usuário não informado' }
  }

  try {
    const { rows } = await pool.query(
      `SELECT FUNC_COD, FUNC_DESC
       FROM FUNCAO
       WHERE EMP_ID = (
         SELECT EMP_ID FROM USUARIO WHERE USER_FIREBASE_UID = $1 LIMIT 1
       )
         AND ($2 = '' OR FUNC_COD::text ILIKE '%' || $2 || '%' OR FUNC_DESC ILIKE '%' || $2 || '%')
       ORDER BY FUNC_DESC
       LIMIT 100`,
      [userId, pesquisa]
    )
    return { funcoes: rows }
  } catch {
    reply.code(503)
    return { success: false, message: 'Não foi possível consultar as funções' }
  }
})

app.get('/consultatemplates', async (request, reply) => {
  const userId = String(request.query.userId || '')
  if (!userId) {
    reply.code(400)
    return { success: false, message: 'Identificador do usuário não informado' }
  }

  try {
    const { rows } = await pool.query(
      `SELECT T.TEM_COD, T.TEM_DESC, T.FUNC_COD, F.FUNC_DESC
       FROM TEMPLATE T
       JOIN FUNCAO F ON F.FUNC_COD = T.FUNC_COD AND F.EMP_ID = T.EMP_ID
       WHERE T.EMP_ID = (
         SELECT EMP_ID FROM USUARIO WHERE USER_FIREBASE_UID = $1 LIMIT 1
       )
       ORDER BY T.TEM_COD, F.FUNC_DESC, T.ID`,
      [userId]
    )

    const templates = new Map()
    for (const row of rows) {
      const key = String(row.tem_cod)
      if (!templates.has(key)) {
        templates.set(key, {
          tem_cod: row.tem_cod,
          tem_desc: row.tem_desc,
          funcoes: []
        })
      }
      templates.get(key).funcoes.push({
        func_cod: row.func_cod,
        func_desc: row.func_desc
      })
    }

    return { success: true, templates: [...templates.values()] }
  } catch (error) {
    console.error('Erro ao consultar modelos de escala:', error)
    reply.code(503)
    return { success: false, message: 'Não foi possível consultar os modelos de escala' }
  }
})

app.get('/consultatemplates/:temCod', async (request, reply) => {
  const userId = String(request.query.userId || '')
  const temCod = Number(request.params.temCod)
  if (!userId || !Number.isSafeInteger(temCod) || temCod < 1) {
    reply.code(400)
    return { success: false, message: 'Identificador do usuário e código do modelo são obrigatórios' }
  }

  try {
    const { rows } = await pool.query(
      `SELECT T.TEM_COD, T.TEM_DESC, T.FUNC_COD, F.FUNC_DESC
       FROM TEMPLATE T
       JOIN FUNCAO F ON F.FUNC_COD = T.FUNC_COD AND F.EMP_ID = T.EMP_ID
       JOIN USUARIO U ON U.EMP_ID = T.EMP_ID AND U.USER_FIREBASE_UID = $1
       WHERE T.TEM_COD = $2
       ORDER BY T.ID`,
      [userId, temCod]
    )
    if (!rows.length) {
      reply.code(404)
      return { success: false, message: 'Modelo não encontrado nesta empresa' }
    }

    return {
      success: true,
      template: {
        tem_cod: rows[0].tem_cod,
        tem_desc: rows[0].tem_desc,
        funcoes: rows.map((row) => ({
          func_cod: row.func_cod,
          func_desc: row.func_desc
        }))
      }
    }
  } catch (error) {
    console.error('Erro ao consultar modelo de escala:', error)
    reply.code(503)
    return { success: false, message: 'Não foi possível consultar o modelo de escala' }
  }
})

async function persistirTemplate(userId, temCod, temDesc, funcCodigos, reply) {
  let client
  try {
    client = await pool.connect()
    await client.query('BEGIN')

    const { rows: empresas } = await client.query(
      `SELECT EMP_ID
       FROM USUARIO
       WHERE USER_FIREBASE_UID = $1
       LIMIT 1`,
      [userId]
    )
    if (!empresas.length) {
      await client.query('ROLLBACK')
      reply.code(404)
      return { success: false, message: 'Usuário não vinculado a uma empresa' }
    }

    const empId = empresas[0].emp_id
    await client.query(
      'SELECT pg_advisory_xact_lock($1, hashtext($2))',
      [empId, 'template']
    )

    if (temCod !== null) {
      const { rows: existentes } = await client.query(
        `SELECT 1 FROM TEMPLATE
         WHERE EMP_ID = $1 AND TEM_COD = $2
         LIMIT 1`,
        [empId, temCod]
      )
      if (!existentes.length) {
        await client.query('ROLLBACK')
        reply.code(404)
        return { success: false, message: 'Modelo não encontrado nesta empresa' }
      }
    }

    const codigosUnicos = [...new Set(funcCodigos)]
    const { rows: funcoesValidas } = await client.query(
      `SELECT FUNC_COD
       FROM FUNCAO
       WHERE EMP_ID = $1 AND FUNC_COD = ANY($2::int[])`,
      [empId, codigosUnicos]
    )
    if (funcoesValidas.length !== codigosUnicos.length) {
      await client.query('ROLLBACK')
      reply.code(400)
      return { success: false, message: 'Uma ou mais funções não pertencem a esta empresa' }
    }

    let codigoTemplate = temCod
    if (codigoTemplate === null) {
      const { rows } = await client.query(
        `SELECT COALESCE(MAX(TEM_COD), 0)::bigint + 1 AS TEM_COD
         FROM TEMPLATE
         WHERE EMP_ID = $1`,
        [empId]
      )
      codigoTemplate = Number(rows[0].tem_cod)
      if (!Number.isSafeInteger(codigoTemplate) || codigoTemplate < 1 ||
          codigoTemplate > 2147483647) {
        await client.query('ROLLBACK')
        reply.code(409)
        return { success: false, message: 'Não foi possível gerar outro código de modelo' }
      }
    } else {
      await client.query(
        'DELETE FROM TEMPLATE WHERE EMP_ID = $1 AND TEM_COD = $2',
        [empId, codigoTemplate]
      )
    }

    await client.query(
      `INSERT INTO TEMPLATE (TEM_COD, TEM_DESC, FUNC_COD, EMP_ID)
       SELECT $1, $2, codigo.FUNC_COD, $4
       FROM UNNEST($3::int[]) AS codigo(FUNC_COD)`,
      [codigoTemplate, temDesc, funcCodigos, empId]
    )

    const { rows } = await client.query(
      `SELECT T.TEM_COD, T.TEM_DESC, T.FUNC_COD, F.FUNC_DESC
       FROM TEMPLATE T
       JOIN FUNCAO F ON F.FUNC_COD = T.FUNC_COD AND F.EMP_ID = T.EMP_ID
       WHERE T.EMP_ID = $1 AND T.TEM_COD = $2
       ORDER BY T.ID`,
      [empId, codigoTemplate]
    )

    await client.query('COMMIT')
    return {
      success: true,
      template: {
        tem_cod: rows[0].tem_cod,
        tem_desc: rows[0].tem_desc,
        funcoes: rows.map((row) => ({
          func_cod: row.func_cod,
          func_desc: row.func_desc
        }))
      }
    }
  } catch (error) {
    if (client) {
      await client.query('ROLLBACK').catch((rollbackError) => {
        console.error('Erro ao reverter gravação do modelo:', rollbackError)
      })
    }
    console.error('Erro ao salvar modelo de escala:', error)
    reply.code(503)
    return { success: false, message: 'Não foi possível salvar o modelo de escala' }
  } finally {
    client?.release()
  }
}

app.post('/cadastrartemplate', async (request, reply) => {
  const userId = String(request.body?.userId || '')
  const temDesc = String(request.body?.tem_desc || '').trim()
  const { funcoes } = request.body || {}
  if (!userId || !temDesc || temDesc.length > 120 ||
      !Array.isArray(funcoes) || funcoes.length < 1 ||
      funcoes.length > 30 ||
      funcoes.some((funcCod) => !Number.isSafeInteger(funcCod) || funcCod < 1)) {
    reply.code(400)
    return { success: false, message: 'Informe descrição e de 1 a 30 funções válidas para o modelo' }
  }

  const resultado = await persistirTemplate(userId, null, temDesc, funcoes, reply)
  if (resultado.success) reply.code(201)
  return resultado
})

app.put('/atualizatemplate/:temCod', async (request, reply) => {
  const userId = String(request.body?.userId || '')
  const temCod = Number(request.params.temCod)
  const temDesc = String(request.body?.tem_desc || '').trim()
  const { funcoes } = request.body || {}
  if (!userId || !Number.isSafeInteger(temCod) || temCod < 1 ||
      !temDesc || temDesc.length > 120 ||
      !Array.isArray(funcoes) || funcoes.length < 1 ||
      funcoes.length > 30 ||
      funcoes.some((funcCod) => !Number.isSafeInteger(funcCod) || funcCod < 1)) {
    reply.code(400)
    return { success: false, message: 'Informe usuário, código, descrição e de 1 a 30 funções válidas para o modelo' }
  }

  return persistirTemplate(userId, temCod, temDesc, funcoes, reply)
})

app.get('/consultafuncoes/:funcCod', async (request, reply) => {
  const userId = String(request.query.userId || '')
  const funcCod = Number(request.params.funcCod)
  if (!userId || !Number.isInteger(funcCod) || funcCod < 1) {
    reply.code(400)
    return { success: false, message: 'Identificador do usuário e código da função são obrigatórios' }
  }

  try {
    const { rows } = await pool.query(
      `SELECT F.FUNC_COD, F.FUNC_DESC
       FROM FUNCAO F
       JOIN USUARIO U ON U.EMP_ID = F.EMP_ID AND U.USER_FIREBASE_UID = $1
       WHERE F.FUNC_COD = $2
       LIMIT 1`,
      [userId, funcCod]
    )
    if (!rows.length) {
      reply.code(404)
      return { success: false, message: 'Função não encontrada nesta empresa' }
    }
    return { funcao: rows[0] }
  } catch {
    reply.code(503)
    return { success: false, message: 'Não foi possível consultar a função' }
  }
})

app.post('/cadastrarfuncao', async (request, reply) => {
  const userId = String(request.body?.userId || '')
  const funcDesc = String(request.body?.func_desc || '').trim()
  if (!userId || !funcDesc || funcDesc.length > 200) {
    reply.code(400)
    return { success: false, message: 'Identificador do usuário e descrição são obrigatórios' }
  }

  try {
    const { rows } = await pool.query(
      `INSERT INTO FUNCAO (EMP_ID, FUNC_DESC)
       SELECT EMP_ID, $2
       FROM USUARIO
       WHERE USER_FIREBASE_UID = $1
       LIMIT 1
       RETURNING FUNC_COD, FUNC_DESC`,
      [userId, funcDesc]
    )
    if (!rows.length) {
      reply.code(404)
      return { success: false, message: 'Usuário não vinculado a uma empresa' }
    }
    return { success: true, funcao: rows[0] }
  } catch {
    reply.code(503)
    return { success: false, message: 'Não foi possível cadastrar a função' }
  }
})

app.put('/atualizarfuncao/:funcCod', async (request, reply) => {
  const userId = String(request.body?.userId || '')
  const funcCod = Number(request.params.funcCod)
  const funcDesc = String(request.body?.func_desc || '').trim()
  if (!userId || !Number.isInteger(funcCod) || funcCod < 1 || !funcDesc || funcDesc.length > 200) {
    reply.code(400)
    return { success: false, message: 'Identificador do usuário, código e descrição são obrigatórios' }
  }

  try {
    const { rows } = await pool.query(
      `UPDATE FUNCAO F
       SET FUNC_DESC = $3
       FROM USUARIO U
       WHERE U.USER_FIREBASE_UID = $1
         AND U.EMP_ID = F.EMP_ID
         AND F.FUNC_COD = $2
       RETURNING F.FUNC_COD, F.FUNC_DESC`,
      [userId, funcCod, funcDesc]
    )
    if (!rows.length) {
      reply.code(404)
      return { success: false, message: 'Função não encontrada nesta empresa' }
    }
    return { success: true, funcao: rows[0] }
  } catch {
    reply.code(503)
    return { success: false, message: 'Não foi possível atualizar a função' }
  }
})

app.get('/avisos', async (request, reply) => {
  const userId = String(request.query?.userId || '')
  const pesquisa = String(request.query?.q || '').trim()
  if (!userId) {
    reply.code(400)
    return { success: false, message: 'Identificador do usuário não informado' }
  }

  try {
    const { rows } = await pool.query(
      `SELECT
         A.ID AS AVISO_ID,
         TO_CHAR(A.DT_AVISO, 'YYYY-MM-DD') AS DT_AVISO,
         A.AVISO_TEXT
       FROM AVISOS A
       INNER JOIN USUARIO U
         ON U.EMP_ID = A.EMP_ID
         AND U.USER_FIREBASE_UID = $1
       WHERE (
         $2 = ''
         OR A.ID::text ILIKE '%' || $2 || '%'
         OR A.AVISO_TEXT ILIKE '%' || $2 || '%'
         OR TO_CHAR(A.DT_AVISO, 'YYYY-MM-DD') ILIKE '%' || $2 || '%'
       )
       ORDER BY A.DT_AVISO DESC, A.ID DESC
       LIMIT 100`,
      [userId, pesquisa]
    )
    return { avisos: rows }
  } catch {
    reply.code(503)
    return { success: false, message: 'Não foi possível consultar os avisos' }
  }
})

app.get('/avisos/:avisoId', async (request, reply) => {
  const userId = String(request.query?.userId || '')
  const avisoId = Number(request.params.avisoId)
  if (!userId || !Number.isSafeInteger(avisoId) || avisoId < 1) {
    reply.code(400)
    return { success: false, message: 'Identificador do usuário e código do aviso são obrigatórios' }
  }

  try {
    const { rows } = await pool.query(
      `SELECT
         A.ID AS AVISO_ID,
         TO_CHAR(A.DT_AVISO, 'YYYY-MM-DD') AS DT_AVISO,
         A.AVISO_TEXT
       FROM AVISOS A
       INNER JOIN USUARIO U
         ON U.EMP_ID = A.EMP_ID
         AND U.USER_FIREBASE_UID = $1
       WHERE A.ID = $2
       LIMIT 1`,
      [userId, avisoId]
    )
    if (!rows.length) {
      reply.code(404)
      return { success: false, message: 'Aviso não encontrado nesta empresa' }
    }
    return { aviso: rows[0] }
  } catch {
    reply.code(503)
    return { success: false, message: 'Não foi possível consultar o aviso' }
  }
})

app.post('/avisos', async (request, reply) => {
  const userId = String(request.body?.userId || '')
  const avisoText = String(request.body?.aviso_text || '').trim()
  const dtAviso = String(request.body?.dt_aviso || '').trim()
  if (!userId || !avisoText || avisoText.length > 200 || !isValidAvisoDate(dtAviso)) {
    reply.code(400)
    return { success: false, message: 'Informe uma data e uma descrição válida para o aviso' }
  }

  try {
    const { rows } = await pool.query(
      `INSERT INTO AVISOS (EMP_ID, AVISO_TEXT, DT_AVISO)
       SELECT U.EMP_ID, $2, $3::date
       FROM USUARIO U
       WHERE U.USER_FIREBASE_UID = $1
       RETURNING
         ID AS AVISO_ID,
         TO_CHAR(DT_AVISO, 'YYYY-MM-DD') AS DT_AVISO,
         AVISO_TEXT`,
      [userId, avisoText, dtAviso]
    )
    if (!rows.length) {
      reply.code(404)
      return { success: false, message: 'Usuário não vinculado a uma empresa' }
    }
    return { success: true, aviso: rows[0] }
  } catch {
    reply.code(503)
    return { success: false, message: 'Não foi possível cadastrar o aviso' }
  }
})

app.put('/avisos/:avisoId', async (request, reply) => {
  const userId = String(request.body?.userId || '')
  const avisoId = Number(request.params.avisoId)
  const avisoText = String(request.body?.aviso_text || '').trim()
  const dtAviso = String(request.body?.dt_aviso || '').trim()
  if (!userId || !Number.isSafeInteger(avisoId) || avisoId < 1 ||
    !avisoText || avisoText.length > 200 || !isValidAvisoDate(dtAviso)) {
    reply.code(400)
    return { success: false, message: 'Informe código, data e descrição válidos para o aviso' }
  }

  try {
    const { rows } = await pool.query(
      `UPDATE AVISOS A
       SET AVISO_TEXT = $3, DT_AVISO = $4::date
       FROM USUARIO U
       WHERE U.USER_FIREBASE_UID = $1
         AND U.EMP_ID = A.EMP_ID
         AND A.ID = $2
       RETURNING
         A.ID AS AVISO_ID,
         TO_CHAR(A.DT_AVISO, 'YYYY-MM-DD') AS DT_AVISO,
         A.AVISO_TEXT`,
      [userId, avisoId, avisoText, dtAviso]
    )
    if (!rows.length) {
      reply.code(404)
      return { success: false, message: 'Aviso não encontrado nesta empresa' }
    }
    return { success: true, aviso: rows[0] }
  } catch {
    reply.code(503)
    return { success: false, message: 'Não foi possível atualizar o aviso' }
  }
})

app.post('/cadastrarusuario', async (request, reply) => {
  const { userId, firebaseUid, userNome, ativo = 'S', funcCod } = request.body || {}
  const userEmail = normalizeEmail(request.body?.userEmail)
  const normalizedUserName = String(userNome || '').trim()
  const functionCode = Number(funcCod)
  if (!userId || !firebaseUid || firebaseUid.length > 128 ||
      !userEmail || userEmail.length > 254 || userEmail === INITIAL_ADMIN_EMAIL ||
      !normalizedUserName || normalizedUserName.length > 120 ||
      !['S', 'N'].includes(ativo) ||
      !Number.isInteger(functionCode) || functionCode < 1) {
    reply.code(400)
    return { success: false, message: 'Dados obrigatórios do usuário não informados' }
  }

  let client
  try {
    client = await pool.connect()
    await client.query('BEGIN')
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`email:${userEmail}`])
    const { rows: existingEmail } = await client.query(
      `SELECT USER_COD FROM USUARIO WHERE LOWER(USER_EMAIL) = $1 LIMIT 1`,
      [userEmail]
    )
    if (existingEmail.length) {
      await client.query('ROLLBACK')
      reply.code(409)
      return {
        success: false,
        code: 'EMAIL_ALREADY_REGISTERED',
        message: 'Este email já está cadastrado em outra conta'
      }
    }

    const { rows: ownerRows } = await client.query(
      `SELECT EMP_ID FROM USUARIO WHERE USER_FIREBASE_UID = $1 LIMIT 1`,
      [userId]
    )
    if (!ownerRows.length) {
      await client.query('ROLLBACK')
      reply.code(404)
      return { success: false, message: 'Usuário solicitante não vinculado a uma empresa' }
    }

    const empId = ownerRows[0].emp_id
    const { rows: functionRows } = await client.query(
      `SELECT FUNC_COD FROM FUNCAO WHERE FUNC_COD = $1 AND EMP_ID = $2 LIMIT 1`,
      [functionCode, empId]
    )
    if (!functionRows.length) {
      await client.query('ROLLBACK')
      reply.code(400)
      return { success: false, message: 'A função selecionada não pertence à empresa do usuário' }
    }

    const { rows: userRows } = await client.query(
      `INSERT INTO USUARIO (EMP_ID, USER_NOME, USER_EMAIL, USER_FIREBASE_UID, ATIVO)
       VALUES ($1, $2, $3, $4, $5)
        RETURNING EMP_ID, USER_COD, USER_NOME, USER_EMAIL, ADM, ATIVO`,
      [empId, normalizedUserName, userEmail, firebaseUid, ativo]
    )
    const createdUser = userRows[0]

    await client.query(
      `INSERT INTO FUNC_USER (EMP_ID, FUNC_COD, USER_COD)
       VALUES ($1, $2, $3)`,
      [empId, functionCode, createdUser.user_cod]
    )
    await client.query('COMMIT')
    return { usuario: createdUser }
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => { })
    app.log.error(error)
    if (error.code === '23505') {
      reply.code(409)
      return {
        success: false,
        code: 'USER_ALREADY_REGISTERED',
        message: 'Este email ou esta conta já está cadastrado em outro usuário'
      }
    }
    reply.code(503)
    return { success: false, message: 'Não foi possível gravar o usuário no banco de dados' }
  } finally {
    client?.release()
  }
})


app.get('/consultausuario', async (request, reply) => {
  const { userId } = request.query;
  const pesquisa = String(request.query.q || '').trim();

  if (!userId) {
    reply.code(400);
    return { success: false, message: 'Identificador do usuário não informado' };
  }

  try {
    const { rows } = await pool.query(
      `WITH usuario_autenticado AS (
         SELECT EMP_ID
         FROM USUARIO
         WHERE USER_FIREBASE_UID = $1
         LIMIT 1
       )
      SELECT USER_COD, USER_NOME, ATIVO
       FROM USUARIO
       WHERE EMP_ID = (SELECT EMP_ID FROM usuario_autenticado)
         AND ($2 = '' OR USER_COD::text ILIKE '%' || $2 || '%' OR USER_NOME ILIKE '%' || $2 || '%')
       ORDER BY USER_NOME
       LIMIT 100`,
      [userId, pesquisa]
    );

    return { usuarios: rows };
  } catch (error) {
    app.log.error(error);
    reply.code(503);
    return { success: false, message: 'Não foi possível consultar os usuários' };
  }
});

app.get('/consultausuario/:userCod', async (request, reply) => {
  const userId = String(request.query.userId || '')
  const userCod = Number(request.params.userCod)
  if (!userId || !Number.isInteger(userCod) || userCod < 1) {
    reply.code(400)
    return { success: false, message: 'Identificador e código do usuário são obrigatórios' }
  }

  try {
    const { rows } = await pool.query(
      `SELECT U.USER_COD, U.USER_NOME, U.USER_EMAIL, U.ATIVO, FU.FUNC_COD, F.FUNC_DESC
       FROM USUARIO U
       JOIN USUARIO AUT ON AUT.USER_FIREBASE_UID = $1
         AND AUT.EMP_ID = U.EMP_ID
       LEFT JOIN FUNC_USER FU ON FU.USER_COD = U.USER_COD AND FU.EMP_ID = U.EMP_ID
       LEFT JOIN FUNCAO F ON F.FUNC_COD = FU.FUNC_COD AND F.EMP_ID = FU.EMP_ID
       WHERE U.USER_COD = $2
       ORDER BY FU.COD_USER_FUNC
       LIMIT 1`,
      [userId, userCod]
    )
    if (!rows.length) {
      reply.code(404)
      return { success: false, message: 'Colaborador não encontrado nesta empresa' }
    }
    const { rows: unavailableRows } = await pool.query(
      `SELECT DISTINCT I.DT_INDISPO
       FROM INDISPO_USER I
       JOIN USUARIO AUT ON AUT.EMP_ID = I.EMP_ID AND AUT.USER_FIREBASE_UID = $1
       WHERE I.USER_COD = $2
       ORDER BY I.DT_INDISPO`,
      [userId, userCod]
    )
    return {
      usuario: rows[0],
      indisponibilidades: unavailableRows.map((item) => item.dt_indispo.toISOString().slice(0, 10))
    }
  } catch {
    reply.code(503)
    return { success: false, message: 'Não foi possível consultar o colaborador' }
  }
})

app.put('/atualizarusuario/:userCod', async (request, reply) => {
  const { userId, userNome, ativo, funcCod } = request.body || {}
  const unavailableDates = request.body?.indisponibilidades
  const normalizedName = String(userNome || '').trim()
  const userCod = Number(request.params.userCod)
  const functionCode = Number(funcCod)
  if (!userId || !Number.isInteger(userCod) || userCod < 1 || !normalizedName || normalizedName.length > 120 ||
      (ativo !== undefined && !['S', 'N'].includes(ativo)) ||
      !Number.isInteger(functionCode) || functionCode < 1) {
    reply.code(400)
    return { success: false, message: 'Informe nome e função válidos' }
  }
  if (unavailableDates !== undefined && (!Array.isArray(unavailableDates) || unavailableDates.length > 1000 || unavailableDates.some((date) => {
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return true
    const parsedDate = new Date(`${date}T00:00:00.000Z`)
    return Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== date
  }))) {
    reply.code(400)
    return { success: false, message: 'A lista de datas indisponíveis é inválida' }
  }

  let client
  try {
    client = await pool.connect()
    await client.query('BEGIN')
    const { rows: ownerRows } = await client.query(
      `SELECT EMP_ID FROM USUARIO WHERE USER_FIREBASE_UID = $1 LIMIT 1`,
      [userId]
    )
    if (!ownerRows.length) {
      await client.query('ROLLBACK')
      reply.code(404)
      return { success: false, message: 'Usuário solicitante não vinculado a uma empresa' }
    }

    const empId = ownerRows[0].emp_id
    const { rows: targetRows } = await client.query(
      `SELECT USER_COD, USER_EMAIL FROM USUARIO WHERE EMP_ID = $1 AND USER_COD = $2 FOR UPDATE`,
      [empId, userCod]
    )
    if (!targetRows.length) {
      await client.query('ROLLBACK')
      reply.code(404)
      return { success: false, message: 'Colaborador não encontrado nesta empresa' }
    }
    if (normalizeEmail(targetRows[0].user_email) === INITIAL_ADMIN_EMAIL && ativo === 'N') {
      await client.query('ROLLBACK')
      reply.code(400)
      return { success: false, message: 'A conta administrativa inicial não pode ser desativada' }
    }

    const { rows: functionRows } = await client.query(
      `SELECT FUNC_COD FROM FUNCAO WHERE EMP_ID = $1 AND FUNC_COD = $2 LIMIT 1`,
      [empId, functionCode]
    )
    if (!functionRows.length) {
      await client.query('ROLLBACK')
      reply.code(400)
      return { success: false, message: 'A função selecionada não pertence a esta empresa' }
    }

    const { rows: userRows } = await client.query(
      `UPDATE USUARIO
       SET USER_NOME = $3, ATIVO = COALESCE($4, ATIVO)
       WHERE EMP_ID = $1 AND USER_COD = $2
       RETURNING USER_COD, USER_NOME, ATIVO`,
      [empId, userCod, normalizedName, ativo ?? null]
    )
    const { rows: assignments } = await client.query(
      `SELECT ID, FUNC_COD FROM FUNC_USER
       WHERE EMP_ID = $1 AND USER_COD = $2
       ORDER BY COD_USER_FUNC`,
      [empId, userCod]
    )

    if (!assignments.some((assignment) => assignment.func_cod === functionCode)) {
      if (assignments.length) {
        await client.query(
          `UPDATE FUNC_USER SET FUNC_COD = $3 WHERE EMP_ID = $1 AND USER_COD = $2 AND ID = $4`,
          [empId, userCod, functionCode, assignments[0].id]
        )
      } else {
        await client.query(
          `INSERT INTO FUNC_USER (EMP_ID, FUNC_COD, USER_COD) VALUES ($1, $2, $3)`,
          [empId, functionCode, userCod]
        )
      }
    }

    if (unavailableDates !== undefined) {
      const uniqueDates = [...new Set(unavailableDates)]
      await client.query(
        `DELETE FROM INDISPO_USER
         WHERE EMP_ID = $1 AND USER_COD = $2
           AND NOT (DT_INDISPO = ANY($3::date[]))`,
        [empId, userCod, uniqueDates]
      )
      if (uniqueDates.length) {
        await client.query(
          `INSERT INTO INDISPO_USER (EMP_ID, USER_COD, DT_INDISPO)
           SELECT $1, $2, selected_dates.DT_INDISPO
           FROM unnest($3::date[]) AS selected_dates(DT_INDISPO)
           WHERE NOT EXISTS (
             SELECT 1 FROM INDISPO_USER I
             WHERE I.EMP_ID = $1 AND I.USER_COD = $2
               AND I.DT_INDISPO = selected_dates.DT_INDISPO
           )`,
          [empId, userCod, uniqueDates]
        )
      }
    }

    await client.query('COMMIT')
    return { success: true, usuario: userRows[0] }
  } catch {
    if (client) await client.query('ROLLBACK').catch(() => { })
    reply.code(503)
    return { success: false, message: 'Não foi possível atualizar o colaborador' }
  } finally {
    client?.release()
  }
})

// Consulta colaboradores disponíveis por função e data
app.get('/consultarusuariosdisponiveis', async (request, reply) => {
  try {
    const { userId, funcCod, data } = request.query || {};

    const codigoFuncao = Number(funcCod);
    const dataTexto = String(data || '');

    const dataValida =
      /^\d{4}-\d{2}-\d{2}$/.test(dataTexto) &&
      !Number.isNaN(Date.parse(`${dataTexto}T00:00:00Z`)) &&
      new Date(`${dataTexto}T00:00:00Z`)
        .toISOString()
        .slice(0, 10) === dataTexto;

    if (
      !userId ||
      !Number.isInteger(codigoFuncao) ||
      codigoFuncao < 1 ||
      !dataValida
    ) {
      reply.code(400);
      return {
        success: false,
        message: 'Informe usuário, função e data válidos.'
      };
    }

    const resultado = await pool.query(
      `
      SELECT
        U.USER_COD,
        U.USER_NOME,
        FU.FUNC_COD,
        FU.COD_USER_FUNC
      FROM USUARIO U
      INNER JOIN FUNC_USER FU
        ON FU.USER_COD = U.USER_COD
        AND FU.EMP_ID = U.EMP_ID
      WHERE U.EMP_ID = (
        SELECT EMP_ID
        FROM USUARIO
        WHERE USER_FIREBASE_UID = $1
        LIMIT 1
      )
      AND FU.FUNC_COD = $2
      AND U.ATIVO = 'S'
      AND NOT EXISTS (
        SELECT 1
        FROM INDISPO_USER I
        WHERE I.EMP_ID = U.EMP_ID
          AND I.USER_COD = U.USER_COD
          AND I.DT_INDISPO = $3::date
      )
      ORDER BY U.USER_NOME
      `,
      [userId, codigoFuncao, dataTexto]
    );

    return {
      success: true,
      usuarios: resultado.rows
    };

  } catch {

    reply.code(503);
    return {
      success: false,
      message: 'Erro ao consultar colaboradores disponíveis.'
    };
  }
});


app.get('/consultarconflitosescala', async (request, reply) => {
  try {
    const { userId, data, periodo } = request.query || {}

    const dataTexto = String(data || '')
    const dataObj = new Date(`${dataTexto}T00:00:00Z`)

    const dataValida =
      /^\d{4}-\d{2}-\d{2}$/.test(dataTexto) &&
      !Number.isNaN(dataObj.getTime()) &&
      dataObj.toISOString().slice(0, 10) === dataTexto

    if (!userId || !dataValida || !['M', 'T', 'N'].includes(periodo)) {
      reply.code(400)
      return {
        success: false,
        message: 'Informe usuário, data e período válidos.'
      }
    }

    const resultado = await pool.query(
      `
      SELECT DISTINCT FU.USER_COD
      FROM ESCALA E
      INNER JOIN ESC_ITEM EI
        ON EI.ESC_COD = E.ESC_COD
      INNER JOIN FUNC_USER FU
        ON FU.COD_USER_FUNC = EI.ESC_USER_FUNC
        AND FU.EMP_ID = E.EMP_ID
      WHERE E.EMP_ID = (
        SELECT EMP_ID
        FROM USUARIO
        WHERE USER_FIREBASE_UID = $1
        LIMIT 1
      )
      AND E.ESC_DATA = $2::date
      AND E.ESC_PERIODO = $3
      `,
      [userId, dataTexto, periodo]
    )

    return {
      success: true,
      usuariosOcupados: resultado.rows.map(
        usuario => Number(usuario.user_cod)
      )
    }

  } catch {

    reply.code(503)
    return {
      success: false,
      message: 'Não foi possível consultar conflitos de escala.'
    }
  }
})

app.post('/inseriescalas', async (request, reply) => {
  const { userId, data, periodo, itens } = request.body || {}

  const dataTexto = String(data || '')
  const dataConvertida = new Date(`${dataTexto}T00:00:00Z`)

  const dataValida =
    /^\d{4}-\d{2}-\d{2}$/.test(dataTexto) &&
    !Number.isNaN(dataConvertida.getTime()) &&
    dataConvertida.toISOString().slice(0, 10) === dataTexto

  if (
    !userId ||
    !dataValida ||
    !['M', 'T', 'N'].includes(periodo) ||
    !Array.isArray(itens) ||
    itens.length < 1 ||
    itens.length > 30 ||
    itens.some((item) =>
      !Number.isSafeInteger(item.cod_user_func) ||
      item.cod_user_func < 1
    )
  ) {
    reply.code(400)
    return {
      success: false,
      message: 'Informe data, período e colaboradores válidos (máximo 30).'
    }
  }

  const codigos = itens.map((item) => item.cod_user_func)

  if (new Set(codigos).size !== codigos.length) {
    reply.code(400)
    return {
      success: false,
      message: 'Existem vínculos de colaboradores repetidos.'
    }
  }

  let client

  try {
    client = await pool.connect()
    await client.query('BEGIN')

    const { rows: empresas } = await client.query(
      `SELECT EMP_ID
       FROM USUARIO
       WHERE USER_FIREBASE_UID = $1
       LIMIT 1`,
      [userId]
    )

    if (!empresas.length) {
      await client.query('ROLLBACK')
      reply.code(404)
      return {
        success: false,
        message: 'Usuário não vinculado a uma empresa.'
      }
    }

    const empId = empresas[0].emp_id

    // Evita gravações concorrentes conflitantes na mesma empresa e data.
    await client.query(
      `SELECT pg_advisory_xact_lock($1, hashtext($2))`,
      [empId, dataTexto]
    )

    const { rows: colaboradores } = await client.query(
      `SELECT
         FU.COD_USER_FUNC,
         FU.USER_COD
       FROM FUNC_USER FU
       INNER JOIN USUARIO U
         ON U.EMP_ID = FU.EMP_ID
         AND U.USER_COD = FU.USER_COD
       WHERE FU.EMP_ID = $1
         AND FU.COD_USER_FUNC = ANY($2::integer[])
         AND NOT EXISTS (
           SELECT 1
           FROM INDISPO_USER I
           WHERE I.EMP_ID = FU.EMP_ID
             AND I.USER_COD = FU.USER_COD
             AND I.DT_INDISPO = $3::date
         )`,
      [empId, codigos, dataTexto]
    )

    if (colaboradores.length !== codigos.length) {
      await client.query('ROLLBACK')
      reply.code(400)
      return {
        success: false,
        message: 'Um ou mais colaboradores não pertencem à empresa ou estão indisponíveis.'
      }
    }

    const usuarios = colaboradores.map((item) => item.user_cod)

    if (new Set(usuarios).size !== usuarios.length) {
      await client.query('ROLLBACK')
      reply.code(400)
      return {
        success: false,
        message: 'Um colaborador foi selecionado mais de uma vez.'
      }
    }

    const { rows: conflitos } = await client.query(
      `SELECT DISTINCT FU.USER_COD
       FROM ESCALA E
       INNER JOIN ESC_ITEM EI ON EI.ESC_COD = E.ESC_COD
       INNER JOIN FUNC_USER FU
         ON FU.COD_USER_FUNC = EI.ESC_USER_FUNC
       WHERE E.EMP_ID = $1
         AND E.ESC_DATA = $2::date
         AND E.ESC_PERIODO = $3
         AND FU.USER_COD = ANY($4::integer[])
         AND FU.EMP_ID = E.EMP_ID`,
      [empId, dataTexto, periodo, usuarios]
    )

    if (conflitos.length) {
      await client.query('ROLLBACK')
      reply.code(409)
      return {
        success: false,
        message: 'Um ou mais colaboradores já estão escalados nesta data e período.'
      }
    }

    const { rows: escalas } = await client.query(
      `INSERT INTO ESCALA (EMP_ID, ESC_DATA, ESC_PERIODO)
       VALUES ($1, $2::date, $3)
       RETURNING ESC_COD, ESC_DATA, ESC_PERIODO`,
      [empId, dataTexto, periodo]
    )

    const escala = escalas[0]

    for (const codUserFunc of codigos) {
      await client.query(
        `INSERT INTO ESC_ITEM (ESC_COD, ESC_USER_FUNC)
         VALUES ($1, $2)`,
        [escala.esc_cod, codUserFunc]
      )
    }

    await client.query('COMMIT')

    return {
      success: true,
      message: 'Escala cadastrada com sucesso.',
      escala
    }
  } catch (error) {
    if (client) {
      await client.query('ROLLBACK').catch(() => { })
    }

    if (
      error.code === '23505' &&
      error.constraint === 'uq_escala_empresa_data_periodo'
    ) {
      reply.code(409)
      return {
        success: false,
        message: 'Já existe uma escala cadastrada para esta data e período.'
      }
    }


    reply.code(503)
    return {
      success: false,
      message: 'Não foi possível cadastrar a escala.'
    }
  } finally {
    client?.release()
  }
})

app.get('/consultaescalas', async (request, reply) => {
  const userId = String(request.query?.userId || '')
  const pesquisa = String(request.query?.q || '').trim()

  if (!userId) {
    reply.code(400)
    return { success: false, message: 'Identificador do usuário não informado' }
  }

  try {
    const { rows } = await pool.query(
      `SELECT
         E.ESC_COD,
         TO_CHAR(E.ESC_DATA, 'YYYY-MM-DD') AS ESC_DATA,
         E.ESC_PERIODO,
         COUNT(EI.ID)::int AS TOTAL_COLABORADORES
       FROM ESCALA E
       INNER JOIN USUARIO AUT
         ON AUT.EMP_ID = E.EMP_ID
         AND AUT.USER_FIREBASE_UID = $1
       LEFT JOIN ESC_ITEM EI
         ON EI.ESC_COD = E.ESC_COD
       WHERE (
         $2 = ''
         OR E.ESC_COD::text ILIKE '%' || $2 || '%'
         OR TO_CHAR(E.ESC_DATA, 'YYYY-MM-DD') ILIKE '%' || $2 || '%'
         OR E.ESC_PERIODO ILIKE '%' || $2 || '%'
         OR CASE E.ESC_PERIODO
           WHEN 'M' THEN 'Manhã'
           WHEN 'T' THEN 'Tarde'
           WHEN 'N' THEN 'Noite'
         END ILIKE '%' || $2 || '%'
       )
       GROUP BY E.ESC_COD, E.ESC_DATA, E.ESC_PERIODO
       ORDER BY E.ESC_DATA DESC, E.ESC_PERIODO, E.ESC_COD DESC
       LIMIT 100`,
      [userId, pesquisa]
    )

    return { escalas: rows }
  } catch {
    reply.code(503)
    return { success: false, message: 'Não foi possível consultar as escalas' }
  }
})

app.get('/consultarescala/:escCod', async (request, reply) => {
  const userId = String(request.query?.userId || '')
  const escCod = Number(request.params.escCod)

  if (!userId || !Number.isSafeInteger(escCod) || escCod < 1) {
    reply.code(400)
    return {
      success: false,
      message: 'Informe um código de escala válido.'
    }
  }

  try {
    const { rows: escalas } = await pool.query(
      `SELECT
         E.ESC_COD,
         TO_CHAR(E.ESC_DATA, 'YYYY-MM-DD') AS ESC_DATA,
         E.ESC_PERIODO
       FROM ESCALA E
       INNER JOIN USUARIO AUT
         ON AUT.EMP_ID = E.EMP_ID
         AND AUT.USER_FIREBASE_UID = $1
       WHERE E.ESC_COD = $2
       LIMIT 1`,
      [userId, escCod]
    )

    if (!escalas.length) {
      reply.code(404)
      return {
        success: false,
        message: 'Escala não encontrada nesta empresa.'
      }
    }

    const { rows: itens } = await pool.query(
      `SELECT
         EI.ID,
         FU.FUNC_COD,
         F.FUNC_DESC,
         FU.USER_COD,
         U.USER_NOME,
         FU.COD_USER_FUNC
       FROM ESC_ITEM EI
       INNER JOIN FUNC_USER FU
         ON FU.COD_USER_FUNC = EI.ESC_USER_FUNC
       INNER JOIN FUNCAO F
         ON F.FUNC_COD = FU.FUNC_COD
         AND F.EMP_ID = FU.EMP_ID
       INNER JOIN USUARIO U
         ON U.USER_COD = FU.USER_COD
         AND U.EMP_ID = FU.EMP_ID
       WHERE EI.ESC_COD = $1
         AND FU.EMP_ID = (
           SELECT EMP_ID
           FROM USUARIO
           WHERE USER_FIREBASE_UID = $2
           LIMIT 1
         )
       ORDER BY EI.ID`,
      [escCod, userId]
    )

    return {
      success: true,
      escala: escalas[0],
      itens
    }
  } catch {

    reply.code(503)
    return {
      success: false,
      message: 'Não foi possível consultar a escala.'
    }
  }
})


app.put('/atualizaescalas/:escCod', async (request, reply) => {
  const escCod = Number(request.params.escCod)
  const { userId, data, periodo, itens } = request.body || {}

  const dataTexto = String(data || '')
  const dataConvertida = new Date(`${dataTexto}T00:00:00Z`)

  const dataValida =
    /^\d{4}-\d{2}-\d{2}$/.test(dataTexto) &&
    !Number.isNaN(dataConvertida.getTime()) &&
    dataConvertida.toISOString().slice(0, 10) === dataTexto

  if (
    !Number.isSafeInteger(escCod) ||
    escCod < 1 ||
    !userId ||
    !dataValida ||
    !['M', 'T', 'N'].includes(periodo) ||
    !Array.isArray(itens) ||
    itens.length < 1 ||
    itens.length > 30 ||
    itens.some(
      (item) =>
        !Number.isSafeInteger(item?.cod_user_func) ||
        item.cod_user_func < 1
    )
  ) {
    reply.code(400)
    return {
      success: false,
      message: 'Informe código, data, período e colaboradores válidos (máximo 30).'
    }
  }

  const codigos = itens.map((item) => item.cod_user_func)

  if (new Set(codigos).size !== codigos.length) {
    reply.code(400)
    return {
      success: false,
      message: 'Existem vínculos de colaboradores repetidos.'
    }
  }

  let client

  try {
    client = await pool.connect()
    await client.query('BEGIN')

    const { rows: empresas } = await client.query(
      `SELECT EMP_ID
       FROM USUARIO
       WHERE USER_FIREBASE_UID = $1
       LIMIT 1`,
      [userId]
    )

    if (!empresas.length) {
      await client.query('ROLLBACK')
      reply.code(404)
      return {
        success: false,
        message: 'Usuário não vinculado a uma empresa.'
      }
    }

    const empId = empresas[0].emp_id

    // Impede alterações simultâneas na mesma escala.
    const { rows: escalas } = await client.query(
      `SELECT ESC_COD
       FROM ESCALA
       WHERE ESC_COD = $1
         AND EMP_ID = $2
       FOR UPDATE`,
      [escCod, empId]
    )

    if (!escalas.length) {
      await client.query('ROLLBACK')
      reply.code(404)
      return {
        success: false,
        message: 'Escala não encontrada nesta empresa.'
      }
    }

    // Segue o mesmo bloqueio usado no cadastro de escalas.
    await client.query(
      `SELECT pg_advisory_xact_lock($1, hashtext($2))`,
      [empId, dataTexto]
    )

    // Verifica se todos os colaboradores pertencem à empresa
    // e se estão disponíveis na data informada.
    const { rows: colaboradores } = await client.query(
      `SELECT FU.COD_USER_FUNC, FU.USER_COD
       FROM FUNC_USER FU
       INNER JOIN USUARIO U
         ON U.EMP_ID = FU.EMP_ID
         AND U.USER_COD = FU.USER_COD
       WHERE FU.EMP_ID = $1
         AND FU.COD_USER_FUNC = ANY($2::integer[])
         AND NOT EXISTS (
           SELECT 1
           FROM INDISPO_USER I
           WHERE I.EMP_ID = FU.EMP_ID
             AND I.USER_COD = FU.USER_COD
             AND I.DT_INDISPO = $3::date
         )`,
      [empId, codigos, dataTexto]
    )

    if (colaboradores.length !== codigos.length) {
      await client.query('ROLLBACK')
      reply.code(400)
      return {
        success: false,
        message: 'Um ou mais colaboradores não pertencem à empresa ou estão indisponíveis.'
      }
    }

    const usuarios = colaboradores.map((item) => item.user_cod)

    if (new Set(usuarios).size !== usuarios.length) {
      await client.query('ROLLBACK')
      reply.code(400)
      return {
        success: false,
        message: 'Um colaborador foi selecionado mais de uma vez.'
      }
    }

    // Impede conflito com outras escalas.
    // A própria escala que está sendo atualizada é ignorada.
    const { rows: conflitos } = await client.query(
      `SELECT DISTINCT FU.USER_COD
       FROM ESCALA E
       INNER JOIN ESC_ITEM EI
         ON EI.ESC_COD = E.ESC_COD
       INNER JOIN FUNC_USER FU
         ON FU.COD_USER_FUNC = EI.ESC_USER_FUNC
       WHERE E.EMP_ID = $1
         AND E.ESC_DATA = $2::date
         AND E.ESC_PERIODO = $3
         AND E.ESC_COD <> $4
         AND FU.USER_COD = ANY($5::integer[])
         AND FU.EMP_ID = E.EMP_ID`,
      [empId, dataTexto, periodo, escCod, usuarios]
    )

    if (conflitos.length) {
      await client.query('ROLLBACK')
      reply.code(409)
      return {
        success: false,
        message: 'Um ou mais colaboradores já estão escalados nesta data e período.'
      }
    }

    // Atualiza os dados principais da escala.
    const { rows: atualizadas } = await client.query(
      `UPDATE ESCALA
       SET ESC_DATA = $1::date,
           ESC_PERIODO = $2
       WHERE ESC_COD = $3
         AND EMP_ID = $4
       RETURNING
         ESC_COD,
         ESC_DATA,
         ESC_PERIODO`,
      [dataTexto, periodo, escCod, empId]
    )

    // Substitui os colaboradores e funções anteriores
    // pelos que foram selecionados na tela.
    await client.query(
      `DELETE FROM ESC_ITEM
       WHERE ESC_COD = $1`,
      [escCod]
    )

    for (const codUserFunc of codigos) {
      await client.query(
        `INSERT INTO ESC_ITEM (ESC_COD, ESC_USER_FUNC)
         VALUES ($1, $2)`,
        [escCod, codUserFunc]
      )
    }

    await client.query('COMMIT')

    return {
      success: true,
      message: 'Escala atualizada com sucesso.',
      escala: atualizadas[0]
    }
  } catch {
    if (client) {
      await client.query('ROLLBACK').catch(() => { })
    }


    reply.code(503)
    return {
      success: false,
      message: 'Não foi possível atualizar a escala.'
    }
  } finally {
    client?.release()
  }
})


const start = async () => {
  try {
    await app.listen({
      port: PORT_API || 3334,
      host: ADDRESS_API || '127.0.0.1'
    });
    console.log(`Server is running on port ${PORT_API}`);
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
};

start();