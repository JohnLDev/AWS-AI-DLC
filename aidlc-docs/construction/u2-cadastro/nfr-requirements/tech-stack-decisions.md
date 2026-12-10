# Decisões de stack: U2 Cadastro e credenciais

A U2 usa toda a stack da U1 (`u1-plataforma/nfr-requirements/tech-stack-decisions.md`). Na tabela abaixo estão só os itens novos. As versões são as estáveis atuais e ficam fixadas no `package-lock.json` na Code Generation.

| Item | Escolha | Versão atual | Onde | Motivo | Pergunta |
|---|---|---|---|---|---|
| JWT e JWKS | **jose** | 6.3.1 | backend | Validação RS256 com JWKS remoto em cache e emissão de tokens no mock com a mesma biblioteca. Sem dependências nativas. | 2 |
| Formulários | **react-hook-form** | 7.93.0 | app | Menos renderizações e integração com zod | 5 |
| Validação nos formulários | **@hookform/resolvers** (zod) | 7.0.13 | app | Usa os mesmos schemas zod do backend (compatível com zod 4) | 5 |
| Schemas | zod, em `packages/shared` | 4.6.7 (U1) | shared | Uma fonte de verdade para app e backend | 5 |
| Máscaras | Funções próprias em `packages/shared` | — | shared | Sem dependência nova e com testes de propriedades | 5 |
| Hash de senha no mock | `node:crypto` scrypt | nativo | backend | Sem dependência e seguro por padrão | 6 |
| HMAC e SHA-256 | `node:crypto` | nativo | backend | Código do celular, contadores, token do rascunho e hash do aceite | 3 |
| Cognito | `@aws-sdk/client-cognito-identity-provider` | versão do monorepo, na Code Generation | backend | Adapter real (`AdminCreateUser`, `AdminSetUserPassword`, `AdminInitiateAuth`, `AdminDeleteUser`). Ativado só com a U1b. | Requisitos |
| Pwned Passwords | `fetch` nativo do Node 26 | nativo | backend | Uma chamada `GET https://api.pwnedpasswords.com/range/{prefixo}` com o cabeçalho `Add-Padding: true`, que esconde o tamanho da resposta | U1b, pergunta 6 |

## Consequências

- **zod no app:** o `packages/shared` passa a depender de zod, e o app passa a usar zod. O peso no bundle do app é aceitável para o ganho de regras iguais nos dois lados.
- **Criptografia campo a campo:** não entra agora (pergunta 1). Se for adotada depois, a mudança fica nos repositórios dos módulos `registration` e `account`, sem afetar o domínio, graças à arquitetura hexagonal.
