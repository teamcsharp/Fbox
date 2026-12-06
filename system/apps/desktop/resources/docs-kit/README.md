# Portable documentation viewer

Browser ES module for any product. No Electron, fBox services or firmware is required. React, rendering and CSS are bundled. No telemetry or remote assets are loaded.

## Try it
Serve this folder over HTTP (for example, python -m http.server) and open example.html. Edit the calendar-product content, switch styles, search and adjust text size. ES modules require HTTP or a bundler rather than file://.

## API
Import createDocumentationViewer from index.js. Call createDocumentationViewer(element, options). Options: markdown (required), title, kind (manual/reference/hotkeys/changelog/pitch/firmware-page), style (registered id), profiles (validated profiles from styles.json).

The returned viewer.update({markdown: nextMarkdown}) replaces evolving content. viewer.update({style: nextStyle}) changes the design. viewer.exportHtml() returns an inert self-contained HTML snapshot. viewer.destroy() releases the DOM and event handlers.

styles.json uses format fbox-doc-styles and version 1. Profile provenance is retained but never fetched. Invalid profiles throw. Each viewer has its own controls; style registration is shared within a module instance.

Feed current Markdown from your product documentation generator, API or build pipeline. The package generates its document model and presentation from this content; it does not inspect unrelated source code automatically.

## Distribution
Third-party notices are included. The package is private by default; select your package name and distribution terms before publishing.
