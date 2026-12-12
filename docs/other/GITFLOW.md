# Git Flow

## Workflow Overview

```text
main
 └─ develop
     └─ feature/*
         └─ develop
             └─ release/*
                 └─ main
```

## Branch Roles

- `main`: protected production branch containing stable and released code.
- `develop`: protected integration branch for ongoing development and pre-release validation.
- `feature/*`: branches for implementing new features, created from `develop`.
- `release/*`: branches for preparing a production release, created from `develop`.
- `hotfix/*`: branches for urgent production fixes, created from `main`.

## Branch Naming Convention

```bash
feature/feature-name
release/release-name
fixbug/bug-description
hotfix/hotfix-name
```

## Recommended Workflow

### 1. Start a new feature

```bash
git checkout develop
git pull origin develop
git checkout -b feature/feature-name
```

### 2. Work on the feature

```bash
git add .
git commit -m "feat: short and clear summary"
git push origin feature/feature-name
```

### 3. Merge feature into develop

- Create a Pull Request from `feature/feature-name` to `develop`.
- Follow the [merge gate runbook](../tasks/ci-merge-gates.md) before merging.
  Require an independent current approval including approval by someone other
  than the last pusher. Resolve review threads and refresh a stale branch.
- Check **Required merge CI** and **Immutable candidate verified** on the current
  PR merge candidate. Repeat review after reviewable pushes. Verify a fresh pair
  after retargeting. Stop if either is missing, inconclusive or from another event.

### 4. Prepare a release

```bash
git checkout develop
git pull origin develop
git checkout -b release/release-name
```

- Perform final validation and release preparation on this branch.
- Create a Pull Request from `release/release-name` to `main` for production release review. Apply the same PR gates as on `develop`.
- After the release is merged into `main`, create another Pull Request from `release/release-name` back to `develop` to sync release fixes.
- Post-merge push checks provide additional feedback. Publication requires a
  separate [trusted dispatch on develop](../tasks/immutable-releases.md).
  Deployment is a separate operator decision.

### 5. Handle a hotfix

```bash
git checkout main
git pull origin main
git checkout -b hotfix/hotfix-name
```

- Create a Pull Request from `hotfix/hotfix-name` to `main`.
- After the hotfix is merged into `main`, create a Pull Request from `hotfix/hotfix-name` back to `develop`. Both PRs require the same gates.

## Policy verification

The [current #148 evidence](../tasks/ci-merge-gates.md) distinguishes emitted PR checks,
effective GitHub merge requirements and release publication. Successful PR
checks alone do not establish that repository rules require them. Admins must
verify both explicit target refs and complete the approved isolated acceptance
matrix before issue closure.

## Notes

- Direct pushes to `main` and `develop` are prohibited.
- All code changes must be introduced through Pull Requests.
- Use `feature/*` for new functionality.
- Use `release/*` for stabilization before production deployment.
- Use `fixbug/*` for bug fixes discovered during development.
- Use `hotfix/*` for urgent production incidents.
