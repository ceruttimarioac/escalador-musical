# Escalador Musical

Sistema Web para gerenciamento de escalas musicais, colaboradores (músicos), funções, modelos de escala e avisos, com geração de escalas assistida por Inteligência Artificial. Cada empresa enxerga apenas os seus próprios dados.

## Arquitetura

```text
Navegador (React/Vite)
        |
        v
ApiGerenciador  --->  Firebase Authentication (validação do token)
        |
        +--->  ApiRegistrador  --->  PostgreSQL
        |
        +--->  ApiIa  --->  Google Gemini
```

| Componente | Tecnologia | Responsabilidade |
| --- | --- | --- |
| Frontend (`src/`) | React 19, Vite, React Router | Telas e consumo da API. O token de sessão fica no `localStorage`. |
| ApiGerenciador (`ApiGerenciador/`) | Node.js, Fastify | Porta de entrada do frontend. Valida o token no Firebase, confere o contexto do usuário e encaminha as chamadas. |
| ApiRegistrador (`ApiRegistrador/`) | Node.js, Fastify, `pg` | Acesso ao PostgreSQL (empresas, usuários, funções, escalas, modelos e avisos). |
| ApiIa (`ApiIa/`) | Node.js, `@google/genai` | Chama o modelo `gemini-2.5-flash` para sugerir colaboradores nas vagas vazias. |
| Banco de dados | PostgreSQL 17 (Docker Compose) | Persistência. Esquema em `database/init/001_schema.sql`. |
| Autenticação | Firebase Authentication | Conta, login, verificação de email e redefinição de senha. |

### Segurança e acesso

- A senha é criptografada no navegador com a chave pública RSA da API e descriptografada no servidor antes de ir ao Firebase.
- Rotas protegidas exigem `Authorization: Bearer <token>`.
- Usuários inativos (`ATIVO = 'N'`) não entram.
- Contas sem perfil ADM só acessam se a empresa tiver validade de acesso (`DT_LIBERADO`) válida. A data é inclusiva: o acesso vale até o fim do dia informado.
- Rotas `/admin/*` são restritas a administradores.
- Os dados são separados por empresa pelo campo `EMP_ID`, obtido do contexto do usuário logado.

### Branches

- `main`: versão principal (produção).
- `beta`: homologação e testes. As mudanças entram primeiro na `beta` e depois seguem para a `main`.

## Banco de dados

| Tabela | Descrição |
| --- | --- |
| `EMPRESA` | Empresas, com documento (CPF/CNPJ) e validade de acesso (`DT_LIBERADO`). |
| `USUARIO` | Colaboradores e administradores, ligados à empresa e ao usuário do Firebase. Campos `ADM` e `ATIVO`. |
| `FUNCAO` | Funções musicais. |
| `FUNC_USER` | Vínculo entre colaborador e função. |
| `ESCALA` | Escala por data e período (M, T ou N). |
| `ESC_ITEM` | Itens da escala, ligados a um vínculo colaborador/função. |
| `TEMPLATE` | Modelos de escala. Cada linha é uma vaga, e repetir a função cria mais de uma vaga dela. |
| `INDISPO_USER` | Indisponibilidade de colaboradores por data e período. |
| `AVISOS` | Avisos da empresa. |
| `LOG` | Registro de alterações. |

## Funcionamento

### Telas e rotas do frontend

| Rota | Tela | Função |
| --- | --- | --- |
| `/` e `/login` | Login | Entrada com email e senha e recuperação de senha. |
| `/Registrar` | Cadastro | Cria a conta e a empresa. A empresa aguarda liberação. |
| `/Home` | Home | Menu principal e resumo. |
| `/Admin` | Administração | Pesquisa empresas, define a validade de acesso e o perfil ADM. |
| `/ConsEscalas` e `/Escalas` | Consulta de escalas | Lista e abre escalas para edição. |
| `/GerarEscalasIA` | Geração de escalas | Monta escalas, preenche vagas à mão ou com IA e salva. Também edita escalas existentes. |
| `/ConsUsuarios`, `/Usuarios`, `/CadUsuarios`, `/CadUsuarios/:userCod` | Colaboradores | Consulta, cadastro, edição e redefinição de senha. |
| `/ConsFuncoes`, `/CadFuncoes`, `/CadFuncoes/:funcCod` | Funções | Consulta, cadastro e edição. |
| `/ConsTemplates`, `/CadTemplates`, `/CadTemplates/:temCod` | Modelos de escala | Consulta, cadastro e edição (1 a 30 vagas). |
| `/ConsAvisos`, `/CadAvisos`, `/CadAvisos/:avisoId` | Avisos | Consulta, cadastro e edição. |

