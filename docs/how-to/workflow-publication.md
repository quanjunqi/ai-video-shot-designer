# Workflow branch publication

This publication preserves the existing branch history and groups the accumulated
workflow changes into backend execution contracts, frontend creation workflows,
and supporting design and validation documentation.

## Included

- Script parsing, episode source ranges and transactional draft application.
- Project art direction, asset preparation and storyboard review interfaces.
- Shared scene layout, actor placement, camera intent, source scheduling and
  independent review, including semantic-v5 actor candidates near and beyond doors.
- Image reference URLs through OSS, explicit video frame modes, audio policy,
  task deadlines and model-center terminal audit reconciliation.
- Offline layered-media diagnostics with bounded container parsing.
- Reusable regression fixtures, authored design reviews and task ledgers.

The formal planning test fixtures use the current layout-reference protocol and
six-stage workflow. Legacy catalog compatibility tests retain their old versions.

## Local evidence boundary

Generated images, video, audio, PSD/ZIP deliveries, raw model responses, growing
session snapshots, signed URLs, credentials, caches, host recovery records and
machine-specific Docker overrides remain local. They are not prerequisites for
the checked-in unit tests. Test scripts loaded from documentation are included.

Design reports can refer to local evidence paths that are intentionally absent
from GitHub. Their historical observations are not a claim that those media
artifacts are distributed or that the latest production workflow is accepted.

## Validation

Run from `apps/web`:

```powershell
npm run gate
npm test -- --maxWorkers=2
npm run build
npm run ui:check
npm run api:check
```

Run `go build ./...`, `go test ./... -race` and `go vet ./...` in each of
`services/execution`, `services/production`, `services/web-bff` and
`services/shared`. Database integration tests require
`EXECUTION_TEST_DATABASE_URL` and `PRODUCTION_TEST_DATABASE_URL` pointing to a
dedicated test database. Their helpers create and remove isolated test schemas.

Install `scripts/layered-media/requirements.txt` in a dedicated Python environment,
then run:

```powershell
python -B -m unittest discover -s scripts/layered-media -v
```

Publication checks passed:

- Frontend gate: zero errors and warnings; 51 Node tests and 900 Vitest tests
  across 123 files passed. Production build, UI catalog and API checks passed.
- All four Go modules passed build, race tests and vet. Execution and production
  database integrations also passed against a temporary dedicated PostgreSQL
  instance, which was removed afterward.
- Layered-media Python suite: 32 tests passed.
- Credential scanning of curated changes and unpublished historical blobs found
  only an explicit fake fixture key.

The frontend suite used two workers after the default concurrent run exceeded
two test deadlines. Assertions and timeouts were unchanged. The build still
reports a large JavaScript chunk warning.

## Production acceptance

The latest end-to-end project has prepared assets, but no newly accepted shot
plan or final video. Its last interrupted planning request remains unknown in the
gateway and must not be resubmitted automatically. Code checks do not establish
correct performance, dialogue, lip movement, audio or continuity in generated media.
Publishing this branch does not deploy it or merge it into `develop`.
