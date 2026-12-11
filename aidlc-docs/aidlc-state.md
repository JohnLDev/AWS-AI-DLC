# AI-DLC State Tracking

## Project Information
- **Project Type**: Greenfield
- **Start Date**: 2026-12-09T14:14:39Z
- **Current Stage**: OPERATIONS (placeholder) - Build and Test approved; U1b (AWS infrastructure) Terraform generated, apply pending credentials

## Workspace State
- **Existing Code**: No
- **Reverse Engineering Needed**: No
- **Workspace Root**: /Users/john/Documents/john/AWS-AI-DLC

## Code Location Rules
- **Application Code**: Workspace root (NEVER in aidlc-docs/)
- **Documentation**: aidlc-docs/ only
- **Structure patterns**: See code-generation.md Critical Rules

## Input Documents
- `vision.md` (Workshop Vision, approved)
- `tech-env.md` (Technical Environment, approved)

## Extension Configuration
| Extension | Enabled | Decided At |
|---|---|---|
| Security Baseline | Yes | Requirements Analysis |
| Property-Based Testing | Yes (full enforcement) | Requirements Analysis |
| Resiliency Baseline | Yes | Requirements Analysis |

## Stage Progress
### 🔵 INCEPTION PHASE
- [x] Workspace Detection
- [ ] Reverse Engineering (skipped, greenfield)
- [x] Requirements Analysis (approved 2026-12-09)
- [x] User Stories (approved 2026-12-09)
- [x] Workflow Planning (approved 2026-12-09; full scope kept, capacity risk accepted)
- [x] Application Design (approved 2026-12-09)
- [x] Units Generation (approved 2026-12-09)

## Units of Work
- U1 Plataforma (43 h)
- U2 Cadastro e credenciais (19 h)
- U3 KYC e notificação (25 h)
- U4 Acesso (14 h)
- Order: U1, U2, U3, U4; e2e in Build and Test (6 h)

### 🟢 CONSTRUCTION PHASE
- [ ] Functional Design - EXECUTE
- [ ] NFR Requirements - EXECUTE
- [ ] NFR Design - EXECUTE
- [ ] Infrastructure Design - EXECUTE
- [ ] Code Generation - EXECUTE
- [x] Build and Test - EXECUTE (approved 2026-12-11; performance, device, Cognito and Didit real checks pending)
- [x] U1b Infraestrutura AWS - Terraform generated and validated offline (2026-12-11); `apply` needs the user's AWS credentials (`infra/README.md`)
### 🟡 OPERATIONS PHASE
- [ ] Operations - PLACEHOLDER

## Execution Plan Summary
- **Stages to Execute**: Application Design, Units Generation, Functional Design, NFR Requirements, NFR Design, Infrastructure Design, Code Generation, Build and Test
- **Stages Skipped**: Reverse Engineering (greenfield)

## Construction Progress
| Unit | Functional Design | NFR Requirements | NFR Design | Infrastructure Design | Code Generation |
|---|---|---|---|---|---|
| U1 Plataforma (local) | Approved | Approved | Approved | Partial (AWS deferred to U1b) | Approved |
| U1b Infraestrutura AWS | n/a | n/a | n/a | Recommendations applied as variable defaults (2026-12-11) | Terraform generated and validated offline; apply pending the user's AWS credentials |
| U2 Cadastro e credenciais | Approved | Approved | Approved | Approved (resources created by U1b) | Approved (Android pending) |
| U3 KYC e notificação | Approved | Approved | Approved | Approved (resources created by U1b) | Approved (Android, iOS Appium, device build and kyc:smoke pending) |
| U4 Acesso | Approved | Approved | Approved | Approved (resources created by U1b) | Approved (Android, iOS Appium and Cognito real checks pending) |

## Local Prerequisites
- JDK 17 for Android builds and Appium Android tests (machine has JDK 8 and 11).

## Deferred Items
- **U1b Infraestrutura AWS**: Infrastructure Design questions 2, 3, 4, 5, 7, 8, 9; Terraform (INF-01 to INF-08); deploy pipeline (CI-02). Must be completed before Build and Test (e2e needs AWS). Deferred by the user on 2026-12-09. Added by U2 NFR Design: CloudFront origin request policy must forward `CloudFront-Viewer-Address`; DB roles `kyc_migrator` (owner) and `kyc_app` (SELECT/INSERT only on consent and history tables); secrets `PHONE_CODE_PEPPER` and `RATE_LIMIT_PEPPER`; NAT egress to api.pwnedpasswords.com.
- U3 Functional Design (2026-12-10): Gitleaks secret scanning in the pipeline deferred to U1b (user answer 1 B). Push depends on an Expo (EAS) project id, APNs and FCM credentials, validated in Build and Test. Real Didit webhook validated only with the public URL from U1b; locally the real result comes from the polling job.
- U3 Infrastructure Design (2026-12-10): WAF body size handling for POST /v1/webhooks/didit (SizeRestrictions_BODY blocks bodies over 8 KB; CloudFront WAF inspects 16 KB by default), CloudFront origin request policy with signature headers, three Didit and Expo secrets, kyc_app grants, 9 alarms and a 5xx metric filter. Confirmed end to end only with the CloudFront URL and a real Didit test event, in U1b and Build and Test. See aidlc-docs/construction/shared-infrastructure.md.
