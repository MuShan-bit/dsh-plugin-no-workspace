# Changelog

## 1.0.1 — 2026-12-26

Documentation and packaging maintenance.

### Changed

- Documented how to pin a release in the GitHub install spec.
- Clarified that installing a local checkout by its absolute path uses a `link:` install and does not install the linked package's npm dependencies; run `npm install` in the repository first.
- Added `package-lock.json` for reproducible dependency installs.
- Updated the pinned install examples to `#v1.0.1`.

## 1.0.0 — 2026-12-07

First public release.

### Added

- New-session takeover: the unscoped New Session action (sidebar `+`, `Cmd/Ctrl+N`, and the blank-session hero) no longer asks for a Workspace.
- Automatic scratch directories in the form `<base>/<yyyy-mm-dd>/<001>`, allocated in order and padded to three digits.
- A single "无工作区" sidebar group that holds these sessions; the session's effective working directory is switched to its own dated directory.
- A plugin configuration page (Plugins → installed bundle → the `no-workspace` row) for the base directory and the group title.
- Host and Client unit tests (`npm test`).

### Fixed

- The settings page's primary Save button used white text on the theme's `brand-primary` fill, which is near-white in dark mode, making the label invisible. It now uses the host's own `button-primary-fill` / `label-primary-foreground` pair (readable in light and dark themes), plus hover and focus states.
