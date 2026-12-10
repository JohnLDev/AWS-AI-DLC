# Execution Plan

## Detailed Analysis Summary

### Change Impact Assessment
- **User-facing changes:** sim. O app mobile é novo, com cadastro, validação de identidade, status, login e push (24 histórias).
- **Structural changes:** sim. O sistema é novo: app Expo, backend em monólito modular em ECS Fargate, RDS PostgreSQL Multi-AZ, Cognito, Didit e Expo Push.
- **Data model changes:** sim. O schema é novo e inclui contas, aceites imutáveis com hash, histórico de status só de inserção e estado de bloqueio por CPF.
- **API changes:** sim. A API REST `/v1` é nova, com endpoints públicos (cadastro, login, webhook) e autenticados.
- **NFR impact:** sim. Três extensões estão ativas e são obrigatórias: Security, Resiliency e PBT. O projeto também precisa cumprir a LGPD, a meta de 99,9% de disponibilidade e o deploy blue/green.

### Risk Assessment
- **Risk Level:** alto.
  - O sistema lida com dados pessoais e biométricos.
  - Depende de um SDK nativo de terceiro, já validado no iOS e ainda pendente no Android.
  - A residência de dados pela LGPD ainda está aberta.
  - O escopo estimado passa da capacidade do workshop.
- **Rollback Complexity:** moderada. O blue/green resolve o rollback da aplicação, mas as migrações de banco precisam ser compatíveis com a versão anterior.
- **Testing Complexity:** complexa. Inclui unitários e de integração com mocks da Didit, testes baseados em propriedades com fast-check, e e2e em aparelho físico no sandbox da Didit.

### Capacidade do workshop
- **Estimativa:** até 105 h (56 h de histórias e 49 h de itens técnicos, em `stories.md`).
- **Capacidade:** cerca de 64 h (4 pessoas, 2 dias).
- **Diferença:** até 41 h acima da capacidade.
- **Decisão:** o usuário manteve o escopo completo e aceitou o risco de capacidade ("Aprovado mesmo com excesso de capacidade"). Ver `workflow-planning-questions.md`.

---

## Workflow Visualization

