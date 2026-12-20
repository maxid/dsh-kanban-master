# Installation & running

This project is a work in progress and **not production-ready**. Canonical commands live in the repository README; locally verified paths (2026-12-20):

```bash
git clone https://github.com/maxid/dsh-kanban-master
cd dsh-kanban-master
npm install
npm run check        # build + 106 tests
npm run docs:build   # VitePress site
```

- Loading: enable this repository as a DSH bundle in an isolated profile (see `docs/design/m2-host-validation.md`).
- Node 24 verified; target DSH version 0.3.0-rc.4.
- Do not treat this milestone build as a stable release.
