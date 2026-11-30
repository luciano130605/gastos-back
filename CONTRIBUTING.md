# Cómo trabajamos en este repo

## Ramas

| Rama | Para qué | Se despliega |
|---|---|---|
| `main` | Producción. Solo entra por PR desde `develop` (o `hotfix/*`). | Automático (Render / Vercel) |
| `develop` | Integración: acá se juntan las features antes de salir. | Preview |
| `feat/<tema>` | Una funcionalidad nueva, sale de `develop`. Ej: `feat/recordatorios-push` | Preview en Vercel |
| `fix/<tema>` | Arreglo que no es urgente, sale de `develop`. | Preview |
| `hotfix/<tema>` | Arreglo urgente de producción, sale de `main` y vuelve a `main` y `develop`. | — |
| `chore/<tema>` | Mantenimiento: dependencias, CI, configuración, docs. | — |

Flujo de una feature:

```bash
git switch develop && git pull
git switch -c feat/mi-feature
# … commits chicos …
git push -u origin feat/mi-feature
# abrir PR hacia develop; cuando pasa la CI, squash & merge
```

Para salir a producción: PR de `develop` → `main`.

## Commits

Usamos [Conventional Commits](https://www.conventionalcommits.org/es/v1.0.0/), en español y en imperativo:

```
feat: pozo de ahorro en dólares
fix: el monto del planificador no tomaba los dólares
chore: actualizar dependencias
docs: variables de entorno en el README
refactor: separar el cálculo de saldos
```

Un commit = un cambio con sentido. Nada de "cambios varios".

## Pull requests

- Título con el mismo formato que los commits.
- Completá la plantilla: qué cambia, cómo probarlo y el checklist.
- La CI (typecheck + build) tiene que pasar antes de mergear.
- Preferí **squash & merge** para que el historial de `main` quede limpio.

## Código

- TypeScript estricto. Nada de `any` sin un comentario que lo justifique.
- Validación de entrada con `zod` en el backend; mensajes de error en español para el usuario.
- Secretos solo en variables de entorno. Si sumás una, agregala a `.env.example` y al README.
- Node 22 (`.nvmrc`). Indentación de 2 espacios (`.editorconfig`).

## CI/CD (GitHub Actions)

| Workflow | Cuándo corre | Qué hace |
|---|---|---|
| `ci.yml` | Cada push y cada PR | Tipos, lint y build. Es el check `check` que exige la protección de ramas. |
| `auto-pr.yml` | Push a `feat/**`, `fix/**`, `chore/**`, `refactor/**`, `docs/**` | Abre solo el PR hacia `develop` con el título del primer commit y la lista de commits. |
| `pr-title.yml` | Al abrir o editar un PR | Exige título con Conventional Commits. |
| `release-pr.yml` | Push a `develop` | Crea o actualiza el PR `develop → main` con todos los cambios que van a salir. |
| `cd.yml` | Cuando la CI pasa en `main` | Espera el deploy y verifica que producción responda (`PROD_URL`). |
| `dependabot.yml` | Semanal | PRs de actualización de dependencias hacia `develop`. |

El deploy lo hacen Render y Vercel al ver `main` (Render solo si los checks pasan: `autoDeployTrigger: checksPass`).

**Configuración única en GitHub:**
1. Settings → Actions → General → *Workflow permissions*: **Read and write** y tildar **Allow GitHub Actions to create and approve pull requests**.
2. Settings → Branches: proteger `main` y `develop` exigiendo PR y el check `check`.
3. Settings → Secrets and variables → Actions → *Variables*: `PROD_URL` = `https://TU-API.onrender.com/health`.

Flujo completo: creás `feat/algo` y pusheás → se abre el PR a `develop` → la CI pasa → squash & merge → se actualiza el PR de release → lo mergeás a `main` → se despliega y `cd.yml` verifica producción.

## Protección de ramas (configurar en GitHub)

Settings → Branches → Add rule para `main` y `develop`:
- Require a pull request before merging
- Require status checks to pass → `check` (la CI) y `title`
- Do not allow force pushes