### Fluxo principal de uso

1. A empresa se cadastra em `/Registrar` e aguarda um administrador definir a validade de acesso.
2. Cadastra funções e colaboradores, vinculando cada colaborador às funções que exerce.
3. Opcionalmente, cria modelos de escala.
4. Em Gerar Escalas, escolhe data e período (manhã, tarde ou noite), adiciona funções ou aplica um modelo (limite de 30 funções por escala).
5. Preenche as vagas manualmente. A lista mostra só colaboradores disponíveis para a função e a data, sem repetição na mesma escala.
6. Usa a IA para completar as vagas vazias. As escolhas manuais não são alteradas e a sugestão deve ser revisada.
7. Confirma e salva a escala no banco.

## Rotas da API

### Regras comuns

- Rotas protegidas exigem `Authorization: Bearer <token>`, com o token retornado no login.
- Os dados trafegam em JSON e as respostas trazem `success` e `message`.
- Códigos comuns: 400 (parâmetro inválido), 401 (sessão expirada ou usuário não registrado), 403 (conta inativa, empresa sem validade de acesso ou rota só para ADM) e 503 (Firebase ou ApiRegistrador indisponível).

### Autenticação e conta (ApiGerenciador)

| Rota | O que faz | O que enviar |
| --- | --- | --- |
| `GET /chave-publica` | Devolve a chave pública RSA. | Nada. |
| `POST /login` | Autentica no Firebase e retorna `token`, `expiresIn` e `adm`. | `email` e `encryptedPassword` (senha criptografada, em base64). |
| `POST /registrar` | Cria a conta no Firebase e cadastra a empresa. Se o cadastro da empresa falhar, a conta do Firebase é apagada. | `email`, `encryptedPassword` (mínimo de 6 caracteres), `emp_nome` (até 120), `emp_tipo_documento` (`CPF` ou `CNPJ`) e `emp_cnpj_cpf` (11 ou 14 dígitos). |
| `POST /recuperar-senha` | Pede ao Firebase o email de redefinição. A resposta é sempre a mesma, exista o email ou não. | `email`. |
| `POST /consultausuario/:userCod/redefinirsenha` | Envia a redefinição de senha ao email de um colaborador. | `userCod` na URL. |
| `GET /contexto` | Dados do usuário logado e da empresa. | Token. |
| `GET /resumo-home` | Dados da tela inicial, mais o campo `adm`. | Token. |

O administrador inicial só entra depois de verificar o email no Firebase, e o login o vincula ao usuário do banco.

### Administração (somente ADM)

| Rota | O que faz | O que enviar |
| --- | --- | --- |
| `GET /admin/empresas` | Lista empresas. | Query: `q`, `status` (padrão `todas`) e `data`. |
| `PUT /admin/empresas/:empId/liberacao` | Define a validade de acesso da empresa. | `dt_liberado` (`AAAA-MM-DD`) ou `null` para remover. |
| `PUT /admin/usuarios/:userCod/adm` | Liga ou desliga o perfil ADM. | `adm` booleano. |

### Funções, modelos e avisos

