# PDF compatibility results

Run `pnpm test:compat` with Poppler (`pdfinfo` and `pdftoppm`) on the path. The suite runs offline against the pinned input files. Use `pnpm test:compat --write-report` to refresh this table after a successful run.

| Sample | PDF producer | Pages | Capacity (UTF-8 bytes) | Recovery | Identical pages | Outcome |
| --- | --- | ---: | ---: | --- | ---: | --- |
| [Microsoft Word 2016](fixtures/word.pdf) | Microsoft® Word 2016 | 1 | 179 | Pass | 1/1 | Embedded and recovered. |
| [Microsoft Word 2007 (hybrid)](fixtures/word-hybrid.pdf) | Microsoft® Office Word 2007 | 1 | — | — | — | Incremental or hybrid-reference PDFs are unsupported. |
| [LibreOffice Writer](fixtures/libreoffice-writer.pdf) | LibreOfficeDev 26.8.0.0.alpha0 (AARCH64) | 1 | 1598 | Pass | 1/1 | Embedded and recovered. |
| [Google Chrome print](fixtures/chrome-surface-observations.pdf) | Skia/PDF m158 | 2 | 9134 | Pass | 2/2 | Embedded and recovered. |
| [Synthetic scan (one image, no OCR)](fixtures/scan-ridge-profile.pdf) | ReportLab PDF Library - (opensource) | 1 | 0 | — | — | This PDF has 35 carrier bytes. The message header and tag require 52. |

Capacity is usable UTF-8 plaintext space after the encrypted envelope overhead. The suite checks each input checksum and asks Poppler to open and render every source page. For each successful embedding it compares the original and output page counts, inflated carrier bytes, and all RGB pixels at 96 dpi. It also recovers a Unicode message, checks rejection of a wrong password, and checks rejection of a message one byte over capacity.

A dash in the capacity column means inspection rejected the layout. A zero means inspection succeeded and the document has insufficient usable space. In both cases the suite verifies the rejection reason and there is no output PDF to compare. Results apply to these files and export settings.

The scan is a generated full-page raster without OCR. Its image bytes are outside the page-content carrier set. Source files, export settings, and provenance are documented for [Microsoft Word](fixtures/word-source.md), [LibreOffice Writer](fixtures/libreoffice-source.md), and the [Chrome and scan fixtures](fixtures/local-sources.md).