```mermaid
flowchart TD
    Start(["Pedido do usuário"])

    subgraph INCEPTION["🔵 INCEPTION PHASE"]
        WD["Workspace Detection<br/><b>COMPLETED</b>"]
        RE["Reverse Engineering<br/><b>SKIP</b>"]
        RA["Requirements Analysis<br/><b>COMPLETED</b>"]
        US["User Stories<br/><b>COMPLETED</b>"]
        WP["Workflow Planning<br/><b>IN PROGRESS</b>"]
        AD["Application Design<br/><b>EXECUTE</b>"]
        UG["Units Generation<br/><b>EXECUTE</b>"]
    end

    subgraph CONSTRUCTION["🟢 CONSTRUCTION PHASE"]
        FD["Functional Design<br/><b>EXECUTE</b>"]
        NFRA["NFR Requirements<br/><b>EXECUTE</b>"]
        NFRD["NFR Design<br/><b>EXECUTE</b>"]
        ID["Infrastructure Design<br/><b>EXECUTE</b>"]
        CG["Code Generation<br/><b>EXECUTE</b>"]
        BT["Build and Test<br/><b>EXECUTE</b>"]
    end

    subgraph OPERATIONS["🟡 OPERATIONS PHASE"]
        OPS["Operations<br/><b>PLACEHOLDER</b>"]
    end

    Start --> WD
    WD -.-> RE
    WD --> RA
    RA --> US
    US --> WP
    WP --> AD
    AD --> UG
    UG --> FD
    FD --> NFRA
    NFRA --> NFRD
    NFRD --> ID
    ID --> CG
    CG -.->|Próxima unidade| FD
    CG --> BT
    BT -.-> OPS
    BT --> End(["Concluído"])

    style WD fill:#4CAF50,stroke:#1B5E20,stroke-width:3px,color:#fff
    style RA fill:#4CAF50,stroke:#1B5E20,stroke-width:3px,color:#fff
    style US fill:#4CAF50,stroke:#1B5E20,stroke-width:3px,color:#fff
    style WP fill:#4CAF50,stroke:#1B5E20,stroke-width:3px,color:#fff
    style RE fill:#BDBDBD,stroke:#424242,stroke-width:2px,stroke-dasharray: 5 5,color:#000
    style AD fill:#FFA726,stroke:#E65100,stroke-width:3px,stroke-dasharray: 5 5,color:#000
    style UG fill:#FFA726,stroke:#E65100,stroke-width:3px,stroke-dasharray: 5 5,color:#000
    style FD fill:#FFA726,stroke:#E65100,stroke-width:3px,stroke-dasharray: 5 5,color:#000
    style NFRA fill:#FFA726,stroke:#E65100,stroke-width:3px,stroke-dasharray: 5 5,color:#000
    style NFRD fill:#FFA726,stroke:#E65100,stroke-width:3px,stroke-dasharray: 5 5,color:#000
    style ID fill:#FFA726,stroke:#E65100,stroke-width:3px,stroke-dasharray: 5 5,color:#000
    style CG fill:#4CAF50,stroke:#1B5E20,stroke-width:3px,color:#fff
    style BT fill:#4CAF50,stroke:#1B5E20,stroke-width:3px,color:#fff
    style OPS fill:#BDBDBD,stroke:#424242,stroke-width:2px,stroke-dasharray: 5 5,color:#000
    style INCEPTION fill:#BBDEFB,stroke:#1565C0,stroke-width:3px,color:#000
    style CONSTRUCTION fill:#C8E6C9,stroke:#2E7D32,stroke-width:3px,color:#000
    style OPERATIONS fill:#FFF59D,stroke:#F57F17,stroke-width:3px,color:#000
    style Start fill:#CE93D8,stroke:#6A1B9A,stroke-width:3px,color:#000
    style End fill:#CE93D8,stroke:#6A1B9A,stroke-width:3px,color:#000
    linkStyle default stroke:#333,stroke-width:2px
```

### Text Alternative

```
INCEPTION
- Workspace Detection ...... COMPLETED
- Reverse Engineering ...... SKIP (greenfield)
- Requirements Analysis .... COMPLETED
- User Stories ............. COMPLETED
- Workflow Planning ........ IN PROGRESS
- Application Design ....... EXECUTE
- Units Generation ......... EXECUTE

CONSTRUCTION (para cada unidade)
- Functional Design ........ EXECUTE
- NFR Requirements ......... EXECUTE
- NFR Design ............... EXECUTE
- Infrastructure Design .... EXECUTE
- Code Generation .......... EXECUTE (sempre)
- Build and Test ........... EXECUTE (sempre, depois de todas as unidades)

OPERATIONS
- Operations ............... PLACEHOLDER
```

---

## Phases to Execute

### 🔵 INCEPTION PHASE
- [x] Workspace Detection (COMPLETED)
- [x] Reverse Engineering (SKIPPED)
  - **Rationale:** projeto greenfield, sem código existente.
- [x] Requirements Analysis (COMPLETED)
- [x] User Stories (COMPLETED)
- [x] Execution Plan (IN PROGRESS)
- [ ] Application Design: EXECUTE
  - **Rationale:** há componentes novos para definir: os módulos do monólito (por exemplo identidade, consentimento, KYC, notificação e acesso) e suas interfaces. A classificação de criticidade por componente é exigida pela RESILIENCY-01. A separação dos módulos críticos de segurança é exigida pela SECURITY-11.
- [ ] Units Generation: EXECUTE
  - **Rationale:** o trabalho envolve app mobile, backend, infraestrutura e CI/CD, e precisa ser dividido em unidades para as 4 pessoas trabalharem em paralelo.

