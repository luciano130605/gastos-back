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

## Protección de ramas (configurar en GitHub)

Settings → Branches → Add rule para `main` y `develop`:
- Require a pull request before merging
- Require status checks to pass → `check` (la CI)
- Do not allow force pushes
