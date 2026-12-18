# draw.io

## Personal Fork & Upstream Rebase Workflow

This repository tracks which upstream `jgraph/drawio` release it is based on so you can keep local changes in your personal GitHub repo and rebase onto new releases as they come out.

### How It Works

- **Base release tracking:** [`src/main/webapp/upstream-version.json`](src/main/webapp/upstream-version.json) records the upstream repository, release tag, version, commit, and update date.
- **Startup update check:** [`src/main/webapp/js/upstream-check.js`](src/main/webapp/js/upstream-check.js) runs automatically when `src/main/webapp/index.html` loads (skipped in `embed`/`client`/`lightbox` modes and on `file://`). It checks GitHub's latest release for `jgraph/drawio` and displays a dismissible prompt in the bottom-right corner when a newer release is available.
- **Rebase helper:** [`scripts/rebase-upstream.mjs`](scripts/rebase-upstream.mjs) fetches `upstream`, rebases your current branch onto the latest upstream release tag, and updates `src/main/webapp/upstream-version.json`.

### 1. One-Time Git Remote Setup

Point `origin` to your personal GitHub repository and keep `upstream` pointing at `jgraph/drawio`:

```bash
# Rename the original jgraph/drawio remote to upstream
git remote rename origin upstream

# Add your personal GitHub repository as origin
git remote add origin https://github.com/<YOUR_USERNAME>/<YOUR_REPO>.git

# Push your current branch to your personal repo
git push -u origin dev
```

*(If `origin` already points to your personal repo, just run `git remote add upstream https://github.com/jgraph/drawio.git`.)*

### 2. Check for Upstream Releases

When you open the web app, it checks automatically. You can also check from the command line:

```bash
node scripts/rebase-upstream.mjs --check
```

### 3. Rebase onto a New Upstream Release

Make sure your working tree is clean, then run:

```bash
node scripts/rebase-upstream.mjs
```

To rebase onto a specific tag or branch (for example `upstream/dev`):

```bash
node scripts/rebase-upstream.mjs --target v33.1.0
```

If conflicts occur during rebase, resolve them, run `git add <files> && git rebase --continue`, and update `src/main/webapp/upstream-version.json` to the new release tag.

After a successful rebase, push your updated branch to your personal repo:

```bash
git push --force-with-lease origin dev
```

### 4. Manual Rebase (Without the Script)

```bash
git fetch upstream --tags
git rebase <NEW_RELEASE_TAG>
# Update src/main/webapp/upstream-version.json with the new baseTag/baseVersion/baseCommit/updatedAt
git add src/main/webapp/upstream-version.json
git commit -m "chore: record upstream base <NEW_RELEASE_TAG>"
git push --force-with-lease origin dev
```

### Windows Desktop App (Electron)

A self-contained Electron wrapper lives in [`desktop/`](desktop/) so you can run the app on Windows or package it as `.exe` installers/portables without modifying upstream draw.io source files.

```powershell
cd desktop
npm.cmd install

# Run from source (uses prebuilt app.min.js)
npm.cmd start

# Run in dev mode (?dev=1, loads unminified JS sources)
npm.cmd run start:dev

# Build Windows .exe artifacts (NSIS installer + portable exe)
npm.cmd run build:win
```

Individual build targets are also available: `npm.cmd run build:win:portable`, `npm.cmd run build:win:nsis`, and `npm.cmd run build:win:dir`. Built executables are written to `desktop/dist/`.

---

## About

draw.io is a configurable diagramming and whiteboarding application, jointly owned and developed by draw.io Ltd (previously named JGraph) and draw.io AG. We also run a production deployment at https://app.diagrams.net.

## License

The source code in this repository is licensed under the [Apache License 2.0](LICENSE).

The icon sets, stencil libraries, and diagram templates are provided under the following terms:

> The icon sets and stencil libraries included in this software, and any derivatives thereof (including conversions to other formats, traced reproductions, substantially similar visual representations, or AI-generated images created using these icons as reference or training input), may not be used as software assets in, distributed for use with, or incorporated into Atlassian products or products distributed through the Atlassian marketplace or plugin ecosystem, without explicit written permission.
>
> This restriction does not apply to end-user diagram output (such as exported images or documents) created using this software.

Some icons are originally defined by third-party copyright holders; we have verified that all original licenses permit use in this project. Additional third-party JavaScript libraries are included, all with licenses compatible with Apache 2.0 (no GPL or AGPL).

We make no copyright claim on diagrams you create with this software.

## Contributions

We do not accept pull requests. The project is developed entirely by the core team.

## Scope

draw.io is a diagramming and whiteboarding application. It is not an SVG editor. SVG export is intended for embedding in web pages, not for editing in other tools.

Note that draw.io does not support real-time collaborative editing in this version, currently.

For issues or questions about the editor in any draw.io product, the issue tracker and discussions here are a good starting point.

## Running

This repository is a test version of draw.io, for evaluating draw.io and trying it out. A paid production version is available for production deployments.

Options for running the test version:

- Fork this repository and [publish to GitHub Pages](https://help.github.com/categories/github-pages-basics/) for an [editor](https://jgraph.github.io/drawio/src/main/webapp/index.html) without integrations
- Use the [Docker image](https://github.com/jgraph/docker-drawio)

For the desktop app, download [draw.io Desktop](https://get.diagrams.net).

## Supported Browsers

Chrome 123+, Firefox 120+, Safari 17.5+, Opera 109+, Edge 123+, WebView Android 137+, Safari iOS 18.5+.

## Trademark

draw.io is a registered EU trademark (#018062448).

Do not use the draw.io name or logo in ways that suggest affiliation with, endorsement by, or sponsorship by draw.io. Do not use draw.io logos for your own business, product, project, domain, or social media presence. Do not modify the draw.io logos. Use of draw.io trademarks requires prior written permission.