### 🟢 CONSTRUCTION PHASE
- [ ] Functional Design: EXECUTE
  - **Rationale:** a lógica de negócio é complexa:
    - máquina de estados da conta
    - bloqueio progressivo
    - nova tentativa
    - hash canônico do aceite
    - mock por dígito
  - Também ficam para esta etapa os valores marcados como `[definir no Functional Design]` e a identificação de propriedades para PBT (PBT-01).
- [ ] NFR Requirements: EXECUTE
  - **Rationale:** há requisitos de segurança (LGPD, ASVS, MASVS), de resiliência (99,9%, RTO de 1 h, RPO de 5 min) e de observabilidade. A seleção do framework de PBT (PBT-09) também acontece aqui.
- [ ] NFR Design: EXECUTE
  - **Rationale:** é preciso desenhar os padrões que atendem a esses requisitos:
    - circuit breaker e timeouts para Didit, Cognito e Expo
    - execução única da consulta periódica com várias tasks
    - contagem concorrente do bloqueio
    - rate limiting
    - renovação do refresh token
    - runbooks e os cenários de teste de resiliência
- [ ] Infrastructure Design: EXECUTE
  - **Rationale:** a infraestrutura AWS precisa ser mapeada em Terraform:
    - VPC em 2 zonas
    - ECS Fargate com blue/green
    - RDS Multi-AZ
    - ALB com HTTPS
    - Cognito
    - CloudWatch
    - Secrets Manager e SSM
  - Esta etapa também define o domínio e o certificado.
- [ ] Code Generation: EXECUTE (ALWAYS)
  - **Rationale:** gerar o código, os testes e a IaC de cada unidade.
- [ ] Build and Test: EXECUTE (ALWAYS)
  - **Rationale:** build, testes unitários, de integração e de propriedades, e o e2e no sandbox da Didit.

### 🟡 OPERATIONS PHASE
- [ ] Operations: PLACEHOLDER
  - **Rationale:** a execução dos cenários de teste de resiliência ficou para esta fase (NFR-RES-10).

---

## Pendências que afetam a Construction

| Pendência | Etapa em que precisa estar resolvida |
|---|---|
| Domínio e certificado para HTTPS do ALB e para o webhook da Didit | Infrastructure Design |
| Conta Didit com sandbox, API key e workflow | Code Generation (KYC) e Build and Test |
| Aparelho físico e conta Apple Developer para assinar o build iOS | Build and Test (e2e) |
| JDK 17 ou EAS Build para Android | Code Generation (app) |
| Decisão sobre NFC no SDK da Didit | Functional Design |
| Residência de dados pela LGPD | Antes de produção, sem bloquear o workshop |

---

## Estimated Timeline
- **Total de etapas:** 13. São 8 da Inception (com Reverse Engineering pulada e Workflow Planning incluída) e 5 da Construction, das quais 4 rodam por unidade, mais o Build and Test.
- **Etapas a executar a partir daqui:** 8.
- **Esforço de construção estimado:** até 105 h, contra cerca de 64 h de capacidade no workshop. O escopo completo foi mantido e o risco de capacidade foi aceito.

## Success Criteria
- **Primary Goal:** fluxo completo de abertura de conta PF, do primeiro dado à tela inicial, no sandbox da Didit, nos caminhos aprovado e negado (`vision.md`).
- **Key Deliverables:**
  - app iOS e Android
  - backend em ECS
  - infraestrutura em Terraform
  - pipelines no GitHub Actions
  - testes unitários, de integração, de propriedades e e2e
- **Quality Gates:**
  - **CI:** lint, typecheck, testes com 80% de cobertura e PBT com seed registrada, `terraform validate`, scan de dependências.
  - **Extensões:** nenhum achado bloqueante de Security, Resiliency ou PBT em cada etapa.
  - **Prova dos aceites:** 100% dos aceites com versão, data e hora e hash.
  - **Didit:** resultado refletido no status em 100% dos testes.
