# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres
to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.0.1] - 2026-12-15

### Fixed

- The editor no longer injects a `<style>` tag at runtime (TipTap's `injectCSS`), which a strict Content-Security-Policy
  refuses without a nonce. The base styles of ProseMirror are imported from `prosemirror-view` and `prosemirror-gapcursor`
  instead. With AssetMapper, require `prosemirror-view/style/prosemirror.css` and
  `prosemirror-gapcursor/style/gapcursor.css` in the importmap.

## [1.0.0] - 2026-12-15

First release.

### Added

- A TipTap editor for Symfony: the `TiptapType` form type (honouring `disabled` and the `attr` of the widget), the
  `Umanit:Tiptap:Editor` Twig component and four Stimulus controllers (`editor`, `dropdown`, `image`, `modal`), for
  Webpack Encore and AssetMapper. No dependency on Bootstrap or on an application framework.
- Rich content: headings, lists, links, images (with a file manager), tables (captions, cell properties, column
  widths, context menu), text and background colors, text sizes, alignment, templates and a source view.
- Everything is built by replaceable services, picked up by autoconfiguration: tools (`ToolsBuilderInterface`,
  `ToolProviderInterface`), toolbar, styles, colors and templates. An application adds its own tools, TipTap extensions
  or managers (see `docs/customization.md`).
- The editor is exposed on the root element of its controller (`getTipTapEditor(element)`, `umanit-tiptap:ready`).
- Native CSS, no preprocessor: `tiptap-editor.css`, `tiptap-content.css` and `tiptap-email.css`, themed through
  `--umanit-tiptap-*` custom properties, and a PurgeCSS safelist.
- Accessibility (RGAA / WCAG 2.1 AA): a named, multiline editing area; a read-only disabled editor which stays
  focusable; a keyboard-reachable table context menu; `aria-expanded` / `aria-pressed` states; contrasted active tools
  and buttons; labelled modal fields; tables keep `scope`, `id` and `headers`.
- Tooling to migrate contents written with another editor (CKEditor…): `umanit:tiptap:audit`, `umanit:tiptap:clean`,
  `umanit:tiptap:palette` and `umanit:tiptap:migrate` (simulation by default, with backup and rollback), the
  round-trip CLI behind the audit, and a migration diff in the editor. The Doctrine migration of the backup table is
  registered by the bundle itself when `doctrine/doctrine-migrations-bundle` is installed.
- Translations in `en` and `fr`, plus 33 more locales.

[Unreleased]: https://github.com/umanit/tiptap-bundle/compare/1.0.1...HEAD
[1.0.1]: https://github.com/umanit/tiptap-bundle/compare/1.0.0...1.0.1
[1.0.0]: https://github.com/umanit/tiptap-bundle/releases/tag/1.0.0