| Rota | O que faz | Regras |
| --- | --- | --- |
| `GET /consultafuncoes?q=` | Lista funções, com filtro opcional. | `q` pode ir vazio. |
| `GET /consultafuncoes/:funcCod` | Consulta uma função. | Código inteiro maior que 0. |
| `POST /cadastrarfuncao` | Cria função. | `func_desc` obrigatório. |
| `PUT /consultafuncoes/:funcCod` | Atualiza a descrição. | `func_desc` com até 200 caracteres. |
| `GET /consultatemplates` | Lista modelos, cada um com suas `funcoes`. | Token. |
| `GET /consultatemplates/:temCod` | Consulta um modelo. | Código inteiro maior que 0. |
| `POST /cadastrartemplate` | Cria modelo. | `tem_desc` (até 120) e `funcoes`, um array de `func_cod` com 1 a 30 itens. Repetir um código cria mais de uma vaga daquela função. |
| `PUT /atualizatemplate/:temCod` | Atualiza modelo. | Mesmas regras do cadastro. |
| `GET /avisos?q=` | Lista avisos. | `q` opcional. |
| `GET /avisos/:avisoId` | Consulta um aviso. | Código inteiro maior que 0. |
| `POST /avisos` | Cria aviso. | `aviso_text` e `dt_aviso`. |

### Escalas e IA

| Rota | O que faz | Dados |
| --- | --- | --- |
| `GET /consultarusuariosdisponiveis` | Colaboradores livres para uma função em uma data. | Query: `funcCod` e `data`. Retorna `usuarios` com `user_cod`, `user_nome` e `cod_user_func`. |
| `POST /geraescalaia` | Pede à IA que preencha as vagas vazias. | `escalas` (`data`, `periodo`, `funcoes` com os `func_cod`) e `atribuicoesFixas` (`indice`, `userCod`, `codUserFunc`). Retorna `escalas` com `indice`, `data`, `periodo`, `funcCod`, `userCod`, `codUserFunc`, `nome` e `origem`. |
| `POST /inseriescalas` | Grava uma escala nova. | `data`, `periodo` (M, T ou N) e `itens`, uma lista de `{ cod_user_func }`. |
| `PUT /atualizaescalas/:escCod` | Atualiza uma escala. | Mesmo corpo do `POST /inseriescalas`. |
| `GET /consultarescala/:escCod` | Retorna a escala e seus `itens` (`func_cod`, `func_desc`, `user_cod`, `user_nome`, `cod_user_func`). | `escCod` na URL. |

O frontend descarta a resposta da IA se os índices vierem repetidos ou inválidos, se `data`, `periodo` ou `func_cod` forem diferentes dos enviados, ou se uma escolha manual tiver sido alterada.

### ApiIa (interna)

`POST /gerar` recebe `{ contents: "texto" }`, chama o `gemini-2.5-flash` e responde em JSON no campo `text`. Erros: 400 (conteúdo vazio), 503 (chave do Gemini ausente) e 502 (falha ou resposta vazia do Gemini). Quem chama essa rota é a ApiGerenciador.

## Informações de ambiente

- Cada API lê um `config-*.js` que não vai para o Git. Use os `config-*-exemplo.js` como base.
- A ApiGerenciador exige `keys/private.pem` e `keys/public.pem`. Sem elas, ela não sobe.
- A chave do Firebase vem de `KEY_FIREBASE_API` e a do Gemini, de `GEMINI_API_KEY`.
- As URLs entre as APIs podem vir das variáveis `API_REGISTRADOR_URL` e `API_IA_URL`.
- O CORS aceita só o endereço configurado em `ADDRESS_WEB` e os métodos GET, HEAD, POST, PUT e OPTIONS (sem DELETE).

## Execução local

Requisitos: Node.js, npm e Docker.

```bash
docker compose up -d postgres
npm install
npm run dev
```

| Comando | Descrição |
| --- | --- |
| `npm run dev` | Inicia frontend e as três APIs. |
| `npm run dev:frontend` | Somente o frontend. |
| `npm run dev:apigerenciador` | Somente a ApiGerenciador. |
| `npm run dev:apiregistrador` | Somente a ApiRegistrador. |
| `npm run dev:apiia` | Somente a ApiIa. |
| `npm run build` | Build de produção do frontend. |
| `npm run lint` | Análise de código com Oxlint. |

Detalhes de Docker, banco e credenciais de desenvolvimento estão no `README.md`.